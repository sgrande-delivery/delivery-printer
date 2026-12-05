import { AxiosError, AxiosHeaders, type AxiosResponse, CanceledError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithRetry, isTransientFetchError } from '../receiptFetch';

function httpError(status: number): AxiosError {
  const config = { headers: new AxiosHeaders() };
  const response = { status, statusText: '', headers: {}, config, data: {} } as AxiosResponse;

  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', config, {}, response);
}

const networkError = (): AxiosError => new AxiosError('Network Error', 'ERR_NETWORK', { headers: new AxiosHeaders() });

describe('isTransientFetchError', () => {
  it.each([404, 408, 425, 429, 500, 502, 503, 504])('repeats HTTP %i', status => {
    expect(isTransientFetchError(httpError(status))).toBe(true);
  });

  // 401 has its own path in the apiErrorInterceptor: what reaches here is a session the API refused.
  it.each([400, 401, 403, 409, 422])('does not repeat HTTP %i', status => {
    expect(isTransientFetchError(httpError(status))).toBe(false);
  });

  it('repeats a network error or a timeout, where the server said nothing', () => {
    expect(isTransientFetchError(networkError())).toBe(true);
    expect(isTransientFetchError(new AxiosError('timeout', 'ECONNABORTED'))).toBe(true);
  });

  it('does not repeat a canceled request nor an error that is not from HTTP', () => {
    expect(isTransientFetchError(new CanceledError())).toBe(false);
    expect(isTransientFetchError(new Error('boom'))).toBe(false);
    expect(isTransientFetchError('boom')).toBe(false);
  });
});

describe('fetchWithRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits each delay before the next attempt, and stops at the first success', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(httpError(404))
      .mockRejectedValueOnce(networkError())
      .mockResolvedValue('ok');
    const onRetry = vi.fn();

    const pending = fetchWithRetry(request, { delays: [100, 200, 300], signal: new AbortController().signal, onRetry });

    await vi.advanceTimersByTimeAsync(99);
    expect(request).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(200);

    await expect(pending).resolves.toEqual({ ok: true, value: 'ok', attempts: 3 });
    expect(onRetry.mock.calls.map(([, attempt, delay]) => [attempt, delay])).toEqual([
      [1, 100],
      [2, 200],
    ]);
  });

  it('gives up after the last delay with the last error', async () => {
    const error = httpError(503);
    const request = vi.fn().mockRejectedValue(error);

    const pending = fetchWithRetry(request, {
      delays: [100, 200],
      signal: new AbortController().signal,
      onRetry: vi.fn(),
    });
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(pending).resolves.toEqual({ ok: false, error, attempts: 3, aborted: false });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('does not repeat an error that is not transient', async () => {
    const request = vi.fn().mockRejectedValue(httpError(403));
    const onRetry = vi.fn();

    const result = await fetchWithRetry(request, { delays: [100], signal: new AbortController().signal, onRetry });

    expect(result).toEqual(expect.objectContaining({ ok: false, attempts: 1, aborted: false }));
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('stops waiting as soon as it is aborted, without another attempt', async () => {
    const controller = new AbortController();
    const request = vi.fn().mockRejectedValue(httpError(404));

    const pending = fetchWithRetry(request, { delays: [10_000], signal: controller.signal, onRetry: vi.fn() });
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();

    await expect(pending).resolves.toEqual(expect.objectContaining({ ok: false, attempts: 1, aborted: true }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
