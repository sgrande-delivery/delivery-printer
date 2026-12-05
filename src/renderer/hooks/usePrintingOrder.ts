import { useCallback, useEffect, useRef } from 'react';
import { OrderData } from 'renderer/types/order';
import { api } from 'renderer/services/api';
import { useMessaging } from 'renderer/providers/messaging';
import { log } from 'renderer/services/log';
import { fetchWithRetry, RECEIPT_RETRY_DELAYS_MS } from 'renderer/services/receiptFetch';
import { enqueueReceipts, ReceiptResponse } from 'renderer/services/printQueue';
import { buildPrintFailureNotice, printFailureReason, SERVER_FETCH_REASON } from 'renderer/helpers/printFailure';
import { fetchTestReceipt, TEST_RECEIPT_LABEL } from 'renderer/services/testReceipt';
import { describeError } from 'shared/describeError';
import { findPrinterByDeviceName } from 'shared/printerMatch';
import type { EnqueueSource, PrintJobKind } from 'shared/printQueue';
import type { WindowsPrinter } from 'shared/windowsPrinter';
import { refreshPrintersAndGeometry } from './usePrinters';
import { useOrderSocket } from './useOrderSocket';

type PrintingLayoutOptions = 'print-created' | 'print-dispatched';

const KIND: Record<PrintingLayoutOptions, PrintJobKind> = {
  'print-created': 'order-created',
  'print-dispatched': 'order-dispatched',
};

// Os tipos que levam marcação na API são exatamente os que este hook enfileira: lista de
// permissão, não de exclusão, para um tipo novo (a página de teste foi um) não passar a
// marcar pedido como impresso por omissão.
const MARKED_IN_API: PrintJobKind[] = Object.values(KIND);

const QUEUE_REASON = 'não foi possível guardar o comprovante na fila de impressão';

// O que o relay do delivery-socket-api publica na sala do restaurante (spec 109, RF-05). O
// `restaurant_uuid` vem no corpo porque é ele que endereça a sala; aqui só o `printer_id` é usado, e a
// identidade do restaurante já é a da sessão que busca o comprovante.
type TestPrintEvent = { restaurant_uuid: string; printer_id: number };

// Uma busca de comprovante em curso, com as tentativas. O `source` é mutável porque um evento que se junta
// a uma varredura em curso é o painel pedindo, e o enfileiramento precisa sair como `event` (ver `print`).
type ReceiptFetch = { source: EnqueueSource; promise: Promise<void> };

