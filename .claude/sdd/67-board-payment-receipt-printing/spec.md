# Spec — Imprimir o comprovante de pagamento de conta de mesa

**Status:** rascunho
**Criada em:** 2026-11-09
**Emendada em:** 2026-12-07 — revisada contra a `master` v3.5.1. O tipo novo entra no `PRINT_JOB_KINDS`, que é a fonte única desde a 3.4.1, e o Histórico ganha um chip para ele. A guarda do glifo passa a ser o `Icon.test.tsx`, e o `board_number` vira opcional (lição do #108). As origens do pagamento e as decisões do dev ficam registradas, e o retry da busca fica como decisão pendente.
**Escopo:** renderer (com um valor novo em `src/shared/`) — cross-repo
**Issue:** [#67](https://github.com/sgrande-delivery/delivery-printer/issues/67)

## Contexto

Quando o operador recebe o pagamento de uma mesa no painel, a tela de pagamento tem um switch "Imprimir comprovante". O que a plataforma manda imprimir hoje nesse switch é a **conta inteira** — o mesmo documento do botão "imprimir conta" —, e nem isso chega ao PDV, porque o payload que a `delivery-api` manda ao socket é o `toArray()` do pagamento, sem `restaurant_uuid`, e o evento acaba numa sala vazia (`core/Board/Application/UseCases/CreateBoardMovementPayment.php:378-384`, conferido em 2026-12-07 na `master` da `delivery-api`). O operador liga o switch, cobra, e não sai papel.

A `delivery-api` está criando um documento próprio para isso ([delivery-api#1466](https://github.com/sgrande-delivery/delivery-api/issues/1466)) e o `delivery-socket-api` um evento próprio ([#61](https://github.com/sgrande-delivery/delivery-socket-api/issues/61)). Deste lado falta escutar esse evento e colocar o comprovante na fila.

**É sempre o mesmo comprovante; o que muda é a origem do pagamento** (decisão do dev, 2026-12-07). O `print_board_payment` chega a este app em quatro casos:

- pagamento lançado **pelo painel**, com o switch "Imprimir comprovante" ligado — o switch nasce **desligado**;
- pagamento lançado **pelo app do garçom** (`sg-waiter-app`), que sempre imprime. Hoje esse app não recebe pagamento, e quando receber vai usar a mesma rota do painel;
- **cobrança online confirmada** que foi aberta pelo app do garçom;
- **reimpressão** pedida pelo painel.

O pagamento online que o **cliente** faz pelo app da mesa **não** emite o evento sozinho. Para ele, a recuperação é o botão de reimprimir do painel. **Este app é agnóstico à origem**: o payload não diz de onde o pagamento veio, e não há nada aqui que precise saber (RN-10). Quem decide se imprime é a plataforma, antes de emitir.

O app já faz exatamente isso para dois outros documentos do mesmo namespace: `print_board` e `print_board_billing`, no efeito de `src/renderer/hooks/usePrintingBoard.ts:64-77`. A frente é o terceiro caso do mesmo hook — **e um tipo de trabalho novo na fila durável**, porque a Fila, o Histórico e o aviso de falha nomeiam o papel pelo `kind` (`src/renderer/helpers/receiptKind.ts:6-15`), e "Conta da mesa" para um comprovante de pagamento manda o operador conferir o documento errado.

**O que mudou na base desde a primeira escrita (2026-11-10) e esta spec já absorve:**

- **Lista única de tipos.** O `PrintJobKind` deixou de ser uma união escrita à mão. Ele agora deriva do `PRINT_JOB_KINDS` (`src/shared/printQueue.ts:8-19`), que é também a lista que o validador do main lê (`src/main/queue/print-queue-store.ts:37`). Na 3.4.0 o validador tinha uma cópia própria, sem `test-receipt`, e todo comprovante de teste morreu em `invalid print job`. Foi corrigido no #118.
- **Um chip por tipo no Histórico.** O filtro do Histórico casa o `kind` exato, então cada tipo tem um chip no `HISTORY_FILTERS` (`src/renderer/components/history/historyView.ts:14-23`). Um teste exige isso para todo tipo do `PRINT_JOB_KINDS`.
- **A suíte já pega glifo ausente.** O `Icon.test.tsx` exige que a união `IconName` e a lista `ICONS=` do `fonts/README.md` sejam iguais, e que o recorte tenha uma ligadura para cada nome (#83).
- **Mesa sem número no rótulo.** O #108 mostrou que o `board_number` declarado como obrigatório e não enviado pelo servidor vira "mesa undefined" no rótulo. Hoje o tipo `BoardPrintRequest` (`src/renderer/types/boardPrint.ts`) e o `boardLabel` (`usePrintingBoard.ts:25-29`) cuidam disso.

## Objetivo

O comprovante de pagamento de mesa sai na impressora do PDV sempre que a plataforma emite o evento, qualquer que seja a origem do pagamento. Ele aparece na Fila, no Histórico (linha e chip de filtro), no painel inicial e nos avisos de falha com nome e ícone próprios.

## Requisitos funcionais

- **RF-01** — O renderer escuta `print_board_payment` no namespace `/board` e, ao recebê-lo, busca `GET board-sessions/{id}/payments/{payment_id}/receipt-content` na `delivery-api`.
- **RF-02** — A resposta inteira é entregue à fila do main numa chamada, com `kind: 'board-payment'`, `source: 'event'`, sem `orderUuid`, e com o `label` `o comprovante de pagamento da mesa <board_number>`. Sem `board_number`, o label é só `o comprovante de pagamento da mesa`, e nunca `... mesa undefined` (RN-08).
- **RF-03** — A fila passa a conhecer o tipo `board-payment`, com rótulo e ícone próprios na Fila, no Histórico (linha e chip de filtro) e na linha "Último comprovante" do painel inicial.
- **RF-04** — Falha ao buscar o conteúdo, ou ao enfileirar, avisa o operador pelo toast **e** pela notificação do sistema, como os demais documentos de mesa, com motivos diferentes para cada falha.
- **RF-05** — O listener tem `off` no cleanup do efeito, e remontar o componente não duplica a impressão.

## Regras de negócio

- **RN-01 — Comprovante não é renderizado aqui.** O HTML vem pronto da `delivery-api`; este app grava em arquivo temporário e manda para a impressora. Não montar layout, não ler `coverage`, não formatar valor. Se o papel sair errado, o defeito está no `content` que veio — e a verificação é olhar a resposta, não mexer em componente.
- **RN-02 — Todo `socket?.on` dentro de `useEffect` tem o `off` do mesmo evento no retorno.** É a armadilha já paga desta base: o `usePrintingBoard` ficou sem `off('print_board')` por um tempo e cada remontagem empilhava um listener, imprimindo o mesmo comprovante duas, três, quatro vezes. Isso se verifica por teste: montar, desmontar, remontar, emitir uma vez e contar as chamadas. O teste precisa de um socket falso que **remova** o listener no `off`, porque o mock de hoje (`vi.fn()` puro) não remove e o teste passaria sem a proteção.
- **RN-03 — Comprovante de pagamento não marca nada na `delivery-api`.** Diferente do pedido, não há `PATCH /printed` e não há varredura de reconexão que o traga de volta. Deste lado, a fila em disco é a **única** recuperação, e da plataforma é o botão de reimprimir do painel. O trabalho vai sem `orderUuid`. O worker só deduplica quando há `orderUuid`, pelo par pedido + `kind` (`src/main/queue/print-queue-worker.ts:246-271`), então dois eventos iguais imprimem dois comprovantes. É o certo, porque o segundo evento é alguém apertando "reimprimir" no painel. O `test-receipt` segue a mesma regra (spec 109, RN-12).
- **RN-04 — Tipo novo na fila não entra em `MARKED_IN_API`.** A lista de `usePrintingOrder.ts:27` é de **permissão**, não de exclusão, exatamente para que um tipo novo não passe a marcar pedido como impresso por omissão. `board-payment` fica fora dela.
- **RN-05 — Ícone novo exige regerar o recorte da fonte, e a suíte cobra.** A união `IconName` (`src/renderer/base/Icon.tsx:6-43`) e a lista `ICONS=` da receita (`src/renderer/fonts/README.md:24`) são a **mesma** lista. O `Icon.test.tsx` falha se as duas divergirem (`:37-50`) e se o `.woff2` não tiver ligadura para algum nome da união (`:56-67`). Por isso nome novo na união sem regerar o recorte deixa a suíte **vermelha**, e não passa mais em silêncio. O que a suíte não vê é o desenho do glifo: se é o ícone certo e se aparece nos dois temas. Isso continua sendo conferido no olho.
- **RN-06 — O `SocketStore` do `/board` é singleton de módulo e só um componente o usa.** O `AppShell` (`src/renderer/components/layout/AppShell.tsx:29`) é o dono único do `usePrintingBoard`; nenhuma tela o monta. Se alguma vier a montar, o `disconnect()` do cleanup de uma derruba o socket da outra — aí é contagem de referência no store, e está escrito no plan.
- **RN-07 — O contrato da outra ponta não bloqueia esta implementação.** As specs da `delivery-api` e do `delivery-socket-api` são o contrato, e esta spec implementa contra ele sem esperar o deploy de lá. Em 2026-12-07 nenhuma das duas pontas tinha o evento ou a rota em branch remota nenhuma. O `/execute` vai perguntar se a outra ponta está no ar (`.claude/commands/execute.md`, "Dependências"), e a resposta, pelo `CLAUDE.md` ("Contrato cross-repo não bloqueia implementação"), é seguir. O relatório do `/ship-release` leva a ordem de deploy e avisa que a atualização só chega ao PDV quando o operador fecha o app pela bandeja, o que pode levar dias.
- **RN-08 — `board_number` não é garantido, mesmo prometido.** O contrato traz o número da mesa, mas a resposta não é validada contra o tipo declarado aqui. O #108 foi exatamente isso: um campo declarado obrigatório, que o servidor não mandava, virou "mesa undefined" no rótulo do Histórico, da Fila e do aviso. O tipo daqui declara só o que se usa, com `board_number` opcional, e o rótulo cai para "o comprovante de pagamento da mesa" sem número.
- **RN-09 — Tipo novo de trabalho entra em três lugares, e dois deles não são cobrados pelo compilador.** São eles: o `PRINT_JOB_KINDS` (tipo e validador do main), o `RECEIPT_KINDS` (`Record` fechado, que o `tsc` cobra) e o `HISTORY_FILTERS`, que não é `Record`. Quem cobra o `HISTORY_FILTERS` é o teste `historyView.test.ts:100-104`, porque um tipo sem chip só aparece em "Todos" e some em qualquer filtro. Foi o que aconteceu com o `test-receipt` na 3.4.0.
- **RN-10 — O app é agnóstico à origem do pagamento.** Painel, app do garçom, cobrança online vinda do garçom e reimpressão chegam no mesmo evento, com o mesmo payload, e viram o mesmo trabalho. Não ler, não inferir e não ramificar por origem. "Esta origem não imprime" (o pagamento do cliente pelo app da mesa) é decisão da plataforma antes de emitir, e o comprovante que não sai por isso **não** é defeito deste app.

## Contrato com os outros repos

**Evento que este app passa a escutar** — namespace `/board`, emitido pelo `delivery-socket-api` (spec [#61](https://github.com/sgrande-delivery/delivery-socket-api/issues/61) de lá) a pedido da `delivery-api` (spec [#1466](https://github.com/sgrande-delivery/delivery-api/issues/1466), task 1469):

```ts
// print_board_payment — o que o emissor manda
{
  id: string;              // uuid da sessão de mesa
  payment_id: string;      // uuid do pagamento
  board_number: string;    // "010" — entra no label do aviso
  restaurant_id: number;
  restaurant_uuid: string; // endereça a sala restaurant:<uuid>
}
```

**O que este app declara e usa** (RN-08): `id`, `payment_id` e `board_number?`. Os outros dois campos endereçam a sala e não são lidos aqui.

**Rota que este app passa a consumir** — `delivery-api`:

`GET board-sessions/{id}/payments/{payment_id}/receipt-content` → `200` com `[{ content, copies, device_name }]`, o mesmo `ReceiptResponse` de `src/renderer/services/printQueue.ts:5-9`.

## Fora do escopo

- **Renderizar ou conferir o conteúdo do comprovante** (RN-01). O que sai no papel é decisão e código da `delivery-api`, inclusive o tamanho da fonte (a resolução por tipo de documento da #119 é da API).
- **Decidir se imprime conforme a origem do pagamento** (RN-10).
- **Pré-visualizar o comprovante** na tela de Configurações de impressão. As pré-visualizações de lá são dos documentos de pedido; acrescentar esta é task própria.
- **Marcar o pagamento como impresso na API** (RN-03). Não existe rota para isso e a spec da `delivery-api` não cria uma.
- **Varredura de reconexão** para comprovantes perdidos enquanto o PDV estava offline. Não há rota de listagem de pendentes para mesa, e a spec da `delivery-api` não cria uma — a recuperação é o botão de reimprimir do painel.
- **Roteamento por impressora.** A `delivery-api` devolve `device_name: null`, isto é, a impressora padrão do sistema (`src/main/defaultPrinter.ts`), como já faz para a conta de mesa.
- **Mexer em `print_board` e `print_board_billing`.** Continuam como estão. A conta parcial e a variante da conta chegam por eles, com um token no lugar do `id`, sem mudança deste lado (ver o plan, "Decisões arquiteturais").

## Critérios de aceitação

- [ ] Emitir `print_board_payment` no socket `/board` faz o app buscar `board-sessions/{id}/payments/{payment_id}/receipt-content` e chamar `window.electron.enqueue` uma vez, com a resposta inteira, `kind: 'board-payment'` e sem `orderUuid`
- [ ] Evento sem `board_number` enfileira e avisa com o rótulo `o comprovante de pagamento da mesa`, sem `undefined` (RN-08)
- [ ] Montar, desmontar e remontar o componente dono do hook, e então emitir o evento **uma** vez, enfileira **uma** vez, e o teste cai quando o `off('print_board_payment')` é removido (RN-02)
- [ ] Falha na busca do conteúdo mostra o toast e dispara a notificação do sistema, com o número da mesa no texto
- [ ] Falha ao enfileirar mostra uma mensagem **diferente** da falha de busca — o operador precisa saber se o problema foi o servidor ou o app
- [ ] Um trabalho `board-payment` aparece na Fila, no Histórico e no painel inicial com o rótulo `Pagamento` e o ícone `payments`, e o chip "Pagamento" do Histórico filtra só esse tipo (RN-09)
- [ ] O `Icon.test.tsx` passa com `payments` na união e no `ICONS=`, e o glifo **desenha como ícone** nos dois temas, conferido no olho (RN-05)
- [ ] `board-payment` não dispara `PATCH /orders/:uuid/printed` em nenhum caminho (RN-04)
- [ ] A linha `/board` do `CLAUDE.md` ("Arquitetura de sockets") e a `.claude/rules/printing.md` listam `print_board_payment`
- [ ] `npm run typecheck` sem erros, `npm test` passando, `npm run lint` sem erro novo (baseline em 2026-12-07: 0 erros, 1 aviso em `Login.tsx:22`)

## Decisões tomadas

| # | Tema | Decisão (2026-12-07) |
|---|------|----------------------|
| 1 | Origem do pagamento | **Mesmo comprovante, qualquer origem; o app é agnóstico** (RN-10). O evento chega no pagamento pelo painel com o switch ligado (que nasce desligado), no pagamento pelo app do garçom (futuro, sempre imprime), na cobrança online confirmada que veio do app do garçom e na reimpressão pelo painel. O pagamento online do cliente pelo app da mesa não emite, e a recuperação é o botão de reimprimir do painel |
| 2 | Contrato | **Mantido como nas specs irmãs** (evento e rota acima). Deste lado, declarar só `id`, `payment_id` e `board_number?` (RN-08) |
| 3 | Ícone do tipo `board-payment` | **`payments`**, acrescentado à união `IconName` **e** ao `ICONS=` do recorte, regerando o `.woff2` pela receita do `fonts/README.md` (o hash muda, e isso é esperado). Se a regeração não for possível na hora da execução, usar `receipt_long` e abrir issue. Nunca deixar um nome fora do recorte, até porque o `Icon.test.tsx` não deixa |
| 4 | Rótulo na Fila e no Histórico | **`Pagamento`**. O rótulo é o que aparece na coluna **Tipo** do Histórico, no chip de filtro e no subtítulo da Fila (`Pagamento · 15:42`). A coluna Tipo tem piso de 118 px, dimensionado para "Conta da mesa" (`HistoryRow.module.css:8`, #108). "Comprovante de pagamento" seria o valor mais longo da coluna, mais que "Comprovante de teste", e quebraria a linha. Já "Pagamento" cabe e não se confunde com "Conta da mesa", que é justamente o que o tipo próprio separa. O número da mesa vai no `label` do trabalho, na coluna Pedido |

## Decisões pendentes

| # | Tema | Recomendação default |
|---|------|----------------------|
| 1 | Repetir a busca do comprovante em erro transitório (o `fetchWithRetry` da spec 126) | **Sem retry, como os outros documentos de mesa; recuperação pelo botão de reimprimir do painel.** A spec 126 deixou mesa de fora de propósito, e o motivo que a fez existir, a API avisar antes de gravar e o PDV tomar 404, não existe aqui, porque a `delivery-api` emite depois do commit (`CreateBoardMovementPayment.php:60-69`, no caminho do painel; a spec da API tem de manter isso para a origem online). Sem retry, o aviso sai na hora, com o número da mesa, e quem está no caixa reimprime pelo painel. Com retry, o aviso só sairia depois de ~52 s, e como não há deduplicação (RN-03), o operador que reimprime durante a espera recebe dois comprovantes. O argumento contrário é real: no pagamento pelo app do garçom ninguém está no painel no momento, e um 502 de deploy perde o papel com só um aviso. Se esse caso pesar, o retry tem de valer para os três documentos de mesa juntos, numa spec própria como a 126, e não para um só |
