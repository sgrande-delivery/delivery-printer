# Plan — Imprimir a chamada de garçom da mesa

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#150](https://github.com/sgrande-delivery/delivery-printer/issues/150)
**Branch de trabalho:** `feat/150-board-waiter-call-printing`: uma por spec, com todas as tasks em sequência, um commit por task e um PR no fim. O `/execute` completa com a base e a data

## Abordagem técnica

É o **quarto documento do `usePrintingBoard`**, pelo caminho que a [spec 67](../67-board-payment-receipt-printing/plan.md) abriu. Âncoras conferidas na `master` v3.8.0 (`6d1cf93`) em 2026-12-23.

- **O hook.** `src/renderer/hooks/usePrintingBoard.ts` tem hoje dois callbacks quase iguais, `print` (`:45-64`) e `printPayment` (`:66-90`): buscar, enfileirar e avisar com dois motivos. O terceiro seria a terceira cópia do mesmo `try/catch`. A task 152 extrai o miolo para um callback só, e os três documentos passam a dizer apenas URL, tipo e rótulo.
- **A fila.** `enqueueReceipts` (`src/renderer/services/printQueue.ts`) serve como está. Com lista vazia, o worker devolve `duplicate` sem gravar nada (`src/main/queue/print-queue-worker.ts:242-244`), então a RF-06 já é o comportamento. O teste só o fixa.
- **O aviso depois do limite de tentativas** já cobre qualquer tipo, pelo `onJobFailed` do `usePrintingOrder` (`:301`).
- **O tipo de trabalho** entra em `src/shared/printQueue.ts:8-21`, `src/renderer/helpers/receiptKind.ts:6-17` e `src/renderer/components/history/historyView.ts:15-26`.
- **O ícone** `room_service` entra na união (`src/renderer/base/Icon.tsx:6-45`), no `ICONS=` (`src/renderer/fonts/README.md:24`) e no `.woff2` regerado.

Nenhum canal IPC novo, nenhum socket novo, nada no main além do valor em `PRINT_JOB_KINDS`.

## Decisões arquiteturais

- **Escutar o evento de domínio direto** (decisão 2 da spec). Se um dia houver reimpressão pelo painel, ela pede um evento de impressão próprio, e este listener continua valendo.
- **Extrair o miolo comum do hook agora.** Com três cópias, a primeira correção num aviso deixa as outras duas para trás. A extração não muda URL, rótulo, tipo nem texto dos documentos que já existem, e os testes atuais de `usePrintingBoard.test.ts` são a prova.
- **Tipo do evento separado do `BoardPrintRequest`.** O `id` significa outra coisa (RN-03), e reaproveitar o tipo esconderia isso.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | Tipo de trabalho `board-waiter-call` na fila, com rótulo, chip e ícone | [#151](https://github.com/sgrande-delivery/delivery-printer/issues/151) | [151-board-waiter-call-job-kind.md](./tasks/151-board-waiter-call-job-kind.md) | — | pendente |
| 02 | Escutar `board.waiter_called` e enfileirar o papel | [#152](https://github.com/sgrande-delivery/delivery-printer/issues/152) | [152-listen-board-waiter-called.md](./tasks/152-listen-board-waiter-called.md) | 01 | pendente |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

A 01 antes: sem o tipo, a 02 não compila, e o validador do main recusaria o trabalho. A 01 sozinha deixa um tipo sem produtor por um commit, e isso é seguro.

## Dependências de outros repos

- **`delivery-api`** ([#2231](https://github.com/sgrande-delivery/delivery-api/issues/2231)): a rota de conteúdo. A implementação daqui não espera por ela; **o release espera**. Se o app chegar antes às lojas, cada chamada recebe 404 e vira aviso de falha no PDV.
- **`delivery-socket-api`**: nada. O evento está em release desde a v1.9.0.
- **`delivery-indoor`**: nada. O botão está só na `feat/indoor-v2` em 2026-12-23; até ela ir ao ar, a chamada se testa por `POST /api/client/boardMovements/{id}/waiter-calls`, num ambiente que não seja a produção.

A atualização chega à loja quando o operador fecha o app pela bandeja, o que pode levar dias. Versão antiga ignora o evento, sem erro.
