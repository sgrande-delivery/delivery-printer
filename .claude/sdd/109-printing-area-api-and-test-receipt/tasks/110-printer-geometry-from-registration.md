# 01 — O cadastro traz a geometria, e o arquivo local vira cache do servidor

**Issue:** [#110](https://github.com/sgrande-delivery/delivery-printer/issues/110)
**Feature:** [Área imprimível na API e comprovante de teste pelo servidor](../spec.md) — issue #109
**Tipo:** feature
**Processo:** main+renderer
**Depende de:** (nenhuma)
**Status:** pendente

## Objetivo

Abrir o caminho para a área imprimível vir do servidor. O tipo do cadastro passa a declarar `useful_width_mm` e `page_height_mm`, o payload de `PUT /printers/{id}` passa a carregá-los, e o main ganha uma escrita que **substitui** o mapa de dispositivos do `printer-preferences.json` por inteiro — a única forma de escrita compatível com projeção, porque desligar o ajuste no painel tem de apagar a entrada no PDV.

## Contexto

- Cobre a **RF-01** e as **RN-02**, **RN-06**, **RN-13** e **RN-14** da spec.
- As duas escritas que existem hoje são por dispositivo: `writePrinterUsefulWidth` (`src/main/printerPreferences.ts:111`) e `writePrinterPageHeight` (`:123`), ambas sobre o `writeDeviceEntry` (`:75`), que faz read-modify-write e **mescla** — preserva o que já estava gravado para aquele dispositivo e os outros dispositivos. Era o certo para configuração editável à mão; é o errado para cache, porque a entrada que o servidor não tem mais ficaria órfã para sempre.
- A leitura (`readPrinterPreferences`, `:48`) já descarta entrada inválida com `logger.warn` e já é tolerante: **nunca lança e nunca escreve**. A escrita nova mantém essa postura, e **continua preservando as chaves de raiz desconhecidas** do arquivo (`{ ...stored, devices }`, `:106`).
- Os campos são **opcionais** no tipo do cadastro: `api.get<Printer[]>` (`src/renderer/services/printers.ts:8`) é uma afirmação, não prova (CLAUDE.md, "Tipagem"), e o vizinho `PUT /printerSettings` já provou que valor inválido chega ao app.
- As faixas e os predicados **já existem** em `src/shared/printerGeometry.ts` (`isUsefulWidthMm` `:36`, `isPageHeightMm` `:30`) e não mudam. Quem valida de forma autoritativa é o **main**, que é o leitor e o escritor do arquivo; o renderer apenas mapeia campo (task 02).
- **A remoção dos dois canais antigos não é desta task.** A tela ainda os chama (`src/renderer/hooks/usePrinterPreferences.ts:44` e `:51`), e cada commit da spec tem de compilar e passar sozinho (CLAUDE.md, "Base e branch da execução"). Esta task **acrescenta** o canal novo; a aposentadoria dos dois é da task 03, junto com a tela que deixa de usá-los.
- Armadilha paga: canal que existe num lado só devolve promessa rejeitada que todo chamador engole, e nenhum teste de comportamento cobre isso — o gate é de texto (`src/shared/__tests__/ipcChannels.test.ts`) e cobra a constante nos **dois** lados, mais o stub de `src/__tests__/setup.ts`, sem o qual o componente quebra sob jsdom com `undefined is not a function`.

## Mudanças

### 1. Os dois campos no tipo do cadastro

`src/renderer/types/printer.ts` (alterado):

```diff
 export interface Printer {
   id: number;
   name: string;
   address: string;
   activated: boolean;
   // The API accepts more values than the admin's type declares; not narrowed on purpose.
   station: string | null;
   paper_width: number;
   copies: number;
+  // A área imprimível do cadastro (spec 109). Opcionais e nulos porque a resposta não é validada
+  // contra este tipo e porque "sem valor" é o estado normal: a impressora é automática.
+  useful_width_mm?: number | null;
+  page_height_mm?: number | null;
 }
```

### 2. Os dois campos no payload de escrita

`src/renderer/services/printers.ts` (alterado): acrescentar ao `UpdatePrinterPayload` (`:25`), **sem** criar payload parcial — o comentário de `:17-22` explica por que o registro vai inteiro (chave ausente nos campos `sometimes` **reseta**, não preserva).

```diff
 export interface UpdatePrinterPayload {
   name: string;
   address: string;
   activated: boolean;
   copies: number;
   paper_width: PaperWidth;
   station: string | null;
+  // null é "automática" (sem geometria explícita). A altura só é aceita pela API com a largura
+  // não nula (spec 109, RN-07), e é o chamador que garante o par.
+  useful_width_mm: number | null;
+  page_height_mm: number | null;
 }
```

### 3. A escrita que substitui o mapa de dispositivos

`src/main/printerPreferences.ts` (alterado): `writePrinterPreferences(devices: PrinterPreferences): PrinterPreferences`, irmã das duas atuais e **sem** passar pelo `writeDeviceEntry`.

- Lê o arquivo com `readJsonObjectFile` e, como as outras escritas, **recusa** quando o status é `'unreadable'` (`:82`): começar de `{}` apagaria o que não se conseguiu ler.
- Monta o conteúdo novo com `{ ...stored, devices: <validado> }` — chaves de raiz desconhecidas preservadas, mapa de dispositivos **trocado**.
- Valida cada entrada pelo `validDevices` que já existe (`:23`), descartando a inválida com `logger.warn` em vez de gravá-la (RN-06), e **devolve o mapa que passou a valer** — o mesmo contrato das outras duas, que é o que a tela adota.
- Grava com `writeFileAtomic` e `JSON.stringify(..., null, 2)` indentado, como hoje (`:106`): o suporte ainda **lê** o arquivo no PDV, mesmo tendo deixado de editá-lo.
- Comentário obrigatório no topo da função: por que é substituição e não merge (RN-02), e que o arquivo deixou de ser caminho de conserto manual.

### 4. O par de canais, nos quatro lugares

- `src/shared/ipcChannels.ts` — em `INVOKE_CHANNELS`, ao lado dos de impressora (`:23-25`): `setPrinterPreferences: 'printer:set-preferences'`.
- `src/main/ipc-events/onSetPrinterPreferences.ts` (novo) — valida que o argumento é um mapa de `PrinterPreference` antes de escrever (o padrão de `onPrintTest.ts:10`, que faz type guard na borda do IPC) e devolve o mapa em vigor.
- `src/main/preload.ts` — a linha dentro de `electronHandler`.
- `src/main/main.ts` — o `ipcMain.handle(INVOKE_CHANNELS.setPrinterPreferences, onSetPrinterPreferences)`.
- `src/__tests__/setup.ts` — o stub.

## Testes

### `src/main/__tests__/printerPreferences.test.ts` (atualizado)

- Mapa novo **apaga** a entrada de um dispositivo que estava no arquivo e não vem no mapa (é a RN-02, e é o que um merge não faria).
- Chave de raiz desconhecida do arquivo **sobrevive** à substituição.
- Entrada com largura fora da faixa é descartada com `logger.warn`, as válidas são gravadas, e o retorno traz só as válidas.
- Entrada com altura válida e **largura ausente** é descartada inteira (RN-07, e já é o que o `validDevices` faz).
- Arquivo ilegível (`status: 'unreadable'`): a escrita lança e **não** sobrescreve.
- Mapa vazio zera `devices` e mantém o resto do arquivo.

### `src/main/__tests__/` do handler novo

- Argumento que não é mapa de preferências é recusado com erro, sem tocar no arquivo.

### Integração / sanity

- `src/shared/__tests__/ipcChannels.test.ts` passa com o canal novo (ele falha se a constante não aparecer nos dois lados ou se voltar literal).
- `npm run typecheck` sem erros (os dois lados: `tsconfig.node.json` e `tsconfig.web.json`).
- `npm test` passando.
- `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:23`).

