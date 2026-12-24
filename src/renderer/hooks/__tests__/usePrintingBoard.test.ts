import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardPaymentPrintRequest, BoardPrintRequest, BoardWaiterCalledEvent } from 'renderer/types/boardPrint';
import { log } from 'renderer/services/log';
import { usePrintingBoard } from '../usePrintingBoard';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  return {
    get: vi.fn(),
    handleOpen: vi.fn(),
    listeners,
    socket: {
      on: vi.fn((event: string, handler: (payload: unknown) => void) => {
        listeners.set(event, (listeners.get(event) ?? new Set()).add(handler));
      }),
      // Sem handler, como o socket.io-client: remove todos os listeners daquele evento.
      off: vi.fn((event: string) => listeners.delete(event)),
    },
  };
});

vi.mock('renderer/services/api', () => ({ api: { get: mocks.get } }));
// Função nova a cada render, como no provider real, em que o handleOpen muda de identidade quando o toast abre.
vi.mock('renderer/providers/messaging', () => ({
  useMessaging: () => ({ handleOpen: (message: string) => mocks.handleOpen(message) }),
}));
vi.mock('../useBoardSocket', () => ({ useBoardSocket: () => ({ socket: mocks.socket }) }));

const session: BoardPrintRequest = { id: 's-1', board_number: '7' };

// O que a delivery-api emite de verdade hoje: { id, restaurant_uuid }, sem o número da mesa.
const sessionWithoutNumber: BoardPrintRequest = { id: 's-1', restaurant_uuid: 'r-1' };

