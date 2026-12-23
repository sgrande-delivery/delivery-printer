# Spec — Imprimir a chamada de garçom da mesa

**Status:** em execução
**Criada em:** 2026-12-23
**Escopo:** renderer (com um valor novo em `src/shared/`) — cross-repo
**Issue:** [#150](https://github.com/sgrande-delivery/delivery-printer/issues/150)

## Contexto

O cliente pode chamar o garçom pelo app de mesa. A `delivery-api` grava a chamada ([delivery-api#1610](https://github.com/sgrande-delivery/delivery-api/issues/1610)) e o `delivery-socket-api` emite `board.waiter_called` na sala da loja e na da mesa. As duas pontas estão em release. **Só que ninguém no salão recebe o aviso**: em 2026-12-23 nem o painel nem este app escutam o evento.

O tech lead pediu pelo menos um papel dizendo que o garçom foi solicitado. Este app já está na sala certa: o `/board` é o mesmo namespace em que chegam `print_board`, `print_board_billing` e `print_board_payment`. Falta escutar o evento, buscar o documento, que a [delivery-api#2231](https://github.com/sgrande-delivery/delivery-api/issues/2231) cria, e pôr na fila.

## Objetivo

A cada chamada de garçom nova sai um papel na impressora padrão do PDV, com nome e ícone próprios na Fila, no Histórico, no painel inicial e nos avisos de falha.

## Requisitos funcionais

- **RF-01** — O renderer escuta `board.waiter_called` no `/board` e busca `GET board-sessions/{board_movement_id}/waiter-calls/{id}/content` na `delivery-api`.
- **RF-02** — A resposta inteira vai à fila numa chamada, com `kind: 'board-waiter-call'`, `source: 'event'`, sem `orderUuid` e com o `label` `o chamado de garçom da mesa <board_number>`.
- **RF-03** — A fila conhece o tipo `board-waiter-call`, com rótulo `Garçom` e ícone `room_service` na Fila, no Histórico (linha e chip). O "Último comprovante" do painel inicial mostra só o rótulo, como para os outros tipos.
- **RF-04** — Falha ao buscar ou ao enfileirar avisa pelo toast **e** pela notificação do sistema, com o número da mesa e com motivos diferentes.
- **RF-05** — O listener tem `off` no cleanup, e remontar o componente não duplica o papel.
- **RF-06** — Resposta vazia (`[]`) não imprime e não avisa.

## Regras de negócio

- **RN-01 — O papel não é montado aqui.** O HTML vem pronto da `delivery-api`. Mesa, hora, cliente e número da chamada são decisão de lá; este app não lê `created_at` nem conta chamadas.
- **RN-02 — Todo `socket?.on` dentro de `useEffect` tem o `off` do mesmo evento no retorno.** O `usePrintingBoard` já ficou sem um `off`, e cada remontagem imprimia uma cópia a mais.
- **RN-03 — Neste evento, `id` é o da chamada, e não o da sessão.** Nos `print_board*`, `id` é a sessão. Aqui a sessão é `board_movement_id`. Trocar os dois compila, e a API responde 404 em toda chamada.
- **RN-04 — O gatilho é um evento de domínio, e não um pedido de impressão.** Ele sai uma vez por chamada **criada**; o toque repetido dentro de 2 minutos não emite, e é isso que protege a bobina. Ele também chega à sala da mesa, mas este app só entra na da loja, então recebe uma vez. Não há reimpressão pelo painel: quem precisar do papel de novo usa o Histórico.
- **RN-05 — Chamada perdida com o app desconectado não volta, de propósito.** Não há varredura na reconexão. Um papel de meia hora atrás manda o garçom a uma mesa que já foi atendida. O trabalho que **já entrou** na fila segue as regras dela e pode sair atrasado, e é por isso que o papel traz a hora da chamada.
- **RN-06 — Tipo novo de trabalho entra em três lugares.** `PRINT_JOB_KINDS` (tipo e validador do main), `RECEIPT_KINDS` (o `tsc` cobra) e `HISTORY_FILTERS` (quem cobra é o `historyView.test.ts`).
- **RN-07 — Ícone novo exige regerar o recorte da fonte.** A união `IconName`, a linha `ICONS=` do `fonts/README.md` e o `.woff2` andam juntos, e o `Icon.test.tsx` falha se um ficar para trás. O desenho do glifo se confere no olho, nos dois temas.
- **RN-08 — `board_number` é opcional no tipo, e a chamada não marca nada na API.** Campo prometido e não enviado já virou "mesa undefined" no rótulo (#108). Sem `orderUuid`, e fora de `MARKED_IN_API`: não existe `PATCH /printed` para chamada.

## Contrato com os outros repos

**Evento** — `/board`, emitido hoje pelo `delivery-socket-api`, sem mudança:

```ts
// board.waiter_called
{
  id: string;                // uuid da CHAMADA
  board_movement_id: string; // uuid da sessão de mesa
  board_number: string;      // "010"
  restaurant_uuid: string;
  created_at: string;
  window_seconds: number;
}
```

Este app declara e usa só `id`, `board_movement_id` e `board_number?`.

**Rota** — `delivery-api`, criada pela [#2231](https://github.com/sgrande-delivery/delivery-api/issues/2231):

`GET board-sessions/{board_movement_id}/waiter-calls/{id}/content` → `200` com `[{ content, copies, device_name }]`, o `ReceiptResponse` de sempre. `[]` significa "não imprimir".

## Fora do escopo

- O conteúdo e o layout do papel (RN-01).
- **Opção para desligar a impressão**, aqui ou por loja. O painel ficou fora da frente, por decisão do dev em 2026-12-23. Se ela vier, cabe na API, que passa a responder `[]`, sem atualizar este app (RF-06).
- Som ou alerta na tela a cada chamada.
- Imprimir quando a mesa pede a conta (`board_bill_requested`, `board.bill_requested`).
- Escolher a impressora: a API manda `device_name: null`, que é a padrão do sistema.
- Repetir a busca em erro transitório. Os documentos de mesa não têm isso, e a decisão pendente da spec 67 pede que valha para todos juntos.

## Critérios de aceitação

- [ ] Um `board.waiter_called` busca `board-sessions/<board_movement_id>/waiter-calls/<id>/content` e chama `window.electron.enqueue` uma vez, com `kind: 'board-waiter-call'` e sem `orderUuid`
- [ ] Montar, desmontar, remontar e emitir uma vez enfileira uma vez, e o teste cai sem o `off('board.waiter_called')`
- [ ] Sem `board_number`, o rótulo é `o chamado de garçom da mesa`, sem `undefined`
- [ ] Falha na busca e falha na fila avisam com textos diferentes, os dois com o número da mesa
- [ ] Resposta `[]` não gera trabalho nem aviso
- [ ] O trabalho aparece na Fila, no Histórico e no painel inicial como `Garçom`, com o ícone desenhado, e o chip filtra só esse tipo
- [ ] `print_board`, `print_board_billing` e `print_board_payment` continuam com a mesma URL, o mesmo rótulo e os mesmos avisos
- [ ] O `CLAUDE.md` e a `.claude/rules/printing.md` listam o evento novo no `/board`
- [ ] `npm run typecheck` sem erros, `npm test` passando, `npm run lint` sem erro novo

## Decisões tomadas

| # | Tema | Decisão (2026-12-23) |
|---|------|----------------------|
| 1 | Quando imprime | **Toda chamada nova.** Sem opção por loja, porque o painel está fora da frente |
| 2 | Gatilho | **O `board.waiter_called` que já existe.** Dispensa mudança e deploy no `delivery-socket-api` |
| 3 | Impressora | **A padrão do sistema**, como os outros documentos de mesa |
| 4 | Rótulo e ícone | **`Garçom` e `room_service`**, o mesmo ícone do botão no app de mesa. O `label` é masculino (`o chamado…`) porque os avisos concordam no masculino: "… enviado para", "não pôde ser reimpresso" |
