# 03 — A tela Impressoras grava a área imprimível no servidor

**Issue:** [#112](https://github.com/sgrande-delivery/delivery-printer/issues/112)
**Feature:** [Área imprimível na API e comprovante de teste pelo servidor](../spec.md) — issue #109
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#110), 02 (#111)
**Status:** pendente

## Objetivo

Virar a tela: a seção da área imprimível da gaveta deixa de gravar em disco e passa a gravar no cadastro (`PUT /printers/{id}`), e os textos passam a dizer isso — hoje a gaveta promete em letras **"Fica salvo aqui, não no servidor"**, que depois desta spec é mentira. Com a escrita no servidor, o mesmo ajuste vale para todos os PDVs da loja e fica visível para o suporte no painel.

## Contexto

- Cobre a **RF-02** e as **RN-01**, **RN-07**, **RN-10** e **RN-14** da spec, e as **decisões pendentes 2 e 6**.
- O texto a corrigir é `src/renderer/components/printers/UsefulWidthSection.tsx:179` ("Vale para todo cadastro que usa "{device}" neste computador. Fica salvo aqui, não no servidor."). O rótulo "Largura útil nesta máquina" aparece duas vezes (`:48` e `:123`), e o comentário do componente (`:26-28`) descreve o contrato antigo — "is not part of the drawer's draft: the drawer's button says 'Salvar no servidor', and this never goes to the server" — e tem de ser reescrito, não apagado.
- As mensagens de erro também mentem: "Não foi possível salvar a largura útil **neste computador**" (`:67`) e a da altura (`:115`).
- **A seção hoje se esconde** quando o cadastro não casa dispositivo nesta máquina (`:45-57`). Com a configuração no cadastro isso inverte: ela **fica disponível** (decisão pendente 6), porque o valor é do cadastro e não desta máquina, com aviso de que o efeito aparece na máquina onde aquele dispositivo existe.
- O `PUT` manda o **registro inteiro** (RN-14): `toPayload` (`src/renderer/components/printers/printerView.ts:123`) é onde o payload é montado hoje, e os campos novos entram ali. Chave ausente nos campos `sometimes` **reseta** (`src/renderer/services/printers.ts:17-22`): um PUT sem `activated` reativa impressora desligada.
- A gravação da área imprimível **continua separada do "Salvar no servidor" da gaveta** (gravação imediata, por controle), como é hoje — o que muda é o destino. Misturá-la no rascunho da gaveta faria o operador ter de salvar duas coisas para ver uma mudar.
- **Depois de gravar, o que a tela mostra vem do cache projetado**, não de um merge local: salvar chama o `PUT` e em seguida `refresh()` do `usePrinters`, que reprojeta (task 02). É por isso que esta task depende da 02.
- A altura só pode subir acompanhada de largura (RN-07): com a largura desligada, o controle da altura já não aparece (`UsefulWidthSection.tsx:152` e `PageHeightField.tsx:17`) — manter essa dependência, agora também na borda do `PUT`.
- As páginas de teste e de medição locais **não mudam** (RN-09): os botões "Medir" (`:154`) e "Imprimir teste" (`:157`) continuam chamando `window.electron.printTest`. Só os **nomes** se alinham com a task 05.
- A medição continua gravando a resposta lida na escala (`answer`, `:103`), agora pelo servidor, e a mensagem de sucesso (`:106`) deixa de dizer "nesta máquina".

## Mudanças

### 1. A seção grava no cadastro

`src/renderer/components/printers/UsefulWidthSection.tsx` (alterado):

- As props `onChange`/`onPageHeightChange` passam a receber o **cadastro** (ou seu id), não o nome do dispositivo: a chave da escrita agora é o cadastro. Assinatura e nomes ajustados, com o `ResolvedPrinter` que a seção já recebe.
- `save`/`saveHeight` chamam o caminho de servidor e, no sucesso, disparam a reprojeção; no erro, mostram aviso pelo `useMessaging()` — o único jeito de falar com o operador (`.claude/rules/renderer-ui.md`).
- Textos: "Largura útil nesta máquina" → um rótulo que diga que é do cadastro; o parágrafo de `:179` reescrito para dizer que vale para todos os PDVs da loja que usem esse dispositivo e que também pode ser ajustado pelo painel; as mensagens de erro sem "neste computador".
- O ramo sem dispositivo (`:45`) deixa de esconder os controles: mostra a seção com aviso de que **nenhuma impressora desta máquina** atende esse cadastro, então o ajuste é gravado mas o efeito é em outra máquina.
- O comentário do topo (`:26-28`) reescrito: o que é do cadastro, o que é imediato e por que não entra no rascunho da gaveta.

### 2. O estado da seção sai do arquivo e passa a vir do cadastro

`src/renderer/components/printers/Printers.tsx` (alterado): hoje os valores vêm de `findPrinterPreference(preferences, printer.resolvedDevice)` (`:23` e `:25`), ou seja, do arquivo. Passam a vir do próprio `ResolvedPrinter` (`useful_width_mm` / `page_height_mm`), que é a fonte. O `usePrinterPreferences` deixa de ser o dono do valor exibido.

### 3. O payload com os dois campos

`src/renderer/components/printers/printerView.ts` (alterado): `toPayload` (`:123`) passa a levar `useful_width_mm` e `page_height_mm`. A função continua devolvendo `activated` **como estava** (o comentário de `:121` explica: a gaveta vira o `activated` pela rota própria).

### 4. Aposentar os dois canais de escrita por dispositivo

Agora que ninguém os chama:

- `src/shared/ipcChannels.ts` — remover `setPrinterUsefulWidth` (`:24`) e `setPrinterPageHeight` (`:25`).
- `src/main/ipc-events/onSetPrinterUsefulWidth.ts` e `onSetPrinterPageHeight.ts` — removidos, com os respectivos `ipcMain.handle` do `src/main/main.ts`, as linhas do `src/main/preload.ts` e os stubs de `src/__tests__/setup.ts`.
- `src/main/printerPreferences.ts` — `writePrinterUsefulWidth` (`:111`) e `writePrinterPageHeight` (`:123`) saem; o `writeDeviceEntry` (`:75`) sai com elas se não sobrar chamador.
- `src/renderer/hooks/usePrinterPreferences.ts` — fica só a leitura (`printerPreferences`), que a tela ainda usa para mostrar o que está **em vigor nesta máquina**; `setUsefulWidth`/`setPageHeight` saem.

*Por quê (decisão pendente 2):* manter um canal de escrita por dispositivo convidaria a tela a voltar a gravar em disco, que é o que esta spec remove. O `grep` dos nomes tem de sair vazio.

### 5. O que a tela mostra do cache

A linha de detalhe do cartão (`detailLine`, `printerView.ts:38`) e a seção continuam podendo mostrar a largura em vigor nesta máquina, lida do cache — é o que diferencia "o painel já tem o valor novo" de "esta máquina já o adotou", e é informação que o suporte usa. Se mostrar os dois, nomear qual é qual.

## Testes

### `src/renderer/components/printers/__tests__/UsefulWidthSection.test.tsx` (atualizado)

- Ligar o ajuste chama o caminho de servidor com o id do cadastro e o valor inicial (`defaultUsefulWidth`, `printerView.ts:53`), **não** o canal IPC.
- Falha na gravação mostra o aviso do `useMessaging()` e **não** deixa o controle afirmando o valor novo.
- Responder a escala da medição grava pelo servidor e a mensagem de sucesso não diz "nesta máquina".
- Cadastro sem dispositivo casado: os controles **aparecem**, com o aviso de efeito em outra máquina.
- Com a largura desligada, o controle da altura não aparece (RN-07, comportamento mantido).
- Nenhum texto do componente contém "não no servidor" / "neste computador".

### `src/renderer/components/printers/__tests__/printerView.test.ts` (atualizado)

- `toPayload` leva os dois campos novos e preserva `activated` como estava.

### `src/renderer/components/printers/__tests__/Printers.test.tsx` (atualizado)

- O valor exibido vem do cadastro, não do arquivo.

### Integração / sanity

- `src/shared/__tests__/ipcChannels.test.ts` passa depois da remoção dos dois canais.
- `grep -rn "setPrinterUsefulWidth\|setPrinterPageHeight\|writePrinterUsefulWidth\|writePrinterPageHeight" src/` sai **vazio**.
- CSS Modules: asserção de presença por elemento contra `styles.<chave>` nos elementos que carregam layout (`.claude/rules/renderer-ui.md`) — chave errada não dá erro.
- `npm run typecheck`, `npm test` e `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:23`).

