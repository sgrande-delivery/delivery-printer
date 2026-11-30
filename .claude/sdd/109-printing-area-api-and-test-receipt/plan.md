# Plan — Área imprimível na API e comprovante de teste pelo servidor

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#109](https://github.com/sgrande-delivery/delivery-printer/issues/109)
**Branch de trabalho:** `feat/109-printing-area-api-and-test-receipt`: uma por spec, com todas as tasks em sequência, um commit por task e um PR no fim. O `/execute` completa com a base e a data

## Abordagem técnica

A frente inverte **quem escreve** o `printer-preferences.json`, e não **quem o lê**. O caminho da impressão não é tocado: `printerPreferenceFor` → `resolvePrintGeometry` → `printReceipt` continua sendo a mesma sequência, com o mesmo arquivo na mesma chave (o nome do dispositivo do Windows). O que muda é a origem do conteúdo.

```
hoje:    tela Impressoras ──setPrinterUsefulWidth──▶ printer-preferences.json ──▶ resolvePrintGeometry
depois:  GET /printers ──sync──▶ setPrinterPreferences(map) ──▶ printer-preferences.json ──▶ resolvePrintGeometry
         tela Impressoras ──PUT /printers/{id}──▶ API ──(próxima sync)──▶ arquivo
```

Essa inversão é o que mantém a RN-03 de graça: o main continua lendo disco no momento de imprimir, então nem a rede nem a sessão da API entram no caminho do papel, e `resolvePrintGeometry` segue sendo o único ponto de decisão de geometria (spec 95, RN-09).

O comprovante de teste reaproveita o caminho do comprovante de pedido **inteiro**, e é por isso que o contrato com a `delivery-api` foi desenhado assim: evento no socket com a identidade, HTML por HTTP na mesma forma do `ReceiptResponse` (`src/renderer/services/printQueue.ts:5`), `enqueueReceipts` sem alteração, fila durável com retry e tentativa limitada, e a geometria aplicada pelo mesmo `printReceipt`. O único comportamento novo é o filtro da RN-08: antes de enfileirar, o renderer confere que o `device_name` casa um dispositivo desta máquina, porque o evento chega em **todo** PDV da sala do restaurante.

O que há de novo em código é pequeno e concentrado:

| Arquivo | O que muda |
|---|---|
| `src/renderer/types/printer.ts` | `useful_width_mm?: number \| null` e `page_height_mm?: number \| null` — opcionais porque a resposta não é validada contra o tipo (CLAUDE.md) |
| `src/renderer/services/printers.ts` | os dois campos no `UpdatePrinterPayload` (registro inteiro, RN-14) |
| `src/main/printerPreferences.ts` | `writePrinterPreferences(map)` — substituição do mapa de dispositivos preservando as chaves de raiz (RN-02), sobre o mesmo `writeFileAtomic` |
| `src/shared/ipcChannels.ts`, `src/main/preload.ts`, `src/main/main.ts`, `src/__tests__/setup.ts` | `setPrinterPreferences` nos quatro lugares que o gate de texto cobra |
| `src/renderer/services/printerGeometry.ts` *(novo)* | `toPreferences(printers)`, a validação de faixa na entrada e o backfill |
| `src/renderer/hooks/usePrinters.ts` | sincroniza o cache depois de cada `load()` bem-sucedido |
| `src/renderer/components/printers/UsefulWidthSection.tsx` | grava no servidor, textos novos, deixa de se esconder sem dispositivo |
| `src/renderer/hooks/usePrintingOrder.ts` | o `on('printTest')` com o `off` no cleanup, a releitura e o enfileiramento |
| `src/shared/printQueue.ts`, `src/renderer/helpers/receiptKind.ts` | o `kind` novo (`test-receipt`) e seu rótulo/ícone |
| `src/renderer/components/test-print/` | os três instrumentos nomeados |

## Decisões arquiteturais

