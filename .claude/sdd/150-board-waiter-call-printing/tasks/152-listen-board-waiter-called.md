# 152 — Escutar board.waiter_called e enfileirar o papel

**Issue:** [#152](https://github.com/sgrande-delivery/delivery-printer/issues/152)
**Feature:** [Imprimir a chamada de garçom da mesa](../spec.md) — issue #150
**Tipo:** feature
**Processo:** renderer (e a documentação dos eventos do `/board`)
**Depende de:** 151
**Status:** shipped

## Objetivo

Escutar `board.waiter_called` no `/board`, buscar o HTML pronto na `delivery-api` e entregá-lo à fila. É o que faz a chamada de garçom sair na impressora do PDV.

## Contexto

- Cobre **RF-01**, **RF-02**, **RF-04** a **RF-06**, **RN-01** a **RN-05** e **RN-08** da spec.
- `src/renderer/hooks/usePrintingBoard.ts` tem `print` (`:45-64`) e `printPayment` (`:66-90`) com o mesmo miolo, e o efeito dos listeners em `:92-110`. O `boardLabel` (`:27-31`) já cuida da mesa sem número.
- **A armadilha desta task (RN-03):** nos `print_board*`, `id` é a sessão. Aqui `id` é a **chamada**, e a sessão é `board_movement_id`. Invertidos, tudo compila e toda chamada dá 404.
- A rota é da [delivery-api#2231](https://github.com/sgrande-delivery/delivery-api/issues/2231). A implementação não espera por ela; o release espera.

## Mudanças

### 1. O tipo do evento

`src/renderer/types/boardPrint.ts` (alterado): o tipo novo, e o evento citado no comentário do topo.

```ts
// board.waiter_called é evento de domínio, e não pedido de impressão (spec 150). Aqui o `id` é o da CHAMADA, ao
// contrário dos print_board*, em que ele é o da sessão: a sessão vem em board_movement_id.
export interface BoardWaiterCalledEvent {
  id: string;
  board_movement_id: string;
  board_number?: string;
}
```

### 2. O miolo comum dos documentos de mesa

`src/renderer/hooks/usePrintingBoard.ts` (alterado): um callback único com o `try/catch` que hoje está em dobro, e os documentos passam a chamá-lo.

```ts
type BoardDocument = {
  url: string;
  kind: PrintJobKind;
  label: string;
  // O que vai ao log quando falha: a mensagem e os ids para o suporte achar o caso.
  failure: string;
  context: Record<string, string>;
};
```

- Ele busca `url`, chama `enqueueReceipts(response.data, { kind, source: 'event', label })` e, na falha, registra e avisa pelos dois canais, com `SERVER_FETCH_REASON` antes da resposta e `QUEUE_REASON` depois.
- `print` e `printPayment` viram chamadas a ele, com **a mesma** URL, o mesmo tipo, o mesmo rótulo e a mesma mensagem de log de hoje.
- O comentário que explica a falta do `orderUuid` fica uma vez, no miolo.

### 3. A chamada de garçom

No mesmo arquivo:

```ts
const BOARD_WAITER_CALL_LABEL = 'o chamado de garçom da mesa';
```

```ts
const printWaiterCall = useCallback(
  (call: BoardWaiterCalledEvent) =>
    printDocument({
      url: `board-sessions/${call.board_movement_id}/waiter-calls/${call.id}/content`,
      kind: 'board-waiter-call',
      label: boardLabel(BOARD_WAITER_CALL_LABEL, call.board_number),
      failure: 'board waiter call failed before reaching the queue',
      context: { boardSessionId: call.board_movement_id, waiterCallId: call.id },
    }),
  [printDocument]
);
```

E no efeito, `socket?.on('board.waiter_called', …)` com o `socket?.off('board.waiter_called')` no retorno.

### 4. A documentação dos eventos

- `CLAUDE.md:87`: `board.waiter_called` na linha do `/board`.
- `.claude/rules/printing.md`: o passo 1 (`:23`) e a tabela de eventos (`:53`), dizendo que este é de domínio e que o `id` é o da chamada. As linhas de `usePrintingBoard.ts` citadas ali mudam com a extração e são corrigidas junto.

## Testes

### `src/renderer/hooks/__tests__/usePrintingBoard.test.ts` (atualizado)

Um `describe('board.waiter_called')`, com `id` e `board_movement_id` **diferentes** no fixture:

- busca `board-sessions/s-1/waiter-calls/c-1/content` e enfileira uma vez, com a resposta inteira, `kind: 'board-waiter-call'`, `source: 'event'` e o rótulo `o chamado de garçom da mesa 010`;
- enfileira sem `orderUuid`;
- sem `board_number`, o rótulo e o aviso saem sem `undefined`;
- falha na busca avisa pelos dois canais, com a mesa e o motivo do servidor, e não enfileira;
- falha na fila avisa com o outro motivo;
- resposta `[]` não chama `handleOpen` nem `notification`;
- montar, desmontar, remontar e emitir uma vez enfileira uma vez, com um listener vivo.

Os testes que já existem para os outros três eventos passam **sem edição**: são a prova de que a extração não mudou nada.

### `src/main/queue/__tests__/print-queue-worker.test.ts` (atualizado)

- `enqueue` com `items: []` devolve `duplicate`, não grava e não anuncia. É o comportamento de hoje (`print-queue-worker.ts:242-244`), sem teste que o fixe.

### Integração / sanity

- `npm run typecheck`, `npm test` e `npm run lint` contra o baseline.
- Ponta a ponta com a API da 2231 e o socket locais: `POST` da chamada, um papel; outro `POST` dentro de 2 minutos, nenhum. **Nunca com build de produção contra a API real**: a máquina aparece como impressora da loja.

## Critérios de aceitação

- [ ] Um `board.waiter_called` enfileira um papel, pela URL com a sessão antes e a chamada depois
- [ ] O teste de remontagem cai, por mutação, sem o `off('board.waiter_called')`
- [ ] Os testes de `print_board`, `print_board_billing` e `print_board_payment` passam sem edição
- [ ] As duas falhas avisam com textos diferentes, os dois com o número da mesa
- [ ] Resposta vazia não gera trabalho nem aviso
- [ ] `CLAUDE.md` e `.claude/rules/printing.md` listam o evento
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- Retry da busca, som, alerta na tela e opção para desligar.
- Deduplicar pelo `id` da chamada: o evento sai uma vez por chamada criada.
- Extrair o miolo do `usePrintingOrder` ou do `usePrintingReceipt`, que têm regras próprias.

## Riscos monitorados

| Risco | Mitigação |
|---|---|
| `id` e `board_movement_id` trocados na URL | Valores diferentes no fixture e asserção da URL inteira |
| A extração mudar o aviso de um documento que já está em produção | Testes atuais sem edição, inclusive os textos |
| App nas lojas antes da rota da API: um aviso de falha a cada chamada | Ordem de deploy no plan, conferida no `/ship-release` |

## Implementação

**Caminho até a funcionalidade:** o cliente chama o garçom, a `delivery-api` emite `board.waiter_called` na sala da loja, e o papel sai na impressora padrão. O trabalho aparece na Fila e no Histórico como `Garçom`, com o rótulo "o chamado de garçom da mesa 07".

**Arquivos (implementação):**

- `src/renderer/hooks/usePrintingBoard.ts`: o miolo que estava em dobro (buscar, enfileirar, avisar) virou `printDocument`, e os três callbacks só dizem URL, tipo, rótulo e o que vai ao log. O novo `printWaiterCall` busca `board-sessions/{board_movement_id}/waiter-calls/{id}/content`, e o `board.waiter_called` tem o `off` no cleanup.
- `src/renderer/types/boardPrint.ts`: `BoardWaiterCalledEvent`.
- `CLAUDE.md` e `.claude/rules/printing.md`: o evento, as linhas novas do hook e a diferença do `id`.

**Testes:**

- `usePrintingBoard.test.ts`: o evento novo (URL com ids distintos, sem `orderUuid`, rótulo com e sem número, falha na busca e na fila, resposta vazia, remontagem, dois eventos são dois papéis). Para os três documentos antigos, a URL da conta e da conta parcial e a mensagem e o contexto de log, que nenhum teste cobria.
- `print-queue-worker.test.ts`: `items: []` devolve `duplicate`, não grava e não anuncia.
- O mock do `useMessaging` passou a devolver função nova a cada render, como o provider real. Com a identidade fixa, pôr `handleOpen` nas deps passava.

**Mutações:** caem sem o `off`, com os ids trocados na URL, com motivo único nas duas falhas, com a conta buscando `/content`, com deduplicação pelo `id` da chamada e com `handleOpen` nas deps do `printDocument`.

**Review (`code-reviewer-typescript`):** aprovado. O hook antigo e o novo rodaram lado a lado em 30 combinações de evento, número de mesa e falha: URL, fila, avisos e log idênticos nos três documentos que já existiam. As quatro melhorias que ele apontou foram aplicadas. O `test-writer` foi dispensado por ele: a cobertura do listener já prova o comportamento.

**Verificação:** typecheck sem erros, lint com o aviso de sempre (`Login.tsx`), 1516 testes passando (eram 1500 depois da 151).

**Ponta a ponta (2026-12-23, Linux):** app de mesa, API da delivery-api#2231, `delivery-socket-api` da `master`, este app compilado e a impressora virtual Cups-PDF. A chamada imprime uma vez, o toque repetido não gera papel, a segunda chamada sai numerada, a conta, a comanda e o comprovante de pagamento continuam saindo, a reimpressão pelo Histórico funciona e a API fora do ar avisa o operador.

**Não verificado:** Windows e impressora térmica real. No Linux com Cups-PDF, o primeiro trabalho depois de abrir o app às vezes fica "Impresso" sem chegar ao CUPS (1 em 10 na medição). Já ocorria antes desta spec: o `onRawPrint.ts` não mudou.

## Branch

`feat/150-board-waiter-call-printing`, cortada de `origin/master` (`6d1cf93`) em 2026-12-23, com o commit da spec (PR #153, ainda aberto) por baixo.
