# 01 — Busca do comprovante com nova tentativa e espera crescente em erro transitório

**Issue:** [#127](https://github.com/sgrande-delivery/delivery-printer/issues/127)
**Feature:** [Pedido não fica parado quando a API falha ao entregar o comprovante](../spec.md) — issue #126
**Tipo:** fix (confiabilidade)
**Processo:** renderer
**Depende de:** —
**Status:** executada

## Branch

`feat/126-printing-receipt-fetch-resilience`, cortada de `origin/master` (`40d5aa5`) em 2026-12-05

## Objetivo

`print` deixa de desistir na primeira falha do `GET orders/{uuid}/{layout}`: erro transitório é repetido com espera crescente, e o operador só é avisado quando as tentativas acabam. O mesmo pedido + layout chegando de novo durante as tentativas junta-se à busca em curso.

## Contexto

- Cobre **RF-01** a **RF-04** e as **RN-01** a **RN-04** e **RN-07** da spec.
- Hoje: `usePrintingOrder.ts:66-99` — o `catch` do `api.get` (`:76-80`) loga, chama `notify(label, null, SERVER_FETCH_REASON)` e retorna.
- A deduplicação que impede papel duplicado é a da fila (`src/main/queue/print-queue-worker.ts:225-280`): `scan` com irmão `printed` → `already-printed`; `pending` bloqueia os dois `source`; `failed` bloqueia só o `scan`. Nada disso muda.
- O 401 já tem fluxo no `src/renderer/services/apiErrorInterceptor.ts` (renova e repete, ou manda ao login).

## Mudanças

### 1. `src/renderer/services/receiptFetch.ts` (novo)

- `RECEIPT_RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000]`, com o porquê no comentário (ver plan, "Decisões arquiteturais").
- `isTransientFetchError(err)`: `true` para erro do axios sem resposta (rede/timeout) e para 404, 408, 425, 429 e ≥ 500; `false` para cancelamento, para os demais status e para erro que não é do axios.
- `fetchWithRetry(request, { delays, signal, onRetry })`: tenta, e em erro transitório chama `onRetry(err, attempt, delay)`, espera `delay` (interrompível pelo `signal`) e tenta de novo. **Nunca rejeita**: devolve `{ ok: true, value, attempts }` ou `{ ok: false, error, attempts, aborted }`.

### 2. `src/renderer/hooks/usePrintingOrder.ts`

- `fetchAndEnqueue(order, layout, work)`: o corpo antigo do `print`, com a busca por `fetchWithRetry`. Cada nova tentativa loga `warn` `receipt fetch failed, retrying` com `orderUuid`, `sequence`, `layout`, `attempt`, `maxAttempts`, `retryInMs` e o erro por `describeError` (nunca o erro cru — spec 11, RN-02). Sucesso depois de repetir loga `info` `receipt fetched after retrying`. Desistência loga `error` com `attempts` e avisa como hoje. Abortado loga `info` e não avisa.
- `print(order, layout, source)`: guarda a busca em curso num `Map` (`useRef`) por `uuid:layout`; chegada repetida devolve a promessa em curso e loga `info` `receipt fetch already in progress, joined`; `event` que se junta promove o `source` da busca a `event` (RN-04). A entrada sai do `Map` no `finally`.
- `AbortController` em `useRef`, recriado no mount e abortado no cleanup (RN-07).

## Testes

- `src/renderer/services/__tests__/receiptFetch.test.ts` (novo): tabela de status transitório/não transitório; esperas na ordem e parada no primeiro sucesso; desistência com o último erro; erro não transitório sem nova tentativa; abort interrompe a espera.
- `src/renderer/hooks/__tests__/usePrintingOrder.test.ts`, bloco *fetching the receipt again when the API fails for a moment*, com relógio falso:
  - 404 → 200: um enfileiramento, uma marcação, nenhum aviso;
  - `print-dispatched` também repete;
  - 503 sempre: nenhum aviso até a 5ª tentativa, um aviso depois, nada enfileirado, log com `attempts: 5`;
  - 401: uma tentativa só;
  - evento em tentativas + varredura da reconexão: uma busca extra só, um enfileiramento como `event`;
  - varredura em tentativas + evento: enfileirado como `event`;
  - desmontar durante a espera: nenhuma tentativa nem aviso a mais.

## Critérios de aceitação

- [ ] Os testes acima passam, e caem com a junção de buscas removida.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes no commit.

## Implementação

- `src/renderer/services/receiptFetch.ts` (novo) e `src/renderer/hooks/usePrintingOrder.ts`, como descrito em "Mudanças".
- A junção de buscas devolve a **promessa em curso** a quem chega depois, então a varredura que se junta espera o fim da busca do evento (`Promise.all` da varredura continua aguardando tudo).

### Testes

- `src/renderer/services/__tests__/receiptFetch.test.ts` (novo): 19 casos.
- `src/renderer/hooks/__tests__/usePrintingOrder.test.ts`: 7 casos novos no bloco *fetching the receipt again when the API fails for a moment*. O teste antigo *warns when the receipt does not come from the server* continua passando sem mudança: ele lança `Error` simples, que não é erro de HTTP e por isso não se repete.
- Mutação: com a junção desligada (`if (false && running)`), os dois testes de evento + varredura caem; sem a promoção do `source`, cai o *an event joining a scan in progress is enqueued as an event*.
