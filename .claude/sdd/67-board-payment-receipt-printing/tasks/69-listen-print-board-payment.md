# 69 — Escutar print_board_payment e enfileirar o comprovante

**Issue:** [#69](https://github.com/sgrande-delivery/delivery-printer/issues/69)
**Feature:** [Imprimir o comprovante de pagamento de conta de mesa](../spec.md) — issue #67
**Tipo:** feature
**Processo:** renderer (e a documentação dos eventos do `/board`)
**Depende de:** 68
**Status:** executada

## Objetivo

Escutar `print_board_payment` no namespace `/board`, buscar o HTML pronto na `delivery-api` e entregá-lo à fila do main. É o que faz o comprovante de pagamento de mesa realmente sair na impressora do PDV, qualquer que seja a origem do pagamento.

## Contexto

- Cobre **RF-01**, **RF-02**, **RF-04**, **RF-05** e as **RN-01 a RN-04**, **RN-06**, **RN-08** e **RN-10** da spec.
- **O `usePrintingBoard`** (`src/renderer/hooks/usePrintingBoard.ts`) já faz exatamente este caminho para os outros dois documentos de mesa (linhas de 2026-12-07):
  - O `print` (`:43-62`) busca o conteúdo, chama `enqueueReceipts` e avisa o operador nas **duas** falhas, com motivos diferentes: `SERVER_FETCH_REASON`, importado de `renderer/helpers/printFailure`, e `QUEUE_REASON`, local em `:18`.
  - O rótulo vem do `boardLabel` (`:25-29`), que deixa a mesa sem número em vez de escrever "undefined" (#108).
  - O efeito de `:64-77` registra os listeners e faz o `off` no cleanup.
- **O que muda:** a rota do comprovante tem um id a mais (`board-sessions/{id}/payments/{payment_id}/receipt-content`), então ela não cabe no `Record<PrintingLayoutOptions, PrintJobKind>` de hoje (`:11-16`), que assume que o layout é sufixo do mesmo recurso. O comprovante ganha um callback próprio ao lado do `print`, e não um "layout" que esconde outro formato de URL.
- **O payload** (RN-08). O tipo mora em `src/renderer/types/boardPrint.ts`, ao lado do `BoardPrintRequest`, e declara só o que se usa: `id`, `payment_id` e `board_number?`. O contrato promete o `board_number`, mas a resposta não é validada contra o tipo, e o #108 foi exatamente um campo obrigatório que o servidor não mandava. `restaurant_id` e `restaurant_uuid` endereçam a sala e não são lidos aqui.
- **A armadilha já paga desta base (RN-02):** este mesmo hook ficou sem `off('print_board')` por um tempo, e cada remontagem empilhava um listener — o mesmo comprovante saindo duas, três, quatro vezes no restaurante. Todo `socket?.on` dentro de `useEffect` tem o `off` do mesmo evento no retorno, e o efeito depende de `socket`.
- **Sem `orderUuid` e fora de `MARKED_IN_API`** (RN-03/RN-04):
  - Não existe `PATCH /printed` para pagamento, e não há varredura de reconexão que traga o comprovante de volta.
  - O worker só deduplica com `orderUuid` (`print-queue-worker.ts:246-271`), então dois eventos são dois comprovantes, que é o certo.
  - A lista de `usePrintingOrder.ts:27` é de **permissão**, e `board-payment` fica fora dela sem mudança nenhuma.
- **O HTML não é renderizado aqui** (RN-01): vem pronto da `delivery-api`. Nada de ler `coverage`, formatar valor ou montar layout.
- **Agnóstico à origem** (RN-10): painel, app do garçom, cobrança online (app de mesa ou app do garçom) e reimpressão chegam no mesmo evento. O hook não lê nem ramifica por origem.
- A falha **depois** do limite de tentativas já é coberta: o `onJobFailed` do `usePrintingOrder` (`:299-305`) avisa para **qualquer** tipo de trabalho, inclusive mesa. Nada a fazer lá.
- **Sem retry na busca**, pela recomendação da decisão pendente 1 da spec: igual aos outros documentos de mesa, e o `fetchWithRetry` da spec 126 **não** entra aqui. Se o dev decidir o contrário antes da execução, a mudança vale para os três documentos de mesa, em spec própria.
- O evento é emitido pela spec [delivery-socket-api#61](https://github.com/sgrande-delivery/delivery-socket-api/issues/61) e a rota é criada pela [delivery-api#1466](https://github.com/sgrande-delivery/delivery-api/issues/1466). Em 2026-12-07 nenhuma das duas existia em branch remota. O `/execute` vai perguntar se estão no ar, e pelo CLAUDE.md esta task **não espera** (RN-07).

## Mudanças

### 1. O tipo do payload do evento

`src/renderer/types/boardPrint.ts` (alterado): acrescentar o tipo depois do `BoardPrintRequest`, e citar o evento novo no comentário do topo do arquivo.

```ts
// O que o delivery-socket-api repassa em print_board_payment (contrato da spec 67 daqui, da 61 do socket e
// da 1466 da delivery-api). O emissor manda também restaurant_id e restaurant_uuid, que só endereçam a sala.
// O board_number é prometido, e fica opcional pelo mesmo motivo do BoardPrintRequest.
export interface BoardPaymentPrintRequest {
  id: string;
  payment_id: string;
  board_number?: string;
}
```

### 2. O rótulo, com o mesmo fallback

`src/renderer/hooks/usePrintingBoard.ts` (alterado). O `boardLabel` (`:25-29`) passa a receber o sujeito e o número, para que os três documentos tenham o mesmo fallback. É a única mudança no caminho do `print_board` e do `print_board_billing`, e o rótulo deles fica idêntico:

```ts
const BOARD_LABEL = 'o comprovante da mesa';

const BOARD_PAYMENT_LABEL = 'o comprovante de pagamento da mesa';

// O rótulo é o que o operador lê no Histórico, na Fila e no aviso de falha. print_board e print_board_billing
// não trazem o número da mesa (ver BoardPrintRequest); print_board_payment o promete, mas nada o valida. Sem
// número, o rótulo fica sem número, em vez de "mesa undefined".
function boardLabel(subject: string, boardNumber: string | undefined): string {
  const number = boardNumber == null ? '' : String(boardNumber).trim();

  return number ? `${subject} ${number}` : subject;
}
```

E no `print`: `const label = boardLabel(BOARD_LABEL, session.board_number);`.

### 3. O callback do comprovante

`src/renderer/hooks/usePrintingBoard.ts` (alterado): um `printPayment` ao lado do `print`, com a mesma estrutura de dois estágios e dois motivos de falha:

```ts
const printPayment = useCallback(async (request: BoardPaymentPrintRequest) => {
  const label = boardLabel(BOARD_PAYMENT_LABEL, request.board_number);
  let reason = SERVER_FETCH_REASON;

  try {
    const response = await api.get<ReceiptResponse[]>(
      `board-sessions/${request.id}/payments/${request.payment_id}/receipt-content`
    );

    reason = QUEUE_REASON;

    // Sem orderUuid, como os outros documentos de mesa: não há PATCH /printed para pagamento nem varredura que o
    // traga de volta, e dois eventos são dois comprovantes — o segundo é o painel reimprimindo.
    await enqueueReceipts(response.data, { kind: 'board-payment', source: 'event', label });
  } catch (err) {
    log.error('board payment receipt failed before reaching the queue', err, {
      boardSessionId: request.id,
      paymentId: request.payment_id,
    });

    const notice = buildPrintFailureNotice(label, null, reason);
    handleOpenRef.current(notice.body);
    window.electron.notification(notice).catch((err: unknown) => log.error('notification failed', err));
  }
}, []);
```

### 4. O listener

`src/renderer/hooks/usePrintingBoard.ts` (alterado), no efeito de `:64-77`:

```diff
     socket?.on('print_board', (session: BoardPrintRequest) => {
       print(session, 'content');
     });
 
+    socket?.on('print_board_payment', (request: BoardPaymentPrintRequest) => {
+      printPayment(request);
+    });
+
     return () => {
       socket?.off('print_board_billing');
       socket?.off('print_board');
+      socket?.off('print_board_payment');
     };
-  }, [print, socket]);
+  }, [print, printPayment, socket]);
```

### 5. A documentação dos eventos do `/board`

- `CLAUDE.md`, tabela "Arquitetura de sockets" (`:87`): a linha `/board` passa a listar `print_board`, `print_board_billing` e `print_board_payment`.
- `.claude/rules/printing.md`:
  - passo 1 de "O que acontece quando um pedido chega" (`:23`): acrescentar `print_board_payment` com a linha dele no hook, e corrigir na mesma frase as linhas que já estão velhas. Os pontos de `usePrintingOrder.ts` estão hoje em `:264` e `:268`, não em `:90` e `:94`, e os do `usePrintingBoard.ts` ficam onde a mudança desta task os deixar;
  - tabela de eventos (`:53`): a linha `/board` ganha `print_board_payment`.

## Testes

### `src/renderer/hooks/__tests__/usePrintingBoard.test.ts` (atualizado)

**O socket falso precisa remover no `off`** (RN-02). O mock de hoje (`socket: { on: vi.fn(), off: vi.fn() }`, `:9`) não remove listener nenhum, e o padrão `mock.calls.find(...)` (`:22` e `:54`) pega o **primeiro** handler registrado. Com ele, o teste de remontagem passa mesmo sem o `off`. A solução é trocar por um emissor mínimo, mantendo `on` e `off` como `vi.fn` com implementação, para os testes existentes seguirem valendo:

```ts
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
```

O teste emite chamando **todos** os listeners vivos do evento, e o `beforeEach` limpa o `listeners`, porque o `vi.clearAllMocks()` não toca no `Map`.

Os cenários:

- Emitir `print_board_payment` com `{ id: 's-1', payment_id: 'p-1', board_number: '010' }` busca `board-sessions/s-1/payments/p-1/receipt-content` e chama `window.electron.enqueue` **uma** vez, com a resposta inteira, `kind: 'board-payment'`, `source: 'event'` e o label `o comprovante de pagamento da mesa 010`.
- O trabalho enfileirado **não** leva `orderUuid` (RN-03).
- **Sem `board_number`**, o label é `o comprovante de pagamento da mesa` e não contém `undefined`, nem no `enqueue` nem no toast de falha (RN-08). É o molde de `:65-81`.
- Falha no `api.get` mostra o toast com `mesa 010` e `servidor`, dispara `window.electron.notification` e não enfileira.
- Falha no `enqueue` mostra uma mensagem **diferente**, com `fila de impressão`. O operador precisa saber se o problema foi o servidor ou o app.
- `print_board` e `print_board_billing` continuam funcionando como hoje. Os testes de `:36-103` ficam verdes sem mudança de asserção, e é isso que prova que o novo `boardLabel` não alterou os rótulos deles.
- **Montar, desmontar, remontar e emitir uma vez enfileira uma vez** (RN-02) — o teste que prova o `off`. Conferir por mutação que ele cai, com dois `enqueue`, quando o `off('print_board_payment')` é removido.

### Integração / sanity

- `npm run typecheck` sem erros.
- `npm test` passando.
- `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:22`).

## Critérios de aceitação

- [ ] Emitir `print_board_payment` enfileira uma vez, com a resposta inteira e `kind: 'board-payment'`
- [ ] O trabalho vai sem `orderUuid` e com o número da mesa no `label`; sem `board_number`, o label não tem número nem `undefined`
- [ ] Montar/desmontar/remontar e emitir **uma** vez enfileira **uma** vez, e o teste cai sem o `off` (RN-02)
- [ ] As duas falhas dão mensagens diferentes, no toast **e** na notificação do sistema
- [ ] Nenhum caminho novo dispara `PATCH /orders/:uuid/printed` (RN-04)
- [ ] `print_board` e `print_board_billing` seguem com o comportamento e os rótulos de hoje
- [ ] O `CLAUDE.md` e a `.claude/rules/printing.md` listam `print_board_payment` no `/board`, com linhas que batem com o código
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- **Varredura de reconexão** para comprovantes perdidos enquanto o PDV estava offline: não há rota de listagem de pendentes de mesa, e a spec da `delivery-api` não cria uma. A recuperação é o botão de reimprimir do painel.
- **Marcar o pagamento como impresso na API** (RN-03): não existe rota, e não é para criar.
- **Retry da busca** (decisão pendente 1 da spec).
- **Ler ou ramificar pela origem do pagamento** (RN-10).
- Mexer no `MARKED_IN_API` do `usePrintingOrder` — `board-payment` fica fora, e isso é o padrão, não uma mudança.
- Pré-visualizar o comprovante na tela de Configurações de impressão.
- Refatorar o `print`/`PrintingLayoutOptions` existente: ele continua servindo os dois documentos que já tem. O `boardLabel` ganhar o sujeito como parâmetro é o único toque ali.

## Implementação

**Caminho até a funcionalidade:** não há tela nova. O `AppShell` monta o `usePrintingBoard` (RN-06), e um `print_board_payment` no `/board` busca `board-sessions/{id}/payments/{payment_id}/receipt-content` e enfileira o comprovante. Ele aparece como `Pagamento` na Fila, no Histórico (chip "Pagamento") e no painel inicial. Na falha, o aviso sai pelo toast e pela notificação do sistema. Só funciona ponta a ponta quando o socket (#61) e a api (#1466) emitirem o evento e servirem a rota.

**Arquivos (implementação):**

- `src/renderer/types/boardPrint.ts`: `BoardPaymentPrintRequest` com `id`, `payment_id` e `board_number?`. O comentário do topo cita o evento como "fora desta medição", porque ele segue o contrato e não foi medido na `delivery-api`.
- `src/renderer/hooks/usePrintingBoard.ts`:
  - `boardLabel(subject, boardNumber)` com `BOARD_PAYMENT_LABEL`. Os rótulos de `print_board` e `print_board_billing` ficam idênticos.
  - `printPayment` faz a busca, chama `enqueueReceipts` com `kind: 'board-payment'`, sem `orderUuid` e sem retry, e avisa com `SERVER_FETCH_REASON` ou `QUEUE_REASON`.
  - O listener `print_board_payment` tem `off` no cleanup, e `printPayment` entra nas deps.
- `CLAUDE.md`: a linha `/board` de "Arquitetura de sockets" lista os três eventos.
- `.claude/rules/printing.md`, no passo 1:
  - as linhas conferidas por `grep -n`: `usePrintingOrder.ts:264`/`:268` e `usePrintingBoard.ts:97`/`:93`/`:101`;
  - o porquê do callback próprio;
  - que os três documentos de mesa vão sem `orderUuid`.
  A tabela de eventos do `/board` também ganha o evento novo.

**Testes** (`src/renderer/hooks/__tests__/usePrintingBoard.test.ts`, de 9 para 15 testes):

- **O socket falso virou um emissor mínimo.** O `on` e o `off` são `vi.fn` com implementação, o `off(event)` remove todos os listeners do evento, o `emit` chama todos os listeners vivos e o `beforeEach` limpa o `Map`. Os testes de `print_board` e `print_board_billing` não mudaram de asserção.
- **`print_board_payment`:**
  - busca a URL exata e enfileira uma vez a resposta inteira, com dois itens;
  - vai sem `orderUuid`;
  - sem `board_number`, rotula sem número, e o toast traz `…mesa:` sem `undefined`, em dois `it`;
  - na falha do `get`: toast e notificação com `mesa 010` e `servidor`, sem `fila de impressão`, e sem enfileirar;
  - na falha do `enqueue`: toast e notificação com `fila de impressão`, sem `servidor`;
  - montar, desmontar, remontar e emitir uma vez enfileira uma vez.
- **Remontagem de `print_board` e `print_board_billing`:** um `it.each`, pelo test-writer.
- **Mutações:**
  - sem cada `off`, cai a remontagem daquele evento (2 `enqueue`);
  - com o mesmo motivo nas duas falhas, ou o motivo inicial trocado, caem os testes de motivo;
  - sem o fallback do rótulo, caem os testes "sem número";
  - com `response.data.slice(0, 1)`, cai o teste de sucesso.
  - O arquivo passa com `--sequence.shuffle` em 4 seeds.

**Review (`code-reviewer-typescript`):** aprovado em duas rodadas, implementação e depois testes, sem bloqueio.
- Aprovou as decisões do implementador: a ordem das asserções na remontagem, a ausência de `servidor` na falha de fila e a resposta com dois itens.
- Aprovou a duplicação das 3 linhas de aviso entre `print` e `printPayment`: a task ditou esse código e a extração ampliaria o escopo. O precedente para extrair depois é o `notify` de `usePrintingOrder.ts:58-62`.
- Corrigiu direto o comentário do topo de `boardPrint.ts` e a frase do passo 1 da `printing.md`.
- Ficaram fora do escopo, por serem anteriores à spec: o `printTest` do `/order` (`usePrintingOrder.ts:274`) não está no `CLAUDE.md` nem na `printing.md`, e os testes de falha do `print_board` não afirmam o corpo da notificação.

**Não verificado:** o evento real ponta a ponta (o socket e a api ainda não emitem, RN-07) e o `npm run dev`.

## Branch

`feat/67-board-payment-receipt-printing`, cortada de `origin/master` (`7d8c782`) em 2026-12-07, a branch da spec, com um commit por task.