// Chama todos os listeners vivos do evento, como o socket de verdade: listener empilhado imprime duas vezes.
async function emit(event: string, payload: unknown): Promise<void> {
  await act(async () => {
    mocks.listeners.get(event)?.forEach(handler => handler(payload));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

async function emitPrintBoard(payload: BoardPrintRequest = session): Promise<void> {
  await emit('print_board', payload);
}

const payment: BoardPaymentPrintRequest = { id: 's-1', payment_id: 'p-1', board_number: '010' };

describe('usePrintingBoard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listeners.clear();
    mocks.get.mockResolvedValue({ data: [{ content: '<p>x</p>', copies: 1, device_name: 'Balcão' }] });
    vi.mocked(window.electron.enqueue).mockResolvedValue('enqueued');
  });

  it('enqueues the board receipt instead of printing it, with no orderUuid', async () => {
    renderHook(() => usePrintingBoard());
    await emitPrintBoard();

    expect(window.electron.rawPrint).not.toHaveBeenCalled();
    expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
    const request = vi.mocked(window.electron.enqueue).mock.calls[0][0];
    expect(request).toMatchObject({ kind: 'board', source: 'event', label: expect.stringContaining('mesa 7') });
    expect(request.orderUuid).toBeUndefined();
    expect(request.items).toHaveLength(1);
    expect(request.items[0].payload).toMatchObject({ content: '<p>x</p>', copies: 1, deviceName: 'Balcão' });
    expect(request.items[0].id).toBe(request.items[0].payload.id);
    expect(mocks.handleOpen).not.toHaveBeenCalled();
    expect(window.electron.notification).not.toHaveBeenCalled();
  });

  it('enqueues the billing layout as board-billing', async () => {
    renderHook(() => usePrintingBoard());
    await emit('print_board_billing', session);

    expect(window.electron.enqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'board-billing' }));
  });

  it.each([
    ['print_board', 'board-sessions/s-1/content'],
    ['print_board_billing', 'board-sessions/s-1/billing-content'],
  ])('busca o documento de %s em %s', async (event, url) => {
    renderHook(() => usePrintingBoard());
    await emit(event, session);

    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledWith(url);
  });

  // A API não manda board_number (PrintBoardSessionUseCase/PrintBoardBillUseCase): o rótulo que
  // o Histórico e a Fila mostram não pode sair como "mesa undefined".
  it('rotula sem o número quando o evento não traz a mesa', async () => {
    renderHook(() => usePrintingBoard());
    await emitPrintBoard(sessionWithoutNumber);

    const request = vi.mocked(window.electron.enqueue).mock.calls[0][0];
    expect(request.label).toBe('o comprovante da mesa');
    expect(request.label).not.toContain('undefined');
  });

  it('avisa sem o número da mesa quando o evento não a traz', async () => {
    mocks.get.mockRejectedValue(new Error('503'));

    renderHook(() => usePrintingBoard());
    await emitPrintBoard(sessionWithoutNumber);

    expect(mocks.handleOpen.mock.calls[0][0]).not.toContain('undefined');
  });

  it('avisa quando o comprovante da mesa não chega do servidor', async () => {
    mocks.get.mockRejectedValue(new Error('503'));

    renderHook(() => usePrintingBoard());
    await emitPrintBoard();

    expect(mocks.handleOpen.mock.calls[0][0]).toContain('mesa 7');
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('servidor');
    expect(window.electron.enqueue).not.toHaveBeenCalled();
  });

  it('avisa quando a fila não consegue guardar o comprovante', async () => {
    vi.mocked(window.electron.enqueue).mockRejectedValue(new Error('disk full'));

    renderHook(() => usePrintingBoard());
    await emitPrintBoard();

    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('fila de impressão');
    expect(window.electron.notification).toHaveBeenCalledTimes(1);
  });

  it.each(['print_board', 'print_board_billing'])(
    'não empilha listener de %s ao remontar: emitir uma vez enfileira uma vez',
    async event => {
      const first = renderHook(() => usePrintingBoard());
      first.unmount();
      renderHook(() => usePrintingBoard());

      await emit(event, session);

      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(mocks.listeners.get(event)?.size).toBe(1);
    }
  );

  describe('print_board_payment', () => {
    it('busca o comprovante do pagamento e enfileira uma vez, com a resposta inteira', async () => {
      const data = [
        { content: '<p>a</p>', copies: 1, device_name: null },
        { content: '<p>b</p>', copies: 2, device_name: 'Balcão' },
      ];
      mocks.get.mockResolvedValue({ data });

      renderHook(() => usePrintingBoard());
      await emit('print_board_payment', payment);

      expect(mocks.get).toHaveBeenCalledWith('board-sessions/s-1/payments/p-1/receipt-content');
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      const request = vi.mocked(window.electron.enqueue).mock.calls[0][0];
      expect(request).toMatchObject({
        kind: 'board-payment',
        source: 'event',
        label: 'o comprovante de pagamento da mesa 010',
      });
      expect(request.items).toHaveLength(2);
      expect(mocks.handleOpen).not.toHaveBeenCalled();
    });

    it('enfileira sem orderUuid', async () => {
      renderHook(() => usePrintingBoard());
      await emit('print_board_payment', payment);

      expect(vi.mocked(window.electron.enqueue).mock.calls[0][0].orderUuid).toBeUndefined();
    });

    it('rotula sem o número quando o evento não traz a mesa', async () => {
      renderHook(() => usePrintingBoard());
      await emit('print_board_payment', { id: 's-1', payment_id: 'p-1' });

      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      const request = vi.mocked(window.electron.enqueue).mock.calls[0][0];
      expect(request.label).toBe('o comprovante de pagamento da mesa');
      expect(request.label).not.toContain('undefined');
    });

    it('avisa sem o número da mesa quando o evento não a traz', async () => {
      mocks.get.mockRejectedValue(new Error('503'));

      renderHook(() => usePrintingBoard());
      await emit('print_board_payment', { id: 's-1', payment_id: 'p-1' });

      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('o comprovante de pagamento da mesa:');
      expect(mocks.handleOpen.mock.calls[0][0]).not.toContain('undefined');
    });

    it('avisa quando o comprovante não chega do servidor, sem enfileirar', async () => {
      mocks.get.mockRejectedValue(new Error('503'));

      renderHook(() => usePrintingBoard());
      await emit('print_board_payment', payment);

      expect(mocks.handleOpen.mock.calls[0][0]).toContain('mesa 010');
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('servidor');
      expect(mocks.handleOpen.mock.calls[0][0]).not.toContain('fila de impressão');
      expect(window.electron.notification).toHaveBeenCalledTimes(1);
      const notice = vi.mocked(window.electron.notification).mock.calls[0][0];
      expect(notice.body).toContain('mesa 010');
      expect(notice.body).toContain('servidor');
      expect(notice.body).not.toContain('fila de impressão');
      expect(window.electron.enqueue).not.toHaveBeenCalled();
    });

    it('avisa com outro motivo quando a fila não consegue guardar o comprovante', async () => {
      vi.mocked(window.electron.enqueue).mockRejectedValue(new Error('disk full'));

      renderHook(() => usePrintingBoard());
      await emit('print_board_payment', payment);

      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('fila de impressão');
      expect(mocks.handleOpen.mock.calls[0][0]).not.toContain('servidor');
      expect(window.electron.notification).toHaveBeenCalledTimes(1);
      const notice = vi.mocked(window.electron.notification).mock.calls[0][0];
      expect(notice.body).toContain('fila de impressão');
      expect(notice.body).not.toContain('servidor');
    });

    it('não empilha listener ao remontar: emitir uma vez enfileira uma vez', async () => {
      const first = renderHook(() => usePrintingBoard());
      first.unmount();
      renderHook(() => usePrintingBoard());

      await emit('print_board_payment', payment);

      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(mocks.listeners.get('print_board_payment')?.size).toBe(1);
    });
  });

  it.each([
    [
      'print_board',
      session,
      'board print failed before reaching the queue',
      { boardSessionId: 's-1', layout: 'content' },
    ],
    [
      'print_board_billing',
      session,
      'board print failed before reaching the queue',
      { boardSessionId: 's-1', layout: 'billing-content' },
    ],
    [
      'print_board_payment',
      payment,
      'board payment receipt failed before reaching the queue',
      { boardSessionId: 's-1', paymentId: 'p-1' },
    ],
  ])('registra a falha de %s com a mensagem e os ids do documento', async (event, payload, message, context) => {
    const error = new Error('503');
    const logError = vi.spyOn(log, 'error').mockImplementation(() => undefined);
    mocks.get.mockRejectedValue(error);

    renderHook(() => usePrintingBoard());
    await emit(event, payload);

    expect(logError).toHaveBeenCalledWith(message, error, context);
    logError.mockRestore();
  });

  describe('board.waiter_called', () => {
    // id (a chamada) e board_movement_id (a sessão) diferentes: trocados na URL, o teste cai.
    const call: BoardWaiterCalledEvent = { id: 'c-1', board_movement_id: 's-1', board_number: '010' };
    const callWithoutNumber: BoardWaiterCalledEvent = { id: 'c-1', board_movement_id: 's-1' };

    it('busca o papel da chamada e enfileira uma vez, com a resposta inteira', async () => {
      const data = [
        { content: '<p>a</p>', copies: 1, device_name: null },
        { content: '<p>b</p>', copies: 2, device_name: 'Balcão' },
      ];
      mocks.get.mockResolvedValue({ data });

      renderHook(() => usePrintingBoard());
      await emit('board.waiter_called', call);

      expect(mocks.get).toHaveBeenCalledTimes(1);
      expect(mocks.get).toHaveBeenCalledWith('board-sessions/s-1/waiter-calls/c-1/content');
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      const request = vi.mocked(window.electron.enqueue).mock.calls[0][0];
      expect(request).toMatchObject({
        kind: 'board-waiter-call',
        source: 'event',
        label: 'o chamado de garçom da mesa 010',
      });
      expect(request.items.map(item => item.payload.content)).toEqual(['<p>a</p>', '<p>b</p>']);
      expect(mocks.handleOpen).not.toHaveBeenCalled();
      expect(window.electron.notification).not.toHaveBeenCalled();
    });

    it('enfileira sem orderUuid', async () => {
      renderHook(() => usePrintingBoard());
      await emit('board.waiter_called', call);

      expect(vi.mocked(window.electron.enqueue).mock.calls[0][0].orderUuid).toBeUndefined();
    });

    it('rotula sem o número quando o evento não traz a mesa', async () => {
      renderHook(() => usePrintingBoard());
      await emit('board.waiter_called', callWithoutNumber);

      expect(vi.mocked(window.electron.enqueue).mock.calls[0][0].label).toBe('o chamado de garçom da mesa');
    });

    it('avisa sem o número da mesa quando o evento não a traz', async () => {
      mocks.get.mockRejectedValue(new Error('503'));

      renderHook(() => usePrintingBoard());
      await emit('board.waiter_called', callWithoutNumber);

      expect(mocks.handleOpen.mock.calls[0][0]).toContain('o chamado de garçom da mesa:');
      expect(mocks.handleOpen.mock.calls[0][0]).not.toContain('undefined');
    });

    it.each([
      ['a busca', () => mocks.get.mockRejectedValue(new Error('503')), 'servidor', 'fila de impressão', 0],
      [
        'a fila',
        () => vi.mocked(window.electron.enqueue).mockRejectedValue(new Error('disk full')),
        'fila de impressão',
        'servidor',
        1,
      ],
    ])(
      'avisa pelos dois canais quando %s falha, com a mesa e o motivo',
      async (_name, fail, reason, otherReason, enqueued) => {
        const logError = vi.spyOn(log, 'error').mockImplementation(() => undefined);
        fail();

        renderHook(() => usePrintingBoard());
        await emit('board.waiter_called', call);

        expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
        expect(window.electron.notification).toHaveBeenCalledTimes(1);
        const toast = mocks.handleOpen.mock.calls[0][0];
        const { body } = vi.mocked(window.electron.notification).mock.calls[0][0];
        for (const text of [toast, body]) {
          expect(text).toContain('mesa 010');
          expect(text).toContain(reason);
          expect(text).not.toContain(otherReason);
        }
        expect(window.electron.enqueue).toHaveBeenCalledTimes(enqueued);
        expect(logError).toHaveBeenCalledWith('board waiter call failed before reaching the queue', expect.any(Error), {
          boardSessionId: 's-1',
          waiterCallId: 'c-1',
        });
        logError.mockRestore();
      }
    );

    it('imprime dois papéis quando o mesmo evento chega duas vezes', async () => {
      renderHook(() => usePrintingBoard());
      await emit('board.waiter_called', call);
      await emit('board.waiter_called', call);

      expect(window.electron.enqueue).toHaveBeenCalledTimes(2);
    });

    it('não avisa quando a resposta vem vazia', async () => {
      mocks.get.mockResolvedValue({ data: [] });
      vi.mocked(window.electron.enqueue).mockResolvedValue('duplicate');

      renderHook(() => usePrintingBoard());
      await emit('board.waiter_called', call);

      expect(vi.mocked(window.electron.enqueue).mock.calls[0][0].items).toEqual([]);
      expect(mocks.handleOpen).not.toHaveBeenCalled();
      expect(window.electron.notification).not.toHaveBeenCalled();
    });

    it('não empilha listener ao remontar: emitir uma vez enfileira uma vez', async () => {
      const first = renderHook(() => usePrintingBoard());
      first.unmount();
      renderHook(() => usePrintingBoard());

      await emit('board.waiter_called', call);

      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(mocks.listeners.get('board.waiter_called')?.size).toBe(1);
    });
  });

  it('não refaz os listeners a cada render', () => {
    const { rerender } = renderHook(() => usePrintingBoard());
    const subscriptions = mocks.socket.on.mock.calls.length;

    rerender();

    expect(mocks.socket.on).toHaveBeenCalledTimes(subscriptions);
    expect(mocks.socket.off).not.toHaveBeenCalled();
  });
});
