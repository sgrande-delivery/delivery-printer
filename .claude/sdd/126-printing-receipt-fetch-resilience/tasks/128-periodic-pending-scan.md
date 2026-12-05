# 02 — Varredura periódica de pedidos pendentes enquanto conectado

**Issue:** [#128](https://github.com/sgrande-delivery/delivery-printer/issues/128)
**Feature:** [Pedido não fica parado quando a API falha ao entregar o comprovante](../spec.md) — issue #126
**Tipo:** fix (confiabilidade)
**Processo:** renderer
**Depende de:** 01 (#127)
**Status:** executada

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
- Aviso único da marcação (RN-05): `markWarnedRef` (`Set` por `uuid`) em `markPrinted`. A falha é sempre logada; o aviso sai na primeira, e a marcação que dá certo tira o pedido do conjunto.
- `.claude/rules/printing.md`, "Reentrância": a varredura passa a ser também periódica, e a junção de buscas entra na descrição.

## Testes

`src/renderer/hooks/__tests__/usePrintingOrder.test.ts`, bloco *the periodic scan of pending orders*, com relógio falso:

- conectado, roda na montagem e de novo a cada intervalo;
- com a varredura anterior presa (lista que não responde), o tick seguinte é pulado e loga;
- ao desconectar e ao desmontar, o timer para;
- falha repetida do mesmo pedido pela varredura avisa uma vez só, e um evento do mesmo pedido avisa de novo;
- marcação que falha em duas varreduras é tentada duas vezes e avisada uma.

## Critérios de aceitação

- [ ] Os testes acima passam, e o de sobreposição cai sem a guarda.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes no commit.

## Implementação

- `src/renderer/hooks/usePrintingOrder.ts` e `.claude/rules/printing.md`, como descrito em "Mudanças".
- **Decisão tomada na execução:** o aviso único da **marcação** não estava no desenho inicial. Ele apareceu ao perceber que, com a varredura a cada 90 s, um pedido impresso cujo `PATCH /printed` falha sempre (`already-printed` → `markPrinted`) repetiria o aviso "Foi impresso … a marcação será tentada outra vez" a cada intervalo. Registrado na RN-05 da spec.
- A varredura que pega a lista da reconexão e cruza com uma varredura antiga ainda em curso é **pulada** (a guarda não distingue `connect` de `interval`). O pedido criado durante a queda entra no próximo intervalo, no máximo 90 s depois.

### Testes

- `src/renderer/hooks/__tests__/usePrintingOrder.test.ts`: 6 casos novos no bloco *the periodic scan of pending orders*, com relógio falso.
- Mutação: sem a guarda `scanningRef`, cai o *skips a tick while the previous scan is still running*; sem o `clearInterval` no cleanup, caem os dois de parada (desconectar e desmontar).
