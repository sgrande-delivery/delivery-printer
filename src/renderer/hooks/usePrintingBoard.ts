import { useCallback, useEffect, useRef } from 'react';
import { BoardPaymentPrintRequest, BoardPrintRequest, BoardWaiterCalledEvent } from 'renderer/types/boardPrint';
import { api } from 'renderer/services/api';
import { log } from 'renderer/services/log';
import { useMessaging } from 'renderer/providers/messaging';
import { enqueueReceipts, ReceiptResponse } from 'renderer/services/printQueue';
import { buildPrintFailureNotice, SERVER_FETCH_REASON } from 'renderer/helpers/printFailure';
import type { PrintJobKind } from 'shared/printQueue';
import { useBoardSocket } from './useBoardSocket';

type PrintingLayoutOptions = 'billing-content' | 'content';

const KIND: Record<PrintingLayoutOptions, PrintJobKind> = {
  content: 'board',
  'billing-content': 'board-billing',
};

type BoardDocument = {
  url: string;
  kind: PrintJobKind;
  label: string;
  // O que vai ao log quando falha: a mensagem e os ids para o suporte achar o caso.
  failure: string;
  context: Record<string, string>;
};

const QUEUE_REASON = 'não foi possível guardar o comprovante na fila de impressão';

const BOARD_LABEL = 'o comprovante da mesa';

const BOARD_PAYMENT_LABEL = 'o comprovante de pagamento da mesa';

const BOARD_WAITER_CALL_LABEL = 'o chamado de garçom da mesa';

// O rótulo é o que o operador lê no Histórico, na Fila e no aviso de falha. print_board e print_board_billing
// não trazem o número da mesa (ver BoardPrintRequest); print_board_payment e board.waiter_called o prometem,
// mas nada o valida. Sem número, o rótulo fica sem número, em vez de "mesa undefined".
function boardLabel(subject: string, boardNumber: string | undefined): string {
  const number = boardNumber == null ? '' : String(boardNumber).trim();

  return number ? `${subject} ${number}` : subject;
}

export function usePrintingBoard(): void {
  const { socket } = useBoardSocket();

  const { handleOpen } = useMessaging();

  // handleOpen muda de identidade quando o snackbar abre; num ref para não refazer os listeners.
  const handleOpenRef = useRef(handleOpen);

  useEffect(() => {
    handleOpenRef.current = handleOpen;
  }, [handleOpen]);

  const printDocument = useCallback(async ({ url, kind, label, failure, context }: BoardDocument) => {
    let reason = SERVER_FETCH_REASON;

    try {
      const response = await api.get<ReceiptResponse[]>(url);

      reason = QUEUE_REASON;

      // Documento de mesa não tem marcação na API nem varredura que o traga de volta: a fila em disco é a única
      // recuperação, e não leva orderUuid porque não há o que deduplicar. Dois eventos são dois papéis.
      await enqueueReceipts(response.data, { kind, source: 'event', label });
    } catch (err) {
      log.error(failure, err, context);

      const notice = buildPrintFailureNotice(label, null, reason);
      handleOpenRef.current(notice.body);
      window.electron.notification(notice).catch((err: unknown) => log.error('notification failed', err));
    }
  }, []);

  const print = useCallback(
    (session: BoardPrintRequest, layout: PrintingLayoutOptions) =>
      printDocument({
        url: `board-sessions/${session.id}/${layout}`,
        kind: KIND[layout],
        label: boardLabel(BOARD_LABEL, session.board_number),
        failure: 'board print failed before reaching the queue',
        context: { boardSessionId: session.id, layout },
      }),
    [printDocument]
  );

  const printPayment = useCallback(
    (request: BoardPaymentPrintRequest) =>
      printDocument({
        url: `board-sessions/${request.id}/payments/${request.payment_id}/receipt-content`,
        kind: 'board-payment',
        label: boardLabel(BOARD_PAYMENT_LABEL, request.board_number),
        failure: 'board payment receipt failed before reaching the queue',
        context: { boardSessionId: request.id, paymentId: request.payment_id },
      }),
    [printDocument]
  );

  const printWaiterCall = useCallback(
    (call: BoardWaiterCalledEvent) =>
      printDocument({
        url: `board-sessions/${call.board_movement_id}/waiter-calls/${call.id}/content`,
        kind: 'board-waiter-call',
        label: boardLabel(BOARD_WAITER_CALL_LABEL, call.board_number),
        failure: 'board waiter call failed before reaching the queue',
        context: { boardSessionId: call.board_movement_id, waiterCallId: call.id },
      }),
    [printDocument]
  );

  useEffect(() => {
    socket?.on('print_board_billing', (session: BoardPrintRequest) => {
      print(session, 'billing-content');
    });

    socket?.on('print_board', (session: BoardPrintRequest) => {
      print(session, 'content');
    });

    socket?.on('print_board_payment', (request: BoardPaymentPrintRequest) => {
      printPayment(request);
    });

    socket?.on('board.waiter_called', (call: BoardWaiterCalledEvent) => {
      printWaiterCall(call);
    });

    return () => {
      socket?.off('print_board_billing');
      socket?.off('print_board');
      socket?.off('print_board_payment');
      socket?.off('board.waiter_called');
    };
  }, [print, printPayment, printWaiterCall, socket]);
}