- **A substituição do mapa inteiro, e não merge por entrada** (spec, RN-02). Desligar o ajuste no painel tem de apagar a entrada no PDV; um merge deixaria órfã a entrada que ninguém mais escreve, e o comprovante sairia na largura antiga sem nada no painel explicando. O preço é o arquivo deixar de ser conserto editável à mão (spec 95, RN-13) — está escrito na RN-02, e é a troca que a feature inteira propõe.
- **Um canal de escrita só, com o mapa** (decisão pendente 2). Aposentar `setPrinterUsefulWidth`/`setPrinterPageHeight` é o que impede a tela de voltar a gravar em disco por conta própria. O `printerPreferences` de leitura fica como está, porque a tela ainda mostra o que está em vigor nesta máquina.
- **A sincronização pendura no `usePrinters`, não num efeito novo do shell.** O `usePrinters` já é `createSharedStore` com `load`/`refresh`/`reload`/`revalidate` (`src/renderer/hooks/usePrinters.ts:72-141`), já revalida no `focus` da janela e já é o dono único da lista para a sidebar, o painel e a tela. Pôr a projeção no fim do `load()` entrega **três dos quatro momentos** da RF-04 sem efeito novo nenhum; o quarto (o `printTest`) chama `revalidate()` e espera.
- **O `printTest` mora no `usePrintingOrder`** (spec, RN-11), que já é dono do `/order`, já tem o `notify`, o `log` e o `enqueueReceipts`. Hook novo no mesmo namespace derrubaria o socket do outro no desmonte.
- **O backfill no renderer, uma vez por execução** (decisão pendente 3): é onde está a sessão da API. Ele compara o arquivo com a resposta de `/printers` e só sobe o que o servidor ainda não tem — nunca o contrário, senão uma máquina com valor velho desfaria o ajuste que o suporte acabou de fazer no painel.
- **O filtro da RN-08 é no renderer, não no main.** Quem sabe quais dispositivos existem é o `usePrinters` (`devices`, via `listPrinters`), e descartar antes de enfileirar mantém a fila livre de trabalho que nunca deveria sair — um descarte no main viraria trabalho falhado no Histórico de todo PDV da loja a cada teste.
- **O `kind` novo, e não reaproveitar o `test`** (decisão pendente 1): os dois convivem na Fila e no Histórico, e o `receiptKind.ts` já é a tabela de rótulo por `kind`. Reaproveitar faria a tela chamar "Teste" duas coisas que o suporte precisa distinguir ao telefone.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | O cadastro traz a geometria, e o arquivo local vira cache do servidor | [#110](https://github.com/sgrande-delivery/delivery-printer/issues/110) | [110-printer-geometry-from-registration.md](./tasks/110-printer-geometry-from-registration.md) | — | executada |
| 02 | A sincronização do cache e o backfill de uma vez | [#111](https://github.com/sgrande-delivery/delivery-printer/issues/111) | [111-printer-geometry-sync-and-backfill.md](./tasks/111-printer-geometry-sync-and-backfill.md) | 01 | executada |
| 03 | A tela Impressoras grava a área imprimível no servidor | [#112](https://github.com/sgrande-delivery/delivery-printer/issues/112) | [112-printers-screen-saves-to-server.md](./tasks/112-printers-screen-saves-to-server.md) | 01, 02 | executada |
| 04 | Comprovante de teste do servidor: o evento `printTest`, a busca e a fila | [#113](https://github.com/sgrande-delivery/delivery-printer/issues/113) | [113-server-test-receipt-event-and-queue.md](./tasks/113-server-test-receipt-event-and-queue.md) | 01, 02 | executada |
| 05 | A tela de teste separa os três instrumentos | [#114](https://github.com/sgrande-delivery/delivery-printer/issues/114) | [114-test-screen-three-instruments.md](./tasks/114-test-screen-three-instruments.md) | 04 | executada |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

1. **01** abre o caminho: o tipo, o payload de escrita, o `writePrinterPreferences(map)` e o par de canais. Sem ele nada tem onde gravar, e é a task que mexe nos quatro lugares do gate de texto do IPC.
2. **02** liga a fonte ao cache (a projeção no `load()` do `usePrinters` e o backfill). Depois dela o PDV já adota o que vier do painel, mesmo antes de a tela mudar.
3. **03** vira a tela: a gaveta passa a gravar no servidor e os textos deixam de prometer o contrário. Depende da 02 porque o que a tela mostra depois de salvar é o cache projetado, não um merge local.
4. **04** é a segunda metade da feature e só depende de 01 e 02 (precisa do cache sincronizado para a releitura do laço do suporte). Pode trocar de lugar com a 03 se a ponta da `delivery-api` do teste ficar pronta antes.
5. **05** fecha a interface sobre o que a 04 entregou.

## Dependências de outros repos

**Implementar contra o contrato, sem esperar a outra ponta** (CLAUDE.md, "Contrato cross-repo não bloqueia implementação"): a task daqui não fica bloqueada porque a coluna ou a rota ainda não subiu, e não se troca implementação por mock. Motivo real para parar é as specs **divergirem** no contrato — ausência de implementação do outro lado não é divergência.

### `sgrande-delivery/delivery-api` (spec própria lá; issue existente: [#1205](https://github.com/sgrande-delivery/delivery-api/issues/1205))

- Colunas em `printers`: `useful_width_mm` (nullable, inteiro 40–80) e `page_height_mm` (nullable, inteiro 297–3000), ao lado de `paper_width`. `page_height_mm` só é aceita com `useful_width_mm` não nula; fora da faixa é **422, não clamp**.
- `GET /printers` e `GET /printers/{id}` passam a trazer os dois campos (`core/Printer/Application/PrinterPresenter.php:24`), e `PUT /printers/{id}` passa a aceitá-los (`UpdatePrinterRequest`, `UpdatePrinterInput`, `PrinterRepository::update`) — atenção ao DTO de chave ausente, que **reseta** em vez de preservar.
- `POST /api/admin/printers/{id}/test-print` (`role:printer`) → 202. Efeito: publicar no `delivery-socket-api`. É a rota que o painel **já chama** e que hoje devolve 404.
- `GET /api/admin/printers/{id}/test-print` (`role:printer`) → `200` com `[{ content, copies, device_name }]`: **um** item, `copies: 1`, `device_name` = `printers.name` do cadastro pedido (**nunca nulo**), `content` renderizado pelo pipeline dos comprovantes (`FindCurrentRestaurantPrinterSettingsUseCase` + `ReceiptLayoutService` + `PrintDocumentStyleService` + `PrintDocumentViewResolver`) com **dados de exemplo fixos e nenhum pedido**, na bobina do cadastro de destino.

### `sgrande-delivery/delivery-socket-api` — **repo ainda sem spec, e o laço não fecha sem ele**

- Rota de relay nova (como `ReceiptController`/`OrderController` fazem) que emite **`printTest`** no namespace **`/order`**, na sala `restaurant:<restaurant_uuid>` (`src/core/shared/rooms/rooms.ts:9`), com payload `{ restaurant_uuid, printer_id }`.
- O namespace é `/order` por decisão deste lado (spec, RN-11); o módulo em que o gateway mora é decisão de lá. **Emitir num nome que ninguém escuta é silêncio, não erro** (`.claude/rules/printing.md`).

### `sgrande-delivery/delivery-admin` (branch de integração de lá é `dev`, não `master`)

- Campo da área imprimível no formulário da impressora (`src/components/printers/PrinterForm.tsx:154`, seção "Configurações de impressão", onde `paper_width` e `copies` já estão) e os campos no `types/printer.ts` de lá.
- O botão "Imprimir teste" (`src/components/printers/list/PrinterListMenu.tsx:43`) **já existe e não muda**: ele passa a funcionar quando a rota subir. A mensagem de sucesso continua "Teste enviado para a impressora" — "enviado", nunca "impresso" (decisão: via única, sem confirmação de volta).

## Verificação da entrega

Além de `npm run typecheck`, `npm run lint` e `npx vitest run` no baseline do CLAUDE.md:

- **No PDV, com as três pontas no ar:** mudar a largura útil de um cadastro no painel, apertar "Imprimir teste" e conferir que o comprovante sai na largura nova, sem tocar na máquina. É o critério que a feature existe para atender.
- **Com a API fora do ar:** derrubar a rede e imprimir um pedido; a geometria da última sincronização continua valendo (RN-03). Verificável em dev apontando para uma API parada.
- **Com dois PDVs:** disparar o teste de um cadastro cuja impressora existe só numa das máquinas, e conferir que **nada** sai na outra (RN-08) — é o caso que o fallback para a padrão estragaria em silêncio.
- **Conferir o arquivo em `userData`** depois de desligar o ajuste no painel e sincronizar: a entrada do dispositivo **sai** do `printer-preferences.json` (RN-02), e as chaves de raiz desconhecidas continuam lá.
- **Log:** uma linha por sincronização que mudou algo, com cadastro, dispositivo, largura, altura e origem (`api` / `backfill`), e nada de conteúdo de comprovante (RF-09).
- **Não encosta em empacotamento nem no autoupdate**, então não há asar para abrir. O que o relatório do ship tem de dizer é a **ordem de deploy** (RN-15): colunas, rotas e relay antes do app, e a atualização só chegando quando o operador fecha pela bandeja.