## Critérios de aceitação

- [ ] `writePrinterPreferences` com um mapa que não contém o dispositivo X remove a entrada de X do arquivo
- [ ] Chave de raiz desconhecida do `printer-preferences.json` continua no arquivo depois da escrita
- [ ] Entrada com `usefulWidthMm: 999` não é gravada, sai `logger.warn`, e o retorno não a traz
- [ ] Arquivo presente e ilegível não é sobrescrito
- [ ] `setPrinterPreferences` aparece em `ipcChannels.ts`, em `preload.ts`, no `ipcMain.handle` do `main.ts` e no stub de `setup.ts`, e o `ipcChannels.test.ts` passa
- [ ] `grep -rn "setPrinterUsefulWidth\|setPrinterPageHeight" src/` continua achando os dois canais **funcionando** (a tela ainda os usa nesta altura da spec)
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- **Chamar o canal novo.** Quem o chama é a task 02; esta entrega o canal e a escrita.
- **Aposentar `setPrinterUsefulWidth` e `setPrinterPageHeight`** — task 03, junto com a tela.
- **Mexer em `resolvePrintGeometry`, `printReceipt` ou em qualquer coisa do caminho da impressão.** A chave do arquivo e o formato da entrada não mudam, e é isso que mantém a RN-03 de graça.
- **Mexer nas faixas de `src/shared/printerGeometry.ts`.** Elas estão certas e são compartilhadas.
- **A página de teste e a de medição locais** (RN-09).

## Branch

`feat/109-printing-area-api-and-test-receipt`, a branch da spec, com um commit por task. Base sugerida: `origin/master`.
