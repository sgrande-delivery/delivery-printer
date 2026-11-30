# 04 — Comprovante de teste do servidor: o evento `printTest`, a busca e a fila

**Issue:** [#113](https://github.com/sgrande-delivery/delivery-printer/issues/113)
**Feature:** [Área imprimível na API e comprovante de teste pelo servidor](../spec.md) — issue #109
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#110), 02 (#111)
**Status:** pendente

## Objetivo

A segunda metade da feature. O app passa a ouvir `printTest` no namespace `/order`; ao receber, relê `/printers` — para já valer a correção que o suporte acabou de fazer no painel —, busca `GET /printers/{id}/test-print` e enfileira pela fila durável com um `kind` próprio. E imprime **só** na máquina em que aquele dispositivo do Windows existe, sem cair para a impressora padrão do sistema.

## Contexto

- Cobre a **RF-04** (o quarto momento), a **RF-05**, a **RF-06**, a **RF-08** e as **RN-08**, **RN-09**, **RN-11** e **RN-12** da spec, e as **decisões pendentes 1 e 4**.
- **O listener entra no `usePrintingOrder`** (`src/renderer/hooks/usePrintingOrder.ts:89-102`), que já é dono do `/order` e já tem o `notify` (`:38`), o `log` e o `enqueueReceipts`. Hook novo no mesmo namespace **derrubaria o socket do outro** no desmonte: os `SocketStore` são singletons de módulo e o cleanup do `useOrderSocket` chama `disconnect()` (`.claude/rules/printing.md`, "Vazamento de listener").
- **`on` exige `off` no cleanup**, com o efeito dependendo de `socket`. Sem isso cada remontagem empilha um listener, que é como o mesmo comprovante sai duas, três, quatro vezes — já aconteceu no `usePrintingBoard`.
- A resposta tem a **forma do `ReceiptResponse`** já consumido (`src/renderer/services/printQueue.ts:5`), então `enqueueReceipts` serve **sem contrato novo**. Um item, `copies: 1`, `device_name` nunca nulo.
- **O filtro da RN-08 é aqui, no renderer:** o evento vai para a sala do restaurante e **todo PDV da loja o recebe**. Quem sabe quais dispositivos existem nesta máquina é o `usePrinters` (`devices`, via `listPrinters`) e o `findPrinterByDeviceName` (`src/shared/printerMatch.ts:20`). Sem casamento: descartar com linha de log e **não enfileirar nada**. Descartar no main viraria trabalho **falhado** no Histórico de todo PDV da loja a cada teste.
- É o **oposto** do comprovante de pedido, em que `device_name` nulo ou sem casamento significa "a padrão do sistema" de propósito (`.claude/rules/printing.md`, "O contrato do `rawPrint`"). A task não "corrige" aquele comportamento — ele é desejado para a loja com uma impressora só.
- O `kind` novo **não entra no `MARKED_IN_API`** (`usePrintingOrder.ts:21`), que é lista de permissão exatamente para que tipo novo não passe a marcar pedido por omissão, e o trabalho **não tem `orderUuid`**: nada a marcar e nada a deduplicar. **Dois testes em sequência imprimem duas vezes**, e é o desejado — é o suporte pedindo de novo.
- O `kind` é **`test-receipt`** (decisão pendente 1), convivendo com o `test` da página local: a Fila e o Histórico precisam distinguir os dois, e o `receiptKind.ts` já é a tabela de rótulo e ícone por `kind`.
- O `PrintJobKind` é união fechada em `src/shared/printQueue.ts:4`, lida pelos dois processos, e o `RECEIPT_KINDS` é `Record<PrintJobKind, …>` (`src/renderer/helpers/receiptKind.ts:6`): acrescentar o valor **obriga** a entrada na tabela, que é a rede que evita trabalho sem nome na tela.
- **Contrato cross-repo:** a rota da `delivery-api` e o relay do `delivery-socket-api` podem não estar no ar. **Implementar contra o contrato, sem mock, sem stub e sem TODO** (CLAUDE.md, "Contrato cross-repo não bloqueia implementação"); o aviso de ordem de deploy vai no relatório do ship.

## Mudanças

### 1. O `kind` novo

`src/shared/printQueue.ts` (alterado):

```diff
-export type PrintJobKind = 'order-created' | 'order-dispatched' | 'board' | 'board-billing' | 'test';
+export type PrintJobKind =
+  | 'order-created'
+  | 'order-dispatched'
+  | 'board'
+  | 'board-billing'
+  // A página de teste e a de medição desta máquina, montadas no main (spec 95).
+  | 'test'
+  // O comprovante de teste renderizado pela delivery-api com a configuração vigente (spec 109).
+  | 'test-receipt';
```

`src/renderer/helpers/receiptKind.ts` (alterado): a entrada do `test-receipt` com rótulo e ícone próprios, distintos do `test` (`:11`), para a Fila e o Histórico não chamarem as duas coisas de "Teste".

### 2. A busca do comprovante de teste

`src/renderer/services/testReceipt.ts` (novo): `fetchTestReceipt(printerId: number): Promise<ReceiptResponse[]>` sobre `api.get<ReceiptResponse[]>(\`printers/${printerId}/test-print\`)`. Pelo `api` de `services/api.ts`, que já tem `baseURL`, `withCredentials` e o header `App: admin` — **não** montar URL absoluta com `constants.BASE_URL` (`.claude/rules/renderer-ui.md`).

### 3. O listener, a releitura e o enfileiramento

`src/renderer/hooks/usePrintingOrder.ts` (alterado): um `printTest` ao lado dos dois `on` que já existem (`:90` e `:94`), com o `off` correspondente no cleanup (`:98-101`), e um `printTestReceipt` em `useCallback` que:

1. **relê `/printers`** e espera a reprojeção do cache (RF-04, quarto momento) — é o que faz o laço do suporte fechar num clique;
2. busca a resposta; falha → `notify` com o `SERVER_FETCH_REASON` que já existe (`src/renderer/helpers/printFailure.ts`) e sai;
3. **confere o `device_name` contra os dispositivos desta máquina** (RN-08); sem casamento → `log.info`/`log.warn` e **sai sem enfileirar e sem avisar o operador** (não é falha dele: o teste era de outra máquina);
4. `enqueueReceipts(receipts, { kind: 'test-receipt', source: 'event', label: '<o comprovante de teste>' })` — **sem `orderUuid`** (RN-12);
5. falha do enfileiramento → `notify` com o `QUEUE_REASON` que já existe (`:23`).

O `label` é o que o operador lê no aviso e no Histórico: em pt-BR, no mesmo formato dos vizinhos (`TEST_PRINT_LABEL`, `src/main/testPrintPage.ts:36`).

### 4. Como o hook sabe os dispositivos

O `usePrintingOrder` hoje não lê a lista de impressoras. Opções, na ordem de preferência:

1. `window.electron.listPrinters()` direto no momento do evento — a resposta é do momento da impressão, que é a que importa, e não acopla o hook ao `usePrinters`;
2. ler o `usePrinters` — o store é compartilhado e já está montado pelo shell, mas o hook passaria a depender do estado de uma tela.

Preferir a **1**, com `catch` que loga e, por segurança, **descarta** quando não conseguir ler a lista: sem saber quais dispositivos existem, imprimir é arriscar o papel na impressora errada de outro PDV.

## Testes

### `src/renderer/hooks/__tests__/usePrintingOrder.test.ts` (atualizado) — ou arquivo irmão

- Montar, desmontar, remontar e emitir `printTest` **uma** vez enfileira **um** trabalho (RN-11). É o teste que cai se o `off` sair.
- `printTest` com `device_name` que casa um dispositivo desta máquina: relê `/printers` **antes** da busca, e enfileira com `kind: 'test-receipt'` e sem `orderUuid`.
- `device_name` que **não** casa: nada enfileirado, nada avisado ao operador, uma linha de log.
- `listPrinters` rejeitando: nada enfileirado.
- Falha da busca: `notify` chamado, nada enfileirado.
- `onJobPrinted` com `kind: 'test-receipt'` **não** chama `PATCH /orders/:uuid/printed` (RN-12).
- Dois `printTest` em sequência enfileiram **dois** trabalhos (não há deduplicação).

### `src/renderer/helpers/__tests__/` (atualizado, se houver teste do `receiptKind`)

- `test-receipt` tem rótulo e ícone, e o rótulo é **diferente** do `test`.

### Integração / sanity

- O ícone novo, se for inédito, entra na união `IconName` **e** na lista que gera o recorte da fonte (`src/renderer/fonts/README.md`): ícone fora dela aparece como **texto** (`.claude/rules/renderer-ui.md`).
- `npm run typecheck`, `npm test` e `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:23`).

