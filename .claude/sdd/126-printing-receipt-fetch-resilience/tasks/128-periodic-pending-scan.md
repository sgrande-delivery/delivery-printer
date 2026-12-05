# 02 — Varredura periódica de pedidos pendentes enquanto conectado

**Issue:** [#128](https://github.com/sgrande-delivery/delivery-printer/issues/128)
**Feature:** [Pedido não fica parado quando a API falha ao entregar o comprovante](../spec.md) — issue #126
**Tipo:** fix (confiabilidade)
**Processo:** renderer
**Depende de:** 01 (#127)
**Status:** pendente

## Branch

`feat/126-printing-receipt-fetch-resilience`, cortada de `origin/master` (`40d5aa5`) em 2026-12-05

## Objetivo

Enquanto o `/order` está conectado, `GET /orders/print/list` roda a cada 90 s, além da varredura da reconexão, sem varreduras simultâneas; e a falha do mesmo pedido redescoberta pela varredura avisa o operador uma vez só.

## Contexto

- Cobre **RF-05**, **RF-06**, **RN-05** e **RN-06** da spec.
- Hoje: `usePrintingOrder.ts:195-210` (na base) — `findOrders` só roda quando `isConnected` muda.
- Com a 01, a varredura que encontra um pedido em tentativas se junta a elas; a que encontra um pedido já enfileirado esbarra na deduplicação da fila (`duplicate`), e a que encontra um já impresso mas não marcado repete só a marcação (`already-printed` → `markPrinted`). Isso faz da varredura periódica também a nova tentativa da **marcação** que falhou — o texto de `markPrinted` passa a dizer "próxima varredura", não "próxima reconexão".

## Mudanças

### `src/renderer/hooks/usePrintingOrder.ts`

- `PENDING_SCAN_INTERVAL_MS = 90_000`, exportada (o teste a usa), com o porquê no comentário.
- `scanPending(trigger: 'connect' | 'interval')`: `useCallback` com guarda `scanningRef`; com uma varredura em curso, loga `info` `pending orders scan skipped: previous one still running` e retorna. Loga `info` `pending orders scan found orders` com `count` quando a lista não vem vazia (lista vazia não loga: seriam 960 linhas por dia).
- O efeito de `isConnected`: avisa o main (`notifyConnection`) como hoje; conectado, roda `scanPending('connect')` e arma `setInterval(() => scanPending('interval'), PENDING_SCAN_INTERVAL_MS)`; o cleanup limpa o timer.
- Aviso único (RN-05): `notifiedRef` (`Set` por `uuid:layout`). Falha de busca com `source === 'scan'` cuja chave já avisou só loga; o sucesso da busca tira a chave do conjunto.

## Testes

`src/renderer/hooks/__tests__/usePrintingOrder.test.ts`, bloco *the periodic scan of pending orders*, com relógio falso:

- conectado, roda na montagem e de novo a cada intervalo;
- com a varredura anterior presa (lista que não responde), o tick seguinte é pulado e loga;
- ao desconectar e ao desmontar, o timer para;
- falha repetida do mesmo pedido pela varredura avisa uma vez só.

## Critérios de aceitação

- [ ] Os testes acima passam, e o de sobreposição cai sem a guarda.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes no commit.
