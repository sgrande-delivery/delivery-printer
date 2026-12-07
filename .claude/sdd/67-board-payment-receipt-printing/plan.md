# Plan — Imprimir o comprovante de pagamento de conta de mesa

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#67](https://github.com/sgrande-delivery/delivery-printer/issues/67)
**Branch de trabalho:** `feat/67-board-payment-receipt-printing`, cortada de `origin/master` (`7d8c782`) em 2026-12-07. Uma por spec, com todas as tasks em sequência, um commit por task e um PR no fim

## Abordagem técnica

A feature é o **terceiro caso do `usePrintingBoard`**, e quase tudo que ela precisa já existe (linhas conferidas em 2026-12-07, na `master` v3.5.1):

- **O hook.** `src/renderer/hooks/usePrintingBoard.ts` já tem o `print(session, layout)` (`:43-62`). Ele busca o conteúdo, enfileira e avisa o operador nas duas falhas, com motivos diferentes: `SERVER_FETCH_REASON`, importado de `renderer/helpers/printFailure.ts:14`, e `QUEUE_REASON`, local em `:18`. O rótulo já vem do `boardLabel` (`:25-29`), que deixa a mesa sem número em vez de escrever "undefined" (#108). O que muda é que a URL do comprovante **não é um sufixo da URL da sessão**: a rota é `board-sessions/{id}/payments/{payment_id}/receipt-content`, com um id a mais. O `print` atual monta a URL interpolando o `layout`, e o caminho mais honesto é um segundo callback (`printPayment`) ao lado dele, não um `layout` que esconde outro formato de URL dentro do mesmo `Record`. O efeito dos listeners está em `:64-77`.
- **A fila.** `enqueueReceipts` (`src/renderer/services/printQueue.ts:16`) já entrega a resposta inteira ao main numa chamada, com um `id` novo por item, e sem `orderUuid` (RN-03), como o board já faz.
- **O aviso.** `buildPrintFailureNotice`, `handleOpenRef` (`:37-41`) e `window.electron.notification` já são o caminho de aviso. O `onJobFailed` do `usePrintingOrder` (`:299-305`) já cobre a falha **depois** do limite de tentativas para **qualquer** tipo, inclusive este, então não há nada a fazer lá.
- **O tipo de trabalho entra em três lugares** (RN-09 da spec):
  - **`PRINT_JOB_KINDS`** (`src/shared/printQueue.ts:8-17`) é a fonte única. O `PrintJobKind` deriva dele (`:19`), e o validador do main lê a mesma lista (`print-queue-store.ts:37`). O teste do worker percorre a lista e exige `'enqueued'` para cada tipo (`print-queue-worker.test.ts:527-531`), então o tipo novo já nasce coberto no main.
  - **`RECEIPT_KINDS`** (`src/renderer/helpers/receiptKind.ts:6-15`) é o mapa de rótulo e ícone que a Fila, o Histórico e o painel inicial leem. Como é `Record<PrintJobKind, …>`, o `tsc` cobra a entrada nova.
  - **`HISTORY_FILTERS`** (`src/renderer/components/history/historyView.ts:14-23`) são os chips do Histórico. Não é `Record`, então quem cobra é o teste `historyView.test.ts:100-104`.
- **O ícone.** `payments` entra na união `IconName` e no `ICONS=` da receita do `fonts/README.md`, e o `.woff2` é regerado. O `Icon.test.tsx` cobra as duas pontas: as listas iguais em `:37-50` e a ligadura no recorte em `:56-67`.

**O que nenhum teste protege, e por isso vira critério:**

- **O desenho do glifo nos dois temas.** A suíte prova que existe ligadura para `payments`, não que o ícone é o certo nem que aparece bem no claro e no escuro.
- **A forma real do payload.** O `board_number` pode não vir (RN-08). O teste cobre o rótulo sem número, mas só o evento de verdade, em dev, mostra o que a API manda.

## Decisões arquiteturais

- **Tipo de trabalho próprio (`board-payment`) em vez de reusar `board-billing`.** O `kind` é a identidade do papel na fila: é por ele que a Fila nomeia o trabalho pendente, que o Histórico filtra pelo chip e que o aviso de falha nomeia o documento. Na deduplicação ele só entra quando há `orderUuid`, pelo par pedido + `kind` (`print-queue-worker.ts:246-271`), o que não é o caso aqui. Reusar o tipo da conta faria o operador procurar o documento errado quando o papel não saísse, e misturaria dois documentos no mesmo chip.
- **Precedente considerado e recusado: o token no `id` do `print_board_billing`.** A conta parcial ([delivery-api#1693](https://github.com/sgrande-delivery/delivery-api/issues/1693)) e a variante da conta (#1864 de lá) viajam como um token de cache no lugar do `id` da sessão. O PDV monta `board-sessions/{id}/billing-content` com o que recebeu, e a API resolve o token. Por isso as duas valeram no dia do deploy da API, **sem release deste app**. O mesmo truque serviria o comprovante de pagamento sem esperar o operador fechar o app pela bandeja, mas o papel chegaria como `board-billing`. Ele apareceria como "Conta da mesa" na Fila, no Histórico e no aviso de falha, que é o que esta spec existe para evitar. A spec da `delivery-api` (#1466) já fixou a rota própria com `payment_id`. O custo aceito é a lentidão da atualização no parque (ver "Dependências de outros repos").
- **Um callback próprio para o comprovante, e não mais um valor no `PrintingLayoutOptions`.** O `Record<PrintingLayoutOptions, PrintJobKind>` de hoje (`usePrintingBoard.ts:11-16`) funciona porque os dois layouts são sufixos do mesmo recurso (`board-sessions/{id}/<layout>`). O comprovante tem outro recurso e outro id; espremê-lo ali obrigaria o `print` a saber de dois formatos de URL, e é o tipo de economia que custa o próximo leitor.
- **O tipo do payload mora ao lado do `BoardPrintRequest`** (`src/renderer/types/boardPrint.ts`), no mesmo arquivo e com a mesma regra: declarar só o que se usa, com `board_number` opcional (RN-08). O rótulo reaproveita o `boardLabel`, que passa a receber o sujeito ("o comprovante da mesa", "o comprovante de pagamento da mesa") e o número. É a única mudança no caminho dos dois documentos que já existem, e o comportamento deles fica idêntico.
- **Sem `orderUuid` e fora de `MARKED_IN_API`.** Não há o que marcar nem o que deduplicar (RN-03/RN-04). A consequência é aceita e desejada: dois eventos iguais imprimem dois comprovantes, porque o segundo é o painel reimprimindo.
- **O `AppShell` continua o dono único do hook** (`AppShell.tsx:29`). Nenhuma tela monta `usePrintingBoard` (RN-06), a feature não cria um segundo consumidor do `/board` e, portanto, não precisa de contagem de referência no `SocketStore`.
- **Agnóstico à origem** (RN-10). O payload não carrega origem, e o hook não ganha nenhum ramo por origem.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | Tipo de trabalho `board-payment` na fila, com rótulo e ícone | [#68](https://github.com/sgrande-delivery/delivery-printer/issues/68) | [68-board-payment-job-kind.md](./tasks/68-board-payment-job-kind.md) | — | executada |
| 02 | Escutar `print_board_payment` e enfileirar o comprovante | [#69](https://github.com/sgrande-delivery/delivery-printer/issues/69) | [69-listen-print-board-payment.md](./tasks/69-listen-print-board-payment.md) | 01 | executada |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

A 01 vem antes porque é ela que põe `board-payment` no `PRINT_JOB_KINDS`, e a 02 usa esse tipo no `enqueue`. Invertida, o commit da 02 não compila. A 01 sozinha deixa um tipo sem produtor por um commit, o que é aceito: ela é inteiramente verificável (o `Record` fechado, o chip, o ícone desenhando como glifo), e compila e passa sozinha, que é o que `master` exige aqui.

## Aprendizados que valem para as próximas tasks

- **Teste de listener de socket usa o emissor mínimo de `usePrintingBoard.test.ts`**, em que o `off(event)` remove de fato. Com `vi.fn()` puro e `mock.calls.find(...)`, o teste de remontagem passa sem o `off` (RN-02). O mesmo emissor torna barato testar a remontagem de qualquer evento.
- **Mutação em task ainda não commitada se restaura por cópia (`cp`), nunca por `git checkout`/`restore`**, porque o git devolveria o arquivo ao commit anterior e apagaria a task.

## Dependências de outros repos

| Repo | O que precisa estar no ar | Issue |
| --- | --- | --- |
| `delivery-socket-api` | rota `POST /board-sessions/:id/payments/:paymentId/print` e o evento `print_board_payment` | [#61](https://github.com/sgrande-delivery/delivery-socket-api/issues/61) |
| `delivery-api` | documento, `GET …/receipt-content`, emissão no pagamento (e nas outras origens da spec, "Decisões tomadas" 1) e rota de reimpressão | [#1466](https://github.com/sgrande-delivery/delivery-api/issues/1466) |
| `delivery-admin` | switch com default desligado e botão de reimprimir | [#1059](https://github.com/sgrande-delivery/delivery-admin/issues/1059) |

Conforme o CLAUDE.md ("Contrato cross-repo não bloqueia implementação"), as tasks daqui rodam contra o contrato da spec, sem esperar a outra ponta.

**O `/execute` vai perguntar se a outra ponta está no ar.** O passo "Dependências" do `.claude/commands/execute.md` manda confirmar com o dev quando a task depende de endpoint ou evento que ainda não existe. Em 2026-12-07 nem o `print_board_payment` nem a rota `…/payments/{payment_id}/receipt-content` existiam em branch remota nenhuma da `delivery-api` ou do `delivery-socket-api`. A resposta esperada é "seguir" (RN-07). Motivo real para parar seria as specs divergirem no contrato, e em 2026-12-07 as três concordam no evento e na rota.

**Ordem de deploy:** socket → api → printer → admin. O printer é o lento da fila, porque a atualização só se aplica quando o operador **fecha o app pela bandeja**; fechar pela janela (X) só esconde e não produz `quit`. Até lá, o evento é emitido e ninguém o escuta: não quebra nada, e o comprovante simplesmente não sai.

## Verificação da entrega

Além de `npm run typecheck`, `npm test` e `npm run lint` — baseline medido em 2026-12-07 na `master` v3.5.1: typecheck sai 0, **96 arquivos e 1329 testes** passando, lint com **0 erros e 1 aviso** em `Login.tsx:22` (`react-hooks/set-state-in-effect`, pré-existente):

- **O ícone, no olho, nos dois temas.** A suíte prova a ligadura, não o desenho. Abrir a tela de Fila e o Histórico com um trabalho `board-payment` e olhar.
- **Um `print_board_payment` de verdade**, em dev, contra a `delivery-api` de dev — nunca contra a API real, porque o `printer_ping` registraria esta máquina como impressora do restaurante em produção. Conferir no Histórico se o rótulo traz o número da mesa: se vier sem, o emissor não está mandando `board_number`, e isso é achado para a `delivery-api`.
- Empacotamento não é tocado por esta frente, então não há inspeção de asar a fazer.