## Critérios de aceitação

- [ ] Emitir `printTest` para um cadastro cuja impressora existe nesta máquina enfileira um trabalho `test-receipt` e o comprovante sai
- [ ] O app relê `/printers` **antes** de buscar o HTML, então mudar a largura no painel e mandar o teste em seguida imprime na largura nova
- [ ] Emitir `printTest` para um cadastro cuja impressora **não** existe nesta máquina não enfileira nada e **nada sai na impressora padrão**
- [ ] O trabalho não dispara `PATCH /orders/:uuid/printed`
- [ ] Dois testes em sequência imprimem duas vezes
- [ ] Montar/desmontar/remontar e emitir uma vez enfileira **um** trabalho
- [ ] Fila e Histórico mostram o trabalho com rótulo próprio, distinto da página de teste local
- [ ] `grep -rn "webContents.print" src/` continua mostrando **um** ponto de chamada
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- **Botão na tela do app** para pedir o comprovante de teste — task 05.
- **Confirmação de volta ao painel.** Decidido: via única (spec, "Fora do escopo").
- **Montar o HTML do comprovante de teste aqui** (RN-09). Ele vem da `delivery-api`; a página de teste e a de medição locais são a única exceção do repo e **não crescem**.
- **Deduplicação do comprovante de teste.** Não tem pedido, e repetir é o desejado.
- **Mexer no fallback para a impressora padrão do comprovante de pedido.** Lá ele é desejado.
- **A varredura `GET /orders/print/list`** e qualquer coisa do caminho do pedido.

## Branch

`feat/109-printing-area-api-and-test-receipt`, a branch da spec, com um commit por task. Base sugerida: `origin/master`.
