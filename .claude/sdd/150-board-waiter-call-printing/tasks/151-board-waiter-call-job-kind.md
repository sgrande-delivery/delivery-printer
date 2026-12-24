# 151 — Tipo de trabalho board-waiter-call na fila, com rótulo, chip e ícone

**Issue:** [#151](https://github.com/sgrande-delivery/delivery-printer/issues/151)
**Feature:** [Imprimir a chamada de garçom da mesa](../spec.md) — issue #150
**Tipo:** feature
**Processo:** renderer (com um valor em `src/shared/`)
**Depende de:** (nenhuma)
**Bloqueia:** 152
**Status:** shipped

## Objetivo

Dar à chamada de garçom um tipo próprio na fila durável, com rótulo, chip e ícone. Sem ele, um chamado preso na fila apareceria como "Mesa" ou "Conta da mesa" e mandaria o operador conferir o papel errado.

## Contexto

- Cobre **RF-03**, **RN-06** e **RN-07** da spec. O molde é a [task 68](../../67-board-payment-receipt-printing/tasks/68-board-payment-job-kind.md), com os mesmos três lugares.
- `PRINT_JOB_KINDS` (`src/shared/printQueue.ts:8-21`) é a fonte única: o tipo deriva dela e o validador do main a lê.
- `RECEIPT_KINDS` (`src/renderer/helpers/receiptKind.ts:6-17`) é `Record` fechado, cobrado pelo `tsc`. `HISTORY_FILTERS` (`src/renderer/components/history/historyView.ts:15-26`) não é, e quem o cobra é o `historyView.test.ts:104-108`.
- A união `IconName` tem 39 nomes, e nenhum serve para garçom. `room_service` é o ícone do botão no app de mesa. As letras dele já estão no `cmap` do recorte.

## Mudanças

### 1. O tipo na fila

`src/shared/printQueue.ts` (alterado), depois de `'board-payment'`:

```diff
   'board-payment',
+  // A chamada de garçom feita no app de mesa, renderizada pela delivery-api (spec 150).
+  'board-waiter-call',
```

### 2. Rótulo e ícone

`src/renderer/helpers/receiptKind.ts` (alterado):

```diff
   'board-payment': { label: 'Pagamento', icon: 'payments' },
+  'board-waiter-call': { label: 'Garçom', icon: 'room_service' },
```

### 3. O chip do Histórico

`src/renderer/components/history/historyView.ts` (alterado): `{ id: 'board-waiter-call', label: RECEIPT_KINDS['board-waiter-call'].label }` depois do chip de `board-payment`. O comentário de cima da lista, que enumera o que o desenho não tem, passa a citar a chamada.

### 4. O ícone e o recorte da fonte

- `src/renderer/base/Icon.tsx` (alterado): `| 'room_service'` entre `'restart_alt'` e `'schedule'`.
- `src/renderer/fonts/README.md` (alterado): `room_service` no `ICONS=` (`:24`), na mesma posição.
- `src/renderer/fonts/material-symbols-outlined-subset.woff2` (regerado) pela receita do README, rodada **fora do repo**. O `file` tem de dizer _Web Open Font Format (Version 2)_, e o tamanho fica na ordem de 25 kB.
- O resto do README que descreve o arquivo: a contagem (39 vira 40), o tamanho e a seção medida, com a data e o `sha256` novos. Número que não for remedido **sai** do README, em vez de ficar velho ao lado do hash novo.

O `sha256` muda, e isso é esperado. Sem rede para regerar, usar `table_restaurant` no `RECEIPT_KINDS`, **não** pôr `room_service` na união e abrir issue para a troca.

## Testes

### `src/renderer/components/print-queue/__tests__/queueView.test.ts` (atualizado)

- O `toEqual` do `RECEIPT_KINDS` inteiro (`:150`) ganha a entrada nova.

### `src/renderer/components/print-queue/__tests__/PrintQueue.test.tsx` (atualizado)

- Um trabalho `board-waiter-call` aparece como `Garçom · 15:42`, com o ícone `room_service` (molde: `:172`).

### `src/renderer/components/history/__tests__/historyView.test.ts` (atualizado)

- A lista exata de chips (`:88-101`) ganha `'Garçom'` depois de `'Pagamento'`.
- O fixture de `filterJobs` (`:75-84`) ganha um `board-waiter-call` numa mesa que não seja a 7 nem a 9, para não colidir com as buscas vizinhas. O chip mostra só ele, e "Todos" passa de 8 para 9.

### Sem mudança, e são eles que provam o resto

- `Icon.test.tsx`: as listas iguais e a ligadura no `.woff2`.
- `print-queue-worker.test.ts`: percorre `PRINT_JOB_KINDS` e prova que o validador do main aceita o tipo.

### Integração / sanity

- `npm run typecheck`, `npm test` e `npm run lint` contra o baseline.

## Critérios de aceitação

- [ ] Um trabalho `board-waiter-call` aparece na Fila, no Histórico e no painel inicial como `Garçom`, e o chip filtra só esse tipo
- [ ] O `Icon.test.tsx` passa com o recorte novo e falha, por mutação, com o recorte antigo (`ICON_FONT_PATH`)
- [ ] O glifo desenha a campainha, e não a palavra `room_service`, conferido no olho nos temas claro e escuro
- [ ] O README descreve o arquivo novo, sem número velho
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- Escutar o evento — 152.
- Mudar rótulo ou ícone dos tipos que já existem.

## Riscos monitorados

| Risco | Mitigação |
|---|---|
| O Google muda o desenho dos outros 39 glifos ao regerar | Abrir Fila, Histórico e sidebar e comparar com a versão anterior antes do commit |
| `curl` sem User-Agent de navegador grava TTF com nome `.woff2` | Conferir com `file`, como manda a receita |

## Implementação

**Caminho até a funcionalidade:** um trabalho `board-waiter-call` aparece na **Fila** (`Garçom · HH:MM`, ícone `room_service`), no **Histórico** (coluna Tipo e chip "Garçom", depois de "Pagamento") e no "Último comprovante" do **Painel**, onde sai só o rótulo. O produtor vem na 152.

**Arquivos (implementação):**

- `src/shared/printQueue.ts`: `'board-waiter-call'` no `PRINT_JOB_KINDS`.
- `src/renderer/helpers/receiptKind.ts` e `src/renderer/components/history/historyView.ts`: rótulo, ícone e chip.
- `src/renderer/base/Icon.tsx`: `'room_service'` na união (40 nomes).
- `src/renderer/fonts/material-symbols-outlined-subset.woff2`: regerado pela receita. De 25 188 para 25 764 bytes, `sha256` `1952716b…d3c8`. Os 39 ícones anteriores têm contorno, largura e forma preenchida idênticos aos do recorte antigo.
- `src/renderer/fonts/README.md`: lista, contagem, tamanho e a seção medida, refeita com fontTools. Corrigidas de passagem duas frases da seção: a que dizia que a `rclt` não tem lookup (tem, com `FILL` 1) e a que atribuía o crescimento das contagens a apelidos (a maior parte é a forma preenchida).

**Testes:** `queueView.test.ts`, `PrintQueue.test.tsx` e `historyView.test.ts`. Este último ganhou um caso por tipo que liga o id do chip ao rótulo: antes, trocar os ids de dois chips passava em todos os testes.

**Mutações:** sem o chip, caem a lista exata e "leaves no job kind without a chip"; com os ids de "Pagamento" e "Garçom" trocados, caem os dois casos novos; com o recorte antigo (`ICON_FONT_PATH`), o `Icon.test.tsx` acusa `room_service`.

**Review (`code-reviewer-typescript`):** código, fonte e testes aprovados. O bloqueio foi só o parágrafo do README, corrigido com o texto que ele mediu.

**Verificação:** typecheck sem erros, lint com o aviso de sempre (`Login.tsx`), 1500 testes passando (eram 1490).

**Conferência visual:** no Chromium, com as `font-variation-settings` do `Icon.module.css`, em fundo claro e escuro; e no Electron, no tema escuro, durante o teste de ponta a ponta da 152.

## Branch

`feat/150-board-waiter-call-printing`, cortada de `origin/master` (`6d1cf93`) em 2026-12-23, com o commit da spec (PR #153, ainda aberto) por baixo.
