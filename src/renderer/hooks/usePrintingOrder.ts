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

type PendingPrintOrder = { id: string; sequence: number };

type PrintingLayoutOptions = 'print-created' | 'print-dispatched';

const KIND: Record<PrintingLayoutOptions, PrintJobKind> = {
  'print-created': 'order-created',
  'print-dispatched': 'order-dispatched',
};

// O `layout` segue sendo a chave interna (dedupe, `KIND`, log). Na API os dois layouts viraram um
// parâmetro só de `print-payload`, então o mapa existe para traduzir no ponto da chamada.
const PRINT_TYPE: Record<PrintingLayoutOptions, 'created' | 'shipment'> = {
  'print-created': 'created',
  'print-dispatched': 'shipment',
};

// Os tipos que levam marcação na API são exatamente os que este hook enfileira: lista de
// permissão, não de exclusão, para um tipo novo (a página de teste foi um) não passar a
// marcar pedido como impresso por omissão.
const MARKED_IN_API: PrintJobKind[] = Object.values(KIND);

const QUEUE_REASON = 'não foi possível guardar o comprovante na fila de impressão';

// Intervalo da varredura de pendentes enquanto conectado. Maior que a janela de tentativas da busca (~52 s,
// RECEIPT_RETRY_DELAYS_MS), para a varredura recolher o pedido depois que as tentativas do evento acabaram
// em vez de se juntar a elas; e curto o bastante para nenhum pedido ficar preso mais de 2 min (spec 126).
// 60 s dobraria a carga de /orders/v2/pending-print por PDV ligado sem diferença que o operador perceba.
export const PENDING_SCAN_INTERVAL_MS = 90_000;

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
  // Pedidos cuja marcação falhou e já foram avisados: a varredura periódica repete a marcação a cada
  // intervalo, e o aviso — que já diz que ela será tentada de novo — sai uma vez.
  const markWarnedRef = useRef(new Set<string>());

  const markPrinted = useCallback(async (orderUuid: string, label: string) => {
    try {
      await api.patch(`/orders/${orderUuid}/printed`);
      markWarnedRef.current.delete(orderUuid);
    } catch (err) {
      // Saiu e está registrado em disco: a próxima varredura repete só a marcação.
      log.error('printed mark failed', err, { orderUuid, label });

      if (markWarnedRef.current.has(orderUuid)) {
        return;
      }

      markWarnedRef.current.add(orderUuid);
      handleOpenRef.current(
        `Foi impresso ${label}, mas não foi possível marcá-lo como impresso. Ele não sairá de novo; a marcação será tentada outra vez.`
      );
    }
  }, []);

  // Busca em curso por pedido + layout: o mesmo pedido chega pelo evento e pela varredura, e durante as
  // tentativas os dois caminhos não podem abrir duas buscas — o segundo espera o primeiro.
  const fetchesRef = useRef(new Map<string, ReceiptFetch>());

  // Pedido + layout cuja falha já foi avisada. A varredura periódica redescobre o mesmo pedido preso a cada
  // intervalo, e repetir o aviso treinaria o operador a ignorar a tela (spec 11, RN-03); o evento sempre avisa.
  const notifiedRef = useRef(new Set<string>());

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
        async () =>
          (await api.get<ReceiptResponse[]>(`orders/v2/${uuid}/print-payload?type=${PRINT_TYPE[layout]}`)).data,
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

      const key = `${uuid}:${layout}`;

      if (!fetched.ok) {
        if (fetched.aborted) {
          log.info('receipt fetch abandoned: printing stopped', { ...context, attempts: fetched.attempts });
          return;
        }

        log.error('print failed before reaching the printer', fetched.error, {
          ...context,
          attempts: fetched.attempts,
        });

        if (work.source === 'scan' && notifiedRef.current.has(key)) {
          return;
        }

        notifiedRef.current.add(key);
        notify(label, null, SERVER_FETCH_REASON);
        return;
      }

      notifiedRef.current.delete(key);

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

  // Uma varredura de cada vez: a da reconexão pode cruzar com a do intervalo, e a que dura mais que o
  // intervalo (API lenta, pedidos em tentativa) não pode empilhar outra em cima.
  const scanningRef = useRef(false);

  const scanPending = useCallback(
    async (trigger: 'connect' | 'interval') => {
      if (scanningRef.current) {
        log.info('pending orders scan skipped: previous one still running', { trigger });
        return;
      }

      scanningRef.current = true;

      try {
        // A v2 chama de `id` o mesmo valor que a v1 chamava de `uuid`: `orders` não tem coluna
        // `public_id`, e o `uuid` é o id público do pedido nas duas versões. Só a lista muda de nome
        // de campo; o resto do hook segue falando `uuid`.
        const response = await api.get<PendingPrintOrder[]>('/orders/v2/pending-print');
        const pending = response.data.map(item => ({ uuid: item.id, sequence: item.sequence }));

        // Lista vazia não loga: com a varredura a cada 90 s seriam quase mil linhas por dia de nada.
        if (pending.length > 0) {
          log.info('pending orders scan found orders', { trigger, count: pending.length });
        }

        await Promise.all(pending.map(order => print(order, 'print-created', 'scan')));
      } catch (err) {
        log.error('pending orders scan failed', err, { trigger });
      } finally {
        scanningRef.current = false;
      }
    },
    [print]
  );

  useEffect(() => {
    window.electron.notifyConnection(isConnected);

    if (!isConnected) {
      return undefined;
    }

    scanPending('connect');
    const timer = setInterval(() => scanPending('interval'), PENDING_SCAN_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [isConnected, scanPending]);
}
