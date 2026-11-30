# 02 — A sincronização do cache e o backfill de uma vez

**Issue:** [#111](https://github.com/sgrande-delivery/delivery-printer/issues/111)
**Feature:** [Área imprimível na API e comprovante de teste pelo servidor](../spec.md) — issue #109
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#110)
**Status:** pendente

## Objetivo

Ligar a fonte ao cache: depois de cada leitura bem-sucedida de `GET /printers`, o app projeta `useful_width_mm`/`page_height_mm` no `printer-preferences.json`, chaveados pelo dispositivo do Windows que o cadastro resolve. E um backfill de uma vez por execução sobe para o cadastro o valor que já estava medido nesta máquina, quando o servidor ainda não tem nenhum — para que a loja que já se ajustou não volte a imprimir cortado no dia da atualização.

## Contexto

- Cobre a **RF-01**, a **RF-03**, a **RF-04** (três dos quatro momentos), a **RF-09** e as **RN-04**, **RN-06** e **RN-07** da spec. O quarto momento da RF-04 (o `printTest`) é da task 04.
- O `usePrinters` já é o dono único da lista para a sidebar, o painel e a tela (`createSharedStore`, `src/renderer/hooks/usePrinters.ts:72`), já tem `load`/`reload`/`revalidate` (`:85`, `:127`, `:132`) e **já revalida no `focus` da janela** (`:74`). Pendurar a projeção no fim do `load()` bem-sucedido (`:99`) entrega de uma vez **entrada no shell**, **reconexão** (o `revalidate` do `focus` e o `reload` do gate) e **abertura da tela**, sem efeito novo em nenhum componente.
- A chave do cache é o **dispositivo resolvido**, não o nome do cadastro: `resolvedDevice` (`:45`), que vem do `findPrinterByDeviceName` — o mesmo critério que decide onde o comprovante sai (`src/shared/printerMatch.ts:20`). Cadastro que não casa dispositivo nesta máquina **não entra no cache**: não há dispositivo a que aplicar geometria aqui.
- Cadastro com `useful_width_mm` nulo **não deixa entrada** (RN-04/RN-05): a impressora continua automática, que é o comportamento conhecido.
- **Altura sem largura é descartada** (RN-07): a entrada só existe por causa da largura, e a altura é campo opcional dela (spec 101, RN-01).
- O backfill roda **no renderer** (decisão pendente 3 da spec): é onde mora a sessão da API, e o main não tem com que autenticar um `PUT`. Ele sobe **só** onde o servidor está nulo, **nunca** o contrário — uma máquina com número velho sobrescrevendo o painel desfaria o ajuste que o suporte acabou de fazer, que é exatamente o bug que a feature remove.
- Dois cadastros podem resolver **o mesmo** dispositivo (spec 95, RN-02, consequência aceita). Com valores diferentes, o cache tem uma entrada só: a task precisa decidir e **escrever no código** qual vence, e o critério é o **menor** — perde milímetro, nunca corta.
- Armadilha paga: o `load()` tem guarda de corrida por `request`/`inFlight` (`:66-67`, `:92`). A projeção vai **dentro** do `if (mine !== request) return` já existente, senão uma leitura velha reescreve o cache depois da nova.

## Mudanças

### 1. A conversão de cadastro em preferências

`src/renderer/services/printerGeometry.ts` (novo):

- `toPreferences(printers: ResolvedPrinter[]): PrinterPreferences` — um dispositivo por cadastro resolvido, pulando `resolvedDevice === null`, pulando largura nula/ausente, e só incluindo `pageHeightMm` quando a largura existe. Usa `isUsefulWidthMm`/`isPageHeightMm` de `src/shared/printerGeometry.ts` para não mandar ao main o que ele vai descartar.
- Colisão de dispositivo (dois cadastros, um dispositivo): **o menor valor vence**, com comentário dizendo por quê.
- `backfillCandidates(printers, cached)` — os cadastros com `useful_width_mm` nulo no servidor **e** entrada no cache, que é o que o backfill sobe.
- Função pura e testável: nada de `window.electron` nem de `api` aqui (o padrão de `buildDashboard`/`testPrintView`, `.claude/rules/renderer-ui.md`).

### 2. A projeção no fim do `load()`

`src/renderer/hooks/usePrinters.ts` (alterado): depois do `store.set({ status: 'ready', ... })` (`:99`), chamar `window.electron.setPrinterPreferences(toPreferences(result.printers))`, com `.catch` que **só loga** — falha de escrita do cache não pode derrubar a tela de impressoras, e a geometria da sincronização anterior continua valendo (RN-03).

```diff
       inFlight = false;
       store.set({
         status: 'ready',
         printers: result.printers,
         devices,
         devicesRead: devices.length > 0,
       });
+
+      // O cache em disco é projeção desta resposta (spec 109, RN-02). Falhar aqui não derruba a tela:
+      // a geometria da sincronização anterior continua valendo, e o main lê o arquivo, não a rede.
+      syncPrinterGeometry(result.printers).catch((err: unknown) =>
+        log.error('sync printer geometry failed', err)
+      );
```

### 3. O backfill, uma vez por execução

`src/renderer/services/printerGeometry.ts` (mesmo arquivo):

- Guarda de módulo (`let backfilled = false`) para rodar **uma vez por execução do app**, na primeira sincronização que tiver candidato.
- Para cada candidato, um `updatePrinter(id, payload)` com o registro inteiro mais os dois campos (RN-14), reaproveitando `toPayload`-equivalente — **nunca** um payload parcial.
- Depois de subir, uma nova leitura (`refresh()`) para o cache passar a vir do servidor, e não do arquivo.
- Uma linha de log por cadastro: id, nome, dispositivo, largura, altura e `source: 'backfill'`. Falha de um cadastro **não** interrompe os outros.

### 4. O log da RF-09

Uma linha por sincronização **que mudou algo** (comparando com o mapa que o main devolve), com cadastro, dispositivo, largura, altura e origem (`api` | `backfill`). Nada de conteúdo de comprovante. Mensagens de log em **inglês**, como o resto do repo.

## Testes

### `src/renderer/services/__tests__/printerGeometry.test.ts` (novo)

- Cadastro com largura e altura → entrada com os dois campos; só largura → entrada sem `pageHeightMm`.
- Cadastro com `useful_width_mm: null` → **nenhuma** entrada.
- Cadastro com altura e largura nula → **nenhuma** entrada (RN-07).
- `resolvedDevice: null` → não entra.
- Dois cadastros para um dispositivo, com 72 e 70 → a entrada fica com **70**.
- Valor fora da faixa vindo da API (`999`, `10`) → não entra no mapa enviado ao main (RN-06).
- `backfillCandidates`: só o cadastro com servidor nulo e cache preenchido.

### `src/renderer/hooks/__tests__/usePrinters.test.ts` (atualizado)

- `load()` bem-sucedido chama `setPrinterPreferences` com o mapa projetado.
- `setPrinterPreferences` rejeitando **não** muda o `status` da tela, e loga.
- Resposta velha que chega depois da nova **não** escreve o cache (a guarda de `request`).
- Backfill roda uma vez: duas sincronizações com o mesmo candidato chamam `updatePrinter` **uma** vez.

### Integração / sanity

- `npm run typecheck` sem erros.
- `npm test` passando.
- `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:23`).

