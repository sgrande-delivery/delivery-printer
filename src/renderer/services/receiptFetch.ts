import axios from 'axios';

// Espera antes da 2ª, 3ª, 4ª e 5ª tentativa: cinco tentativas em ~52 s. O primeiro degrau é curto porque o
// caso medido (spec 126) é a delivery-api avisando o printer antes de terminar de gravar o pedido, e isso
// se resolve em milissegundos; os seguintes cobrem um restart de container ou um 502 do Nginx, que duram
// dezenas de segundos. Mais que isso já é queda, e quem recolhe o pedido é a varredura de pendentes.
export const RECEIPT_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000];

// 404 entra de propósito: o pedido que a API anunciou e ainda não gravou responde 404 por alguns instantes.
// 401 não entra: o apiErrorInterceptor já renova a sessão e repete a chamada, ou manda para o login — o que
// chega aqui como 401 é sessão recusada, e repetir não muda a resposta. 403 e os demais 4xx também não.
const TRANSIENT_STATUS = new Set([404, 408, 425, 429]);

export function isTransientFetchError(err: unknown): boolean {
  if (!axios.isAxiosError(err) || axios.isCancel(err)) {
    return false;
  }

  const status = err.response?.status;

  // Sem resposta é rede ou timeout: o servidor não chegou a dizer nada.
  if (status === undefined) {
    return true;
  }

  return status >= 500 || TRANSIENT_STATUS.has(status);
}

export type RetryResult<T> =
  { ok: true; value: T; attempts: number } | { ok: false; error: unknown; attempts: number; aborted: boolean };

type RetryOptions = {
  delays: readonly number[];
  signal: AbortSignal;
  onRetry: (err: unknown, attempt: number, delayMs: number) => void;
};

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);

    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }

    signal.addEventListener('abort', done);
  });
}

// Nunca rejeita: o chamador decide o que avisar a partir do resultado, e uma promessa solta aqui seria
// rejeição não tratada no meio do caminho da impressão.
export async function fetchWithRetry<T>(request: () => Promise<T>, options: RetryOptions): Promise<RetryResult<T>> {
  const { delays, signal, onRetry } = options;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return { ok: true, value: await request(), attempts: attempt };
    } catch (err) {
      const delay = delays[attempt - 1];

      if (delay === undefined || !isTransientFetchError(err) || signal.aborted) {
        return { ok: false, error: err, attempts: attempt, aborted: signal.aborted };
      }

      onRetry(err, attempt, delay);
      await wait(delay, signal);

      if (signal.aborted) {
        return { ok: false, error: err, attempts: attempt, aborted: true };
      }
    }
  }
}
