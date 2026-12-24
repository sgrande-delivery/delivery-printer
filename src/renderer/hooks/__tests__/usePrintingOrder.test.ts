import { act, renderHook, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrintJobSummary } from 'shared/printQueue';
import { PENDING_SCAN_INTERVAL_MS, usePrintingOrder } from '../usePrintingOrder';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  handleOpen: vi.fn(),
  socket: { on: vi.fn(), off: vi.fn() },
  state: { isConnected: true },
  refreshPrinters: vi.fn(),
  // A ordem entre a releitura de /printers e a busca do comprovante de teste é o que a RN-04 cobra, e uma
  // asserção por chamada não a mostraria.
  calls: [] as string[],
}));

vi.mock('renderer/services/api', () => ({ api: { get: mocks.get, patch: mocks.patch } }));
vi.mock('../usePrinters', () => ({ refreshPrintersAndGeometry: mocks.refreshPrinters }));
vi.mock('renderer/providers/messaging', () => ({ useMessaging: () => ({ handleOpen: mocks.handleOpen }) }));
vi.mock('../useOrderSocket', () => ({
  useOrderSocket: () => ({ socket: mocks.socket, isConnected: mocks.state.isConnected }),
}));

const order = { uuid: 'u-1', sequence: 42 };
// A lista da v2 chama de `id` o mesmo valor; o socket segue entregando `uuid`, e por isso são dois.
const pendingOrder = { id: 'u-1', sequence: 42 };
const unhandled = vi.fn();

function summary(overrides: Partial<PrintJobSummary> = {}): PrintJobSummary {
  return {
    id: 'j-1',
    kind: 'order-created',
    orderUuid: 'u-1',
    label: 'o pedido #42',
    attempts: 0,
    status: 'printed',
    createdAt: 0,
    lastError: null,
    deviceName: null,
    copies: 1,
    reprintable: false,
    ...overrides,
  };
}

function lastListener(fn: unknown): (job: PrintJobSummary) => void {
  const calls = vi.mocked(fn as typeof window.electron.onJobPrinted).mock.calls;

  return calls[calls.length - 1][0];
}

function socketHandlers(): Record<string, (payload: unknown) => void> {
  const handlers: Record<string, (payload: unknown) => void> = {};
  mocks.socket.on.mockImplementation((event: string, handler: (payload: unknown) => void) => {
    handlers[event] = handler;
  });
  return handlers;
}

const flush = (): Promise<void> => act(async () => new Promise(resolve => setTimeout(resolve, 0)));

// Para os testes com relógio falso: avança o tempo e deixa as promessas do caminho correrem.
const advance = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function httpError(status: number): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response = { status, statusText: '', headers: {}, config, data: {} } as AxiosResponse;

  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, {}, response);
}

const receipt = { data: [{ content: '<p>x</p>', copies: 1, device_name: 'Cozinha' }] };
const RECEIPT_URL = 'orders/v2/u-1/print-payload?type=created';