export function usePrintingOrder(): void {
  const { socket, isConnected } = useOrderSocket();

  const { handleOpen } = useMessaging();

  // handleOpen muda de identidade quando o snackbar abre; fora das dependências de print
  // para que abrir o aviso não refaça a varredura nem os listeners.
  const handleOpenRef = useRef(handleOpen);

  useEffect(() => {
    handleOpenRef.current = handleOpen;
  }, [handleOpen]);

  const notify = useCallback((subject: string, printer: string | null, reason: string) => {
    const notice = buildPrintFailureNotice(subject, printer, reason);
    handleOpenRef.current(notice.body);
    window.electron.notification(notice).catch((err: unknown) => log.error('notification failed', err));
  }, []);

  // PATCH é idempotente do lado da API (RN-03): pode repetir, ao contrário da impressão.
  const markPrinted = useCallback(async (orderUuid: string, label: string) => {
    try {
      await api.patch(`/orders/${orderUuid}/printed`);
    } catch (err) {
      // Saiu e está registrado em disco: a varredura da próxima reconexão repete só a marcação.
      log.error('printed mark failed', err, { orderUuid, label });
      handleOpenRef.current(
        `Foi impresso ${label}, mas não foi possível marcá-lo como impresso. Ele não sairá de novo; a marcação será tentada outra vez.`
      );
    }
  }, []);

  // Busca em curso por pedido + layout: o mesmo pedido chega pelo evento e pela varredura, e durante as
  // tentativas os dois caminhos não podem abrir duas buscas — o segundo espera o primeiro.
  const fetchesRef = useRef(new Map<string, ReceiptFetch>());

  // Desmontar (logout) interrompe as esperas entre tentativas: sem sessão, a próxima tentativa só daria 401.
  const abortRef = useRef(new AbortController());

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    return () => controller.abort();
  }, []);

  const fetchAndEnqueue = useCallback(
    async (order: Pick<OrderData, 'uuid' | 'sequence'>, layout: PrintingLayoutOptions, work: ReceiptFetch) => {
      const { uuid, sequence } = order;
      const label = `o pedido #${sequence}`;
      const context = { orderUuid: uuid, sequence, layout };

      const fetched = await fetchWithRetry(
        async () => (await api.get<ReceiptResponse[]>(`orders/${uuid}/${layout}`)).data,
        {
          delays: RECEIPT_RETRY_DELAYS_MS,
          signal: abortRef.current.signal,
          onRetry: (err, attempt, delayMs) =>
            log.warn('receipt fetch failed, retrying', {
              ...context,
              attempt,
              maxAttempts: RECEIPT_RETRY_DELAYS_MS.length + 1,
              retryInMs: delayMs,
              error: describeError(err),
            }),
        }
      );

      if (!fetched.ok) {
        if (fetched.aborted) {
          log.info('receipt fetch abandoned: printing stopped', { ...context, attempts: fetched.attempts });
          return;
        }

        log.error('print failed before reaching the printer', fetched.error, {
          ...context,
          attempts: fetched.attempts,
        });
        notify(label, null, SERVER_FETCH_REASON);
        return;
      }

      if (fetched.attempts > 1) {
        log.info('receipt fetched after retrying', { ...context, attempts: fetched.attempts });
      }

      const receipts = fetched.value;

      try {
        const result = await enqueueReceipts(receipts, {
          kind: KIND[layout],
          source: work.source,
          orderUuid: uuid,
          label,
        });

        // Só a varredura recebe isto: já saiu antes (talvez antes de um restart) e só a
        // marcação ficou pendente. Não reimprime, e a marcação é o que se repete.
        if (result === 'already-printed') {
          await markPrinted(uuid, label);
        }
      } catch (err) {
        log.error('enqueue failed', err, context);
        notify(label, null, QUEUE_REASON);
      }
    },
    [markPrinted, notify]
  );

  const print = useCallback(
    (order: Pick<OrderData, 'uuid' | 'sequence'>, layout: PrintingLayoutOptions, source: EnqueueSource) => {
      const key = `${order.uuid}:${layout}`;
      const running = fetchesRef.current.get(key);

      if (running) {
        // A varredura que encontra a busca do evento não muda nada; o evento que encontra a da varredura é o
        // painel pedindo, e a fila só deixa o `event` passar por cima de um irmão já impresso.
        if (source === 'event') {
          running.source = 'event';
        }

        log.info('receipt fetch already in progress, joined', {
          orderUuid: order.uuid,
          sequence: order.sequence,
          layout,
          source,
        });
        return running.promise;
      }

      const work: ReceiptFetch = { source, promise: Promise.resolve() };
      fetchesRef.current.set(key, work);
      work.promise = fetchAndEnqueue(order, layout, work).finally(() => fetchesRef.current.delete(key));

      return work.promise;
    },
    [fetchAndEnqueue]
  );

  // O comprovante de teste do painel: o evento vai para a SALA do restaurante, então todo PDV da loja o
  // recebe, e imprimir sem conferir faria o teste da cozinha sair no balcão de outro PDV (RN-08).
  const printTestReceipt = useCallback(
    async (printerId: number) => {
      // Relê /printers e espera a reprojeção do cache ANTES de buscar o HTML (RN-04): é o que faz o laço do
      // suporte fechar num clique — ajusta a largura no painel, manda o teste, o papel já sai na largura nova.
      await refreshPrintersAndGeometry();

      let receipts: ReceiptResponse[];

      try {
        receipts = await fetchTestReceipt(printerId);
      } catch (err) {
        log.error('test receipt fetch failed', err, { printerId });
        notify(TEST_RECEIPT_LABEL, null, SERVER_FETCH_REASON);
        return;
      }

      let devices: WindowsPrinter[];

      try {
        devices = await window.electron.listPrinters();
      } catch (err) {
        // Sem saber quais dispositivos existem, imprimir é arriscar o papel na impressora errada: descarta.
        log.error('test receipt discarded: windows printer list unavailable', err, { printerId });
        return;
      }

      const unmatched = receipts.filter(receipt => !findPrinterByDeviceName(devices, receipt.device_name));

      // Nem erro nem falha do operador: o teste era de um cadastro cuja impressora vive em outra máquina da
      // loja. Nada é enfileirado e nada é avisado — e, ao contrário do comprovante de pedido, não cai para a
      // impressora padrão do sistema (RN-08).
      if (receipts.length === 0 || unmatched.length > 0) {
        log.info('test receipt discarded: no matching device on this machine', {
          printerId,
          deviceNames: receipts.map(receipt => receipt.device_name),
        });
        return;
      }

      try {
        // Sem `orderUuid` (RN-12): não há pedido para marcar nem para deduplicar, e dois testes em sequência
        // imprimem duas vezes de propósito — é o suporte pedindo de novo.
        await enqueueReceipts(receipts, { kind: 'test-receipt', source: 'event', label: TEST_RECEIPT_LABEL });
      } catch (err) {
        log.error('enqueue failed', err, { printerId });
        notify(TEST_RECEIPT_LABEL, null, QUEUE_REASON);
      }
    },
    [notify]
  );

  useEffect(() => {
    socket?.on('printOrder', (order: OrderData) => {
      print(order, 'print-created', 'event');
    });

    socket?.on('printShipment', (order: OrderData) => {
      print(order, 'print-dispatched', 'event');
    });

    // No /order, e não no /admin: é onde os listeners de impressão já moram, e um segundo consumidor
    // daquele SocketStore singleton faria o desmonte de um derrubar o socket do outro (spec 109, RN-11).
    socket?.on('printTest', (event: TestPrintEvent) => {
      printTestReceipt(event.printer_id);
    });

    return () => {
      socket?.off('printTest');
      socket?.off('printShipment');
      socket?.off('printOrder');
    };
  }, [print, printTestReceipt, socket]);

  // O main avisa que imprimiu (isto vale para os dois layouts do pedido); a marcação é daqui
  // porque a sessão da API mora no renderer.
  useEffect(
    () =>
      window.electron.onJobPrinted(job => {
        if (job.orderUuid && MARKED_IN_API.includes(job.kind)) {
          markPrinted(job.orderUuid, job.label ?? 'o pedido');
        }
      }),
    [markPrinted]
  );

  // Falha além do limite, de qualquer tipo de trabalho (inclusive mesa): é o único ponto que
  // avisa o operador, porque as tentativas anteriores o main refaz sozinho.
  useEffect(
    () =>
      window.electron.onJobFailed(job => {
        notify(job.label ?? 'um comprovante', job.deviceName, printFailureReason(job.lastError ?? ''));
      }),
    [notify]
  );

  useEffect(() => {
    async function findOrders() {
      try {
        const response = await api.get<OrderData[]>('/orders/print/list');
        await Promise.all(response.data.map(order => print(order, 'print-created', 'scan')));
      } catch (err) {
        log.error('pending orders scan failed', err);
      }
    }

    window.electron.notifyConnection(isConnected);

    if (isConnected) {
      findOrders();
    }
  }, [isConnected, print]);
}