## Critérios de aceitação

- [ ] Ligar o ajuste na gaveta faz um `PUT /printers/{id}` com o registro inteiro mais `useful_width_mm`
- [ ] O valor volta a aparecer depois de reabrir a gaveta, vindo do cadastro
- [ ] Falha de rede ao salvar mostra aviso e a tela não afirma o valor que não foi salvo
- [ ] Cadastro sem dispositivo casado nesta máquina mostra os controles, com o aviso
- [ ] Nenhum texto da tela promete gravação local da área imprimível
- [ ] `grep` dos quatro nomes aposentados sai vazio, e o `ipcChannels.test.ts` passa
- [ ] A altura continua indisponível sem largura ajustada
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- **O comprovante de teste do servidor** — tasks 04 e 05.
- **Remover as páginas de teste e de medição locais** (RN-09). Os botões continuam onde estão; só o nome se alinha na task 05.
- **Mudar o rascunho da gaveta** (nome, setor, vias, bobina, ativada) e o "Salvar no servidor". A área imprimível continua gravando sozinha, por controle.
- **A rota `PATCH /printers/{id}/toggle-active`** e a dívida conhecida de `activated`.
- **Redesenhar a gaveta.** O desenho congelado da spec 38 continua sendo a referência; aqui se mexe em texto e em destino de gravação, não em medida.

## Branch

`feat/109-printing-area-api-and-test-receipt`, a branch da spec, com um commit por task. Base sugerida: `origin/master`.