## Critérios de aceitação

- [ ] Abrir o app com um cadastro de largura 72 no servidor grava `{ "devices": { "<dispositivo>": { "usefulWidthMm": 72 } } }` no `printer-preferences.json`
- [ ] Zerar a largura no servidor e sincronizar **remove** a entrada do arquivo, e o comprovante volta a `printableArea`
- [ ] Cadastro sem dispositivo casado nesta máquina não cria entrada
- [ ] Altura no servidor com largura nula não cria entrada nem campo
- [ ] Dois cadastros apontando para um dispositivo, com valores diferentes, deixam **uma** entrada, com o menor valor
- [ ] Máquina com largura local e cadastro sem valor no servidor: o `PUT` sobe o valor, com o registro inteiro no payload, e só uma vez por execução
- [ ] Cadastro que já tem valor no servidor **nunca** é sobrescrito pelo arquivo
- [ ] Falha na escrita do cache deixa a tela de impressoras em `ready` e gera linha de log
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- **A tela gravar no servidor** — task 03. Nesta altura a gaveta ainda grava em disco pelos canais antigos, e isso é aceitável porque a próxima sincronização sobrescreve: é justamente a prova de que a fonte virou o servidor.
- **A releitura disparada pelo `printTest`** — task 04.
- **Evento de invalidação dedicado** (socket avisando que o cadastro mudou). Fora do escopo da spec: os quatro momentos bastam, e o `printTest` fecha o laço do suporte.
- **Mexer no caminho da impressão.**
- **Migrar o arquivo para outro formato ou outro nome.** A chave e o formato da entrada são os mesmos.

## Branch

`feat/109-printing-area-api-and-test-receipt`, a branch da spec, com um commit por task. Base sugerida: `origin/master`.
