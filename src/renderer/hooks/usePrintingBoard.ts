import { useCallback, useEffect, useRef } from 'react';
import { BoardPaymentPrintRequest, BoardPrintRequest } from 'renderer/types/boardPrint';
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

const QUEUE_REASON = 'não foi possível guardar o comprovante na fila de impressão';

const BOARD_LABEL = 'o comprovante da mesa';

const BOARD_PAYMENT_LABEL = 'o comprovante de pagamento da mesa';

// O rótulo é o que o operador lê no Histórico, na Fila e no aviso de falha. print_board e print_board_billing
// não trazem o número da mesa (ver BoardPrintRequest); print_board_payment o promete, mas nada o valida. Sem
// número, o rótulo fica sem número, em vez de "mesa undefined".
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

  const print = useCallback(async (session: BoardPrintRequest, layout: PrintingLayoutOptions) => {
    const label = boardLabel(BOARD_LABEL, session.board_number);
    let reason = SERVER_FETCH_REASON;

    try {
      const response = await api.get<ReceiptResponse[]>(`board-sessions/${session.id}/${layout}`);

      reason = QUEUE_REASON;

      // Comprovante de mesa não tem marcação na API nem varredura: a fila em disco é a
      // única recuperação, e não leva orderUuid porque não há o que deduplicar.
      await enqueueReceipts(response.data, { kind: KIND[layout], source: 'event', label });
    } catch (err) {
      log.error('board print failed before reaching the queue', err, { boardSessionId: session.id, layout });

      const notice = buildPrintFailureNotice(label, null, reason);
      handleOpenRef.current(notice.body);
      window.electron.notification(notice).catch((err: unknown) => log.error('notification failed', err));
    }
  }, []);

  const printPayment = useCallback(async (request: BoardPaymentPrintRequest) => {
    const label = boardLabel(BOARD_PAYMENT_LABEL, request.board_number);
    let reason = SERVER_FETCH_REASON;

    try {
      const response = await api.get<ReceiptResponse[]>(
        `board-sessions/${request.id}/payments/${request.payment_id}/receipt-content`
      );

      reason = QUEUE_REASON;

      // Sem orderUuid, como os outros documentos de mesa: não há PATCH /printed para pagamento nem varredura que o
      // traga de volta, e dois eventos são dois comprovantes — o segundo é o painel reimprimindo.
      await enqueueReceipts(response.data, { kind: 'board-payment', source: 'event', label });
    } catch (err) {
      log.error('board payment receipt failed before reaching the queue', err, {
        boardSessionId: request.id,
        paymentId: request.payment_id,
      });

      const notice = buildPrintFailureNotice(label, null, reason);
      handleOpenRef.current(notice.body);
      window.electron.notification(notice).catch((err: unknown) => log.error('notification failed', err));
    }
  }, []);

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

    return () => {
      socket?.off('print_board_billing');
      socket?.off('print_board');
      socket?.off('print_board_payment');
    };
  }, [print, printPayment, socket]);
}