describe('usePrintingOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.isConnected = true;
    mocks.calls.length = 0;
    mocks.refreshPrinters.mockImplementation(async () => {
      mocks.calls.push('refresh-printers');
    });
    mocks.get.mockImplementation(async (url: string) => {
      mocks.calls.push(url);

      if (url === '/orders/v2/pending-print') {
        return { data: [pendingOrder] };
      }
      return { data: [{ content: '<p>x</p>', copies: 1, device_name: 'Cozinha' }] };
    });
    mocks.patch.mockResolvedValue({});
    vi.mocked(window.electron.enqueue).mockResolvedValue('enqueued');
    vi.mocked(window.electron.onJobPrinted).mockReturnValue(() => undefined);
    vi.mocked(window.electron.onJobFailed).mockReturnValue(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.on('unhandledRejection', unhandled);
  });

  afterEach(() => {
    process.off('unhandledRejection', unhandled);
    mocks.socket.on.mockReset();
    vi.restoreAllMocks();
  });

  it('enqueues the receipt instead of printing it, for printOrder and printShipment', async () => {
    const handlers = socketHandlers();
    mocks.state.isConnected = false;
    renderHook(() => usePrintingOrder());

    await act(async () => {
      handlers.printOrder(order);
    });
    await act(async () => {
      handlers.printShipment(order);
    });
    await flush();

    expect(window.electron.rawPrint).not.toHaveBeenCalled();
    expect(window.electron.enqueue).toHaveBeenCalledTimes(2);
    expect(window.electron.enqueue).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        kind: 'order-created',
        source: 'event',
        orderUuid: 'u-1',
        label: 'o pedido #42',
        items: [
          expect.objectContaining({
            payload: expect.objectContaining({ content: '<p>x</p>', copies: 1, deviceName: 'Cozinha' }),
          }),
        ],
      })
    );
    expect(window.electron.enqueue).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: 'order-dispatched', source: 'event' })
    );
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('marks the order when the main process says it printed', async () => {
    renderHook(() => usePrintingOrder());

    await act(async () => {
      lastListener(window.electron.onJobPrinted)(summary());
    });

    expect(mocks.patch).toHaveBeenCalledWith('/orders/u-1/printed');
  });

  it('does not mark anything for a board receipt', async () => {
    renderHook(() => usePrintingOrder());

    await act(async () => {
      lastListener(window.electron.onJobPrinted)(summary({ kind: 'board', orderUuid: undefined }));
    });

    expect(mocks.patch).not.toHaveBeenCalled();
  });

  // The test page is not an order: it must never reach PATCH /printed.
  it('does not mark anything for a test page, even if it carried an order uuid', async () => {
    renderHook(() => usePrintingOrder());

    await act(async () => {
      lastListener(window.electron.onJobPrinted)(summary({ kind: 'test', label: 'a página de teste' }));
    });

    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it('warns that it will not print again when only the mark failed, without a loose rejection', async () => {
    mocks.patch.mockRejectedValue(new Error('500'));
    renderHook(() => usePrintingOrder());

    await act(async () => {
      lastListener(window.electron.onJobPrinted)(summary());
    });
    await flush();

    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('#42');
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('não sairá de novo');
    expect(window.electron.rawPrint).not.toHaveBeenCalled();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('the scan enqueues the pending order and does not mark it', async () => {
    renderHook(() => usePrintingOrder());

    await waitFor(() => expect(window.electron.enqueue).toHaveBeenCalledTimes(1));
    await flush();

    expect(window.electron.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'order-created', source: 'scan' })
    );
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(window.electron.rawPrint).not.toHaveBeenCalled();
  });

  it('after a restart the scan does not duplicate: the queue says it printed, and only the mark is repeated', async () => {
    vi.mocked(window.electron.enqueue).mockResolvedValue('already-printed');

    renderHook(() => usePrintingOrder());

    await waitFor(() => expect(mocks.patch).toHaveBeenCalledWith('/orders/u-1/printed'));
    expect(window.electron.rawPrint).not.toHaveBeenCalled();
    expect(mocks.handleOpen).not.toHaveBeenCalled();
  });

  it('tells the main process about every connection change', async () => {
    const { rerender } = renderHook(() => usePrintingOrder());
    expect(window.electron.notifyConnection).toHaveBeenLastCalledWith(true);

    mocks.state.isConnected = false;
    rerender();
    expect(window.electron.notifyConnection).toHaveBeenLastCalledWith(false);
    await flush();
  });

  it('warns once, on screen and in the notification, when a job fails past the limit', async () => {
    renderHook(() => usePrintingOrder());

    await act(async () => {
      lastListener(window.electron.onJobFailed)(
        summary({ status: 'failed', deviceName: 'Cozinha', lastError: 'Print job failed' })
      );
    });

    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
    const message = mocks.handleOpen.mock.calls[0][0] as string;
    expect(message).toContain('#42');
    expect(message).toContain('Cozinha');
    expect(message).toContain('impressora não respondeu');
    expect(window.electron.notification).toHaveBeenCalledWith(expect.objectContaining({ body: message }));
    await flush();
  });

  it('warns when the receipt does not come from the server, and enqueues nothing', async () => {
    mocks.get.mockImplementation(async (url: string) => {
      if (url === '/orders/v2/pending-print') {
        return { data: [pendingOrder] };
      }
      throw new Error('503');
    });

    renderHook(() => usePrintingOrder());

    await waitFor(() => expect(mocks.handleOpen).toHaveBeenCalledTimes(1));
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('#42');
    expect(window.electron.enqueue).not.toHaveBeenCalled();
    expect(window.electron.notification).toHaveBeenCalledTimes(1);
  });

  it('warns when the queue could not keep the receipt', async () => {
    vi.mocked(window.electron.enqueue).mockRejectedValue(new Error('disk full'));

    renderHook(() => usePrintingOrder());

    await waitFor(() => expect(mocks.handleOpen).toHaveBeenCalledTimes(1));
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('fila de impressão');
  });

  it('a successful enqueue gives no warning at all', async () => {
    renderHook(() => usePrintingOrder());

    await waitFor(() => expect(window.electron.enqueue).toHaveBeenCalled());
    await flush();

    expect(mocks.handleOpen).not.toHaveBeenCalled();
    expect(window.electron.notification).not.toHaveBeenCalled();
  });

  // Spec 126: a API anunciou o pedido antes de gravá-lo e respondeu 404 ao comprovante; o app desistia e o
  // pedido ficava parado em "aguardando aprovação" até alguém aprovar à mão.
  describe('fetching the receipt again when the API fails for a moment', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      mocks.state.isConnected = false;
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const receiptCalls = (): number => mocks.get.mock.calls.filter(([url]) => url === RECEIPT_URL).length;

    it('retries a 404 and, when it comes, prints once and marks once', async () => {
      mocks.get.mockRejectedValueOnce(httpError(404)).mockResolvedValue(receipt);
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printOrder(order);
      });
      await advance(0);

      expect(window.electron.enqueue).not.toHaveBeenCalled();
      expect(window.electron.log).toHaveBeenCalledWith(
        'warn',
        'receipt fetch failed, retrying',
        expect.objectContaining({ orderUuid: 'u-1', sequence: 42, attempt: 1, retryInMs: 2_000 })
      );

      await advance(2_000);

      expect(receiptCalls()).toBe(2);
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(window.electron.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'order-created', source: 'event', orderUuid: 'u-1' })
      );

      await act(async () => {
        lastListener(window.electron.onJobPrinted)(summary());
      });
      await advance(120_000);

      expect(receiptCalls()).toBe(2);
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(mocks.patch).toHaveBeenCalledTimes(1);
      expect(mocks.patch).toHaveBeenCalledWith('/orders/u-1/printed');
      expect(mocks.handleOpen).not.toHaveBeenCalled();
      expect(window.electron.notification).not.toHaveBeenCalled();
    });

    it('retries the dispatched receipt too', async () => {
      mocks.get.mockRejectedValueOnce(httpError(502)).mockResolvedValue(receipt);
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printShipment(order);
      });
      await advance(2_000);

      expect(mocks.get).toHaveBeenCalledTimes(2);
      expect(mocks.get).toHaveBeenLastCalledWith('orders/v2/u-1/print-payload?type=shipment');
      expect(window.electron.enqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'order-dispatched' }));
    });

    it('warns the operator only when the attempts are over', async () => {
      mocks.get.mockRejectedValue(httpError(503));
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printOrder(order);
      });
      // 2 s + 5 s + 15 s: a quarta tentativa falhou e a quinta ainda espera os 30 s.
      await advance(22_000);

      expect(receiptCalls()).toBe(4);
      expect(mocks.handleOpen).not.toHaveBeenCalled();

      await advance(30_000);

      expect(receiptCalls()).toBe(5);
      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('#42');
      expect(window.electron.notification).toHaveBeenCalledTimes(1);
      expect(window.electron.enqueue).not.toHaveBeenCalled();
      expect(window.electron.log).toHaveBeenCalledWith(
        'error',
        'print failed before reaching the printer',
        expect.objectContaining({ orderUuid: 'u-1', attempts: 5 })
      );

      await advance(120_000);
      expect(receiptCalls()).toBe(5);
      expect(unhandled).not.toHaveBeenCalled();
    });

    it('does not retry a 401: the session has its own path', async () => {
      mocks.get.mockRejectedValue(httpError(401));
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printOrder(order);
      });
      await advance(0);

      expect(receiptCalls()).toBe(1);
      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);

      await advance(120_000);

      expect(receiptCalls()).toBe(1);
      expect(window.electron.log).not.toHaveBeenCalledWith('warn', 'receipt fetch failed, retrying', expect.anything());
    });

    it('the scan finding the order during the retries joins it, and the receipt is enqueued once', async () => {
      mocks.get.mockImplementation(async (url: string) => {
        if (url === '/orders/v2/pending-print') {
          return { data: [pendingOrder] };
        }
        if (receiptCalls() === 1) {
          throw httpError(404);
        }
        return receipt;
      });
      const handlers = socketHandlers();
      const { rerender } = renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printOrder(order);
      });
      await advance(0);

      // O socket reconecta no meio das tentativas e a varredura traz o mesmo pedido.
      mocks.state.isConnected = true;
      rerender();
      await advance(0);

      expect(receiptCalls()).toBe(1);

      await advance(2_000);

      expect(receiptCalls()).toBe(2);
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(window.electron.enqueue).toHaveBeenCalledWith(expect.objectContaining({ source: 'event' }));
    });

    // A fila deixa só o `event` passar por cima de um irmão já impresso: o painel pedindo durante a busca da
    // varredura não pode ser engolido como se fosse a rede oscilando.
    it('an event joining a scan in progress is enqueued as an event', async () => {
      mocks.state.isConnected = true;
      mocks.get.mockImplementation(async (url: string) => {
        if (url === '/orders/v2/pending-print') {
          return { data: [pendingOrder] };
        }
        if (receiptCalls() === 1) {
          throw httpError(404);
        }
        return receipt;
      });
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());
      await advance(0);

      await act(async () => {
        handlers.printOrder(order);
      });
      await advance(2_000);

      expect(receiptCalls()).toBe(2);
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(window.electron.enqueue).toHaveBeenCalledWith(expect.objectContaining({ source: 'event' }));
    });

    it('stops retrying when the hook unmounts, without warning anyone', async () => {
      mocks.get.mockRejectedValue(httpError(404));
      const handlers = socketHandlers();
      const { unmount } = renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printOrder(order);
      });
      await advance(0);
      unmount();
      await advance(120_000);

      expect(receiptCalls()).toBe(1);
      expect(mocks.handleOpen).not.toHaveBeenCalled();
      expect(window.electron.notification).not.toHaveBeenCalled();
    });
  });

  // Spec 126: a varredura só rodava na reconexão, e o pedido cuja busca falhou ficava preso enquanto o socket
  // não caísse.
  describe('the periodic scan of pending orders', () => {
    const LIST_URL = '/orders/v2/pending-print';
    const listCalls = (): number => mocks.get.mock.calls.filter(([url]) => url === LIST_URL).length;

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('scans on connection and again at every interval while connected', async () => {
      renderHook(() => usePrintingOrder());
      await advance(0);

      expect(listCalls()).toBe(1);

      await advance(PENDING_SCAN_INTERVAL_MS - 1);
      expect(listCalls()).toBe(1);

      await advance(1);
      expect(listCalls()).toBe(2);

      await advance(PENDING_SCAN_INTERVAL_MS);
      expect(listCalls()).toBe(3);
    });

    it('skips a tick while the previous scan is still running', async () => {
      let answer: (value: { data: unknown[] }) => void = () => undefined;
      mocks.get.mockImplementation((url: string) => {
        if (url === LIST_URL && listCalls() === 1) {
          return new Promise(resolve => {
            answer = resolve;
          });
        }
        return Promise.resolve(url === LIST_URL ? { data: [] } : receipt);
      });
      renderHook(() => usePrintingOrder());
      await advance(0);

      await advance(PENDING_SCAN_INTERVAL_MS);

      expect(listCalls()).toBe(1);
      expect(window.electron.log).toHaveBeenCalledWith(
        'info',
        'pending orders scan skipped: previous one still running',
        { trigger: 'interval' }
      );

      await act(async () => {
        answer({ data: [] });
      });
      await advance(PENDING_SCAN_INTERVAL_MS);

      expect(listCalls()).toBe(2);
    });

    it('stops scanning when the socket disconnects', async () => {
      const { rerender } = renderHook(() => usePrintingOrder());
      await advance(0);

      mocks.state.isConnected = false;
      rerender();
      await advance(PENDING_SCAN_INTERVAL_MS * 3);

      expect(listCalls()).toBe(1);
    });

    it('stops scanning when the hook unmounts', async () => {
      const { unmount } = renderHook(() => usePrintingOrder());
      await advance(0);

      unmount();
      await advance(PENDING_SCAN_INTERVAL_MS * 3);

      expect(listCalls()).toBe(1);
    });

    it('warns once about an order the scan keeps failing to fetch, but an event warns again', async () => {
      mocks.get.mockImplementation(async (url: string) => {
        if (url === LIST_URL) {
          return { data: [pendingOrder] };
        }
        throw httpError(403);
      });
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());
      await advance(0);

      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);

      await advance(PENDING_SCAN_INTERVAL_MS * 2);

      expect(mocks.get.mock.calls.filter(([url]) => url === RECEIPT_URL)).toHaveLength(3);
      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);

      await act(async () => {
        handlers.printOrder(order);
      });
      await advance(0);

      expect(mocks.handleOpen).toHaveBeenCalledTimes(2);
    });

    it('repeats the mark of a printed order at every scan, and warns about its failure once', async () => {
      vi.mocked(window.electron.enqueue).mockResolvedValue('already-printed');
      mocks.patch.mockRejectedValue(new Error('500'));
      renderHook(() => usePrintingOrder());
      await advance(0);
      await advance(PENDING_SCAN_INTERVAL_MS);

      expect(mocks.patch).toHaveBeenCalledTimes(2);
      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('não sairá de novo');
      expect(window.electron.rawPrint).not.toHaveBeenCalled();
    });
  });

  describe('the test receipt from the panel', () => {
    // 'Cozinha' is one of the devices the preload stub reports for this machine.
    const event = { restaurant_uuid: 'r-1', printer_id: 7 };

    beforeEach(() => {
      mocks.state.isConnected = false;
    });

    it('reads /printers before fetching the receipt, and enqueues it with its own kind', async () => {
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(mocks.calls).toEqual(['refresh-printers', '/printers/7/test-print']);
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
      expect(window.electron.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'test-receipt',
          source: 'event',
          label: 'o comprovante de teste',
          items: [
            expect.objectContaining({
              payload: expect.objectContaining({ content: '<p>x</p>', copies: 1, deviceName: 'Cozinha' }),
            }),
          ],
        })
      );
      // Sem pedido: nada a marcar e nada a deduplicar (RN-12).
      expect(vi.mocked(window.electron.enqueue).mock.calls[0][0].orderUuid).toBeUndefined();
      expect(mocks.patch).not.toHaveBeenCalled();
      expect(mocks.handleOpen).not.toHaveBeenCalled();
    });

    it('enqueues one job for one event after a remount, which is what the off in the cleanup buys', async () => {
      const handlers = socketHandlers();
      const first = renderHook(() => usePrintingOrder());
      first.unmount();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(mocks.socket.off).toHaveBeenCalledWith('printTest');
      expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
    });

    it('enqueues twice for two events: a test is not deduplicated', async () => {
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(window.electron.enqueue).toHaveBeenCalledTimes(2);
    });

    // The event reaches every PDV of the restaurant: the machine the device does not live on prints nothing,
    // and nothing falls back to the system default printer (RN-08).
    it('discards the event when no device of this machine matches, without warning the operator', async () => {
      mocks.get.mockImplementation(async (url: string) => {
        mocks.calls.push(url);
        return { data: [{ content: '<p>x</p>', copies: 1, device_name: 'Balcão do outro PDV' }] };
      });
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(window.electron.enqueue).not.toHaveBeenCalled();
      expect(window.electron.rawPrint).not.toHaveBeenCalled();
      expect(mocks.handleOpen).not.toHaveBeenCalled();
      expect(window.electron.notification).not.toHaveBeenCalled();
      expect(window.electron.log).toHaveBeenCalledWith(
        'info',
        'test receipt discarded: no matching device on this machine',
        expect.objectContaining({ printerId: 7 })
      );
    });

    it('discards the event when this machine cannot say which devices it has', async () => {
      vi.mocked(window.electron.listPrinters).mockRejectedValueOnce(new Error('spooler down'));
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(window.electron.enqueue).not.toHaveBeenCalled();
      expect(mocks.handleOpen).not.toHaveBeenCalled();
    });

    it('warns and enqueues nothing when the server does not answer the receipt', async () => {
      mocks.get.mockImplementation(async (url: string) => {
        mocks.calls.push(url);
        throw new Error('404');
      });
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(window.electron.enqueue).not.toHaveBeenCalled();
      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('o comprovante de teste');
      expect(unhandled).not.toHaveBeenCalled();
    });

    it('warns when the queue could not keep the test receipt', async () => {
      vi.mocked(window.electron.enqueue).mockRejectedValue(new Error('disk full'));
      const handlers = socketHandlers();
      renderHook(() => usePrintingOrder());

      await act(async () => {
        handlers.printTest(event);
      });
      await flush();

      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(mocks.handleOpen.mock.calls[0][0]).toContain('fila de impressão');
    });

    it('does not mark any order when a test receipt prints', async () => {
      renderHook(() => usePrintingOrder());

      await act(async () => {
        lastListener(window.electron.onJobPrinted)(
          summary({ kind: 'test-receipt', label: 'o comprovante de teste', orderUuid: undefined })
        );
      });

      expect(mocks.patch).not.toHaveBeenCalled();
    });
  });

  it('removes its listeners on unmount', () => {
    const offPrinted = vi.fn();
    const offFailed = vi.fn();
    vi.mocked(window.electron.onJobPrinted).mockReturnValue(offPrinted);
    vi.mocked(window.electron.onJobFailed).mockReturnValue(offFailed);

    const { unmount } = renderHook(() => usePrintingOrder());
    unmount();

    expect(offPrinted).toHaveBeenCalledTimes(1);
    expect(offFailed).toHaveBeenCalledTimes(1);
    expect(mocks.socket.off).toHaveBeenCalledWith('printOrder');
  });
});
