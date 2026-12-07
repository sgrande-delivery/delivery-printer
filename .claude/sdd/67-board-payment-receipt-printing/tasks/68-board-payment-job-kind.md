# 68 — Tipo de trabalho board-payment na fila, com rótulo e ícone

**Issue:** [#68](https://github.com/sgrande-delivery/delivery-printer/issues/68)
**Feature:** [Imprimir o comprovante de pagamento de conta de mesa](../spec.md) — issue #67
**Tipo:** feature
**Processo:** renderer (com um valor em `src/shared/`)
**Depende de:** (nenhuma)
**Status:** pendente

## Objetivo

Dar ao comprovante de pagamento de mesa um tipo próprio na fila durável, com rótulo, ícone e chip de filtro, para que a Fila, o Histórico, o painel inicial e os avisos de falha saibam nomear o papel que não saiu. Sem isso, um comprovante preso na fila apareceria como "Conta da mesa" e mandaria o operador conferir o documento errado.

## Contexto

- Cobre **RF-03**, **RN-05** e **RN-09** da spec, e as decisões tomadas 3 e 4.
- **O tipo entra no `PRINT_JOB_KINDS`** (`src/shared/printQueue.ts:8-17`), a fonte única. O `PrintJobKind` deriva dele (`:19`), e o validador do main (`src/main/queue/print-queue-store.ts:37`) lê a mesma lista. Não há segunda cópia para atualizar no main: foi a cópia à mão do validador que matou o `test-receipt` na 3.4.0 (#118).
- **Mais dois lugares no renderer** (RN-09):
  - O `RECEIPT_KINDS` (`src/renderer/helpers/receiptKind.ts:6-15`) é `Record<PrintJobKind, { label, icon }>` fechado, então o `tsc` cobra a entrada.
  - O `HISTORY_FILTERS` (`src/renderer/components/history/historyView.ts:14-23`) **não** é `Record`. Quem cobra é o teste `historyView.test.ts:100-104` ("leaves no job kind without a chip"), porque o filtro casa o `kind` exato e um tipo sem chip só aparece em "Todos".
  - O painel inicial (`useDashboardHealth.ts:103`) e a Fila (`queueView.ts:85-91`) leem o `RECEIPT_KINDS` e não precisam de mudança.
- **O ícone** (RN-05). A união `IconName` (`src/renderer/base/Icon.tsx:6-43`, 37 nomes) e a linha `ICONS=` da receita (`src/renderer/fonts/README.md:24`) são a **mesma** lista, e o `Icon.test.tsx` já cobra as duas pontas:
  - `:37-50` exige que as listas sejam iguais;
  - `:56-67` decodifica o `.woff2` e exige uma ligadura para cada nome da união, com o helper `src/renderer/__tests__/iconFont.ts`.

  Por isso `payments` na união sem regerar o recorte deixa a suíte **vermelha**. O que a suíte não vê é o desenho: se o glifo é o certo e se aparece nos dois temas.
- **Decisões tomadas na spec:** ícone `payments` e rótulo `Pagamento`. O rótulo é o valor da coluna Tipo do Histórico, com piso de 118 px (`HistoryRow.module.css:8`), do chip e do subtítulo da Fila. O número da mesa vai no `label` do trabalho.
- **Regerar o `.woff2` muda o `sha256` registrado no README.** Isso é **esperado**: o hash existe para distinguir "regerado de propósito" de "trocado sem querer". A receita não fixa a versão upstream, então os glifos existentes também podem vir com bytes novos. O `Icon.test.tsx` não fixa contagem nem tamanho, de propósito.

## Mudanças

### 1. O tipo na fila

`src/shared/printQueue.ts` (alterado), no `PRINT_JOB_KINDS`, logo depois de `'board-billing'` e com um comentário na forma dos vizinhos:

```diff
   'board',
   'board-billing',
+  // O comprovante de pagamento de conta de mesa, renderizado pela delivery-api (spec 67).
+  'board-payment',
   // A página de teste e a de medição desta máquina, montadas no main (spec 95).
   'test',
```

### 2. Rótulo e ícone

`src/renderer/helpers/receiptKind.ts` (alterado):

```diff
   'board-billing': { label: 'Conta da mesa', icon: 'receipt' },
+  'board-payment': { label: 'Pagamento', icon: 'payments' },
   test: { label: 'Teste', icon: 'receipt_long' },
```

### 3. O chip do Histórico

`src/renderer/components/history/historyView.ts` (alterado). O chip vai depois de "Conta da mesa", com os documentos de mesa juntos e antes dos de teste:

```diff
   { id: 'board-billing', label: RECEIPT_KINDS['board-billing'].label },
+  { id: 'board-payment', label: RECEIPT_KINDS['board-payment'].label },
   { id: 'test', label: RECEIPT_KINDS.test.label },
```

E ajustar o comentário de `:10-13`, que fala em "mais os dois de teste, que o mock não tem". O chip de pagamento também não está no desenho (`printer-v2.dc.html:659`). A linha de chips já é `flex-wrap`, então o nono chip quebra em vez de vazar.

### 4. O ícone na união

`src/renderer/base/Icon.tsx` (alterado): `| 'payments'` na união `IconName`, em ordem alfabética, entre `'new_releases'` (`:22`) e `'person'` (`:23`).

### 5. O recorte da fonte

`src/renderer/fonts/material-symbols-outlined-subset.woff2` (regerado) e `src/renderer/fonts/README.md` (alterado):

1. Acrescentar `payments` ao `ICONS=` (`:24`), na mesma posição alfabética da união (entre `new_releases` e `person`), e rodar a receita fora do repo: os dois `curl` com o User-Agent e depois o `file`, que tem de dizer _Web Open Font Format (Version 2)_. O tamanho tem de ficar na ordem de 20 a 25 kB.
2. Atualizar no README tudo o que descreve o arquivo, não só o hash:
   - o cabeçalho (`:3`, "recortada aos 37 símbolos") e a tabela (`:12`), com **38 ícones**, o tamanho novo em bytes e os derivados da `:14` (o percentual e o "×" sobre o bundle);
   - a seção "O que foi medido nesta fonte" (`:32-39`), com a data nova, o `sha256`, glifos, `totalSfntSize`, codepoints e PUA, ligaduras e a frase "os 37 nomes da união". O helper `iconFont.ts` dá a contagem de ligaduras, e o resto se mede como na #83. Se algum número não for remedido, ele **sai** do README: número velho ao lado de hash novo é pior que número nenhum;
   - o parágrafo dos apelidos (`:39`): se `payments` trouxer mais de um glifo, codepoint ou ligadura, registrar quais, como foi feito com o `new_releases`. As letras de `payments` já estão no `cmap` (`_abcdefghiklmnoprstuvwy`), então a contagem de 23 letras não deve mudar. Se mudar, isso é sinal de recorte errado.

**Se a regeração não for possível na hora da execução** (sem rede, API do Google fora), usar `receipt_long` como ícone, **não** acrescentar `payments` à união nem ao `ICONS=`, e abrir issue para a troca. Nome fora do recorte aparece como texto na tela do operador, e o `Icon.test.tsx` o recusa de qualquer jeito.

## Testes

### `src/renderer/components/print-queue/__tests__/queueView.test.ts` (atualizado)

- O `toEqual` sobre o `RECEIPT_KINDS` inteiro (`:150-157`) ganha `'board-payment': { label: 'Pagamento', icon: 'payments' }`. É lista exata e cai sem a entrada.

### `src/renderer/components/print-queue/__tests__/PrintQueue.test.tsx` (atualizado)

- Um trabalho `board-payment` aparece na Fila com o subtítulo `Pagamento · 15:42` e o ícone `payments`, no molde de "shows the test page as Teste" (`:164-170`).

### `src/renderer/components/history/__tests__/historyView.test.ts` (atualizado)

- "has a chip per kind…" (`:86-97`) ganha `'Pagamento'` depois de `'Conta da mesa'`. É lista exata.
- "leaves no job kind without a chip" (`:100-104`) **não muda**: é ele que prova o chip. Conferir por mutação que ele cai sem a linha do `HISTORY_FILTERS`.
- O fixture de `filterJobs` (`:75-82`) ganha um trabalho `board-payment`, e "each kind shows only its own" (`:106-112`) ganha a asserção de que o chip mostra só ele.

### `src/renderer/base/__tests__/Icon.test.tsx` (sem mudança)

- `:37-50` e `:56-67` têm de passar com o `.woff2` novo. São eles que provam o glifo, então **não** escrever um teste "renderiza `payments`", que só provaria a união.
- Mutação: com `payments` na união e o recorte antigo (`ICON_FONT_PATH` apontando para o `.woff2` de antes, ou sem regerar), `:56-67` falha listando `payments`.

### `src/main/queue/__tests__/print-queue-worker.test.ts` (sem mudança)

- `:527-531` percorre o `PRINT_JOB_KINDS` e exige `'enqueued'` em cada tipo. O tipo novo entra coberto, e é isso que prova que o validador do main o aceita.

### Integração / sanity

- `npm run typecheck` sem erros. O `RECEIPT_KINDS` falha sozinho se a entrada faltar.
- `npm test` passando.
- `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:22`).

## Critérios de aceitação

- [ ] `PRINT_JOB_KINDS` inclui `board-payment`, e `RECEIPT_KINDS` e `HISTORY_FILTERS` têm as entradas correspondentes
- [ ] Um trabalho `board-payment` aparece na Fila, no Histórico e no painel inicial com o rótulo `Pagamento` e o ícone `payments`, e o chip "Pagamento" filtra só esse tipo
- [ ] O `Icon.test.tsx` passa com o recorte novo, e falha (por mutação) com `payments` na união e o recorte antigo
- [ ] O glifo **desenha como ícone** na tela, e não como a palavra `payments`, conferido no olho nos dois temas (RN-05)
- [ ] O `ICONS=` do `fonts/README.md` e a união `IconName` têm exatamente a mesma lista, com 38 nomes
- [ ] O README descreve o arquivo novo: contagem, tamanho, `sha256` e a seção medida, sem número velho
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- Escutar o evento e enfileirar — task 69. Esta task deixa um tipo sem produtor por um commit, e está certo: ela compila e passa sozinha, que é o que `master` exige aqui.
- Mexer nos rótulos ou ícones dos tipos que já existem.
- Mexer na largura da coluna Tipo do Histórico.
- Pré-visualização do comprovante na tela de Configurações de impressão.

## Branch

`feat/67-board-payment-receipt-printing`, a branch da spec, com um commit por task. Base sugerida: `origin/master`.
