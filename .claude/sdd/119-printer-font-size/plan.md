# Plan — Tamanho da fonte por impressora na tela de impressoras

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#119](https://github.com/sgrande-delivery/delivery-printer/issues/119)
**Branch de trabalho:** `feat/119-printer-font-size`: uma por spec, um commit por task e um PR no fim. O `/execute` completa com a base e a data

## Abordagem técnica

Duas peças que já existem se encontram:

- **o conjunto fechado e o controle** vêm da tela de configuração: `printer-settings/printerSettingsModel.ts` (`CLOSED_SETS.font_size`, `optionLabel`) e o `OptionCardGroup` (decisão 2)
- **o lugar e o salvamento** vêm da tela de impressoras, da #109: `renderer/components/printers/` e o `UpdatePrinterPayload` de `renderer/services/printers.ts:25`, com `printerGeometry.ts` fazendo a ponte entre o cadastro e as preferências locais

O que esta frente **não** faz: tocar no caminho de impressão. O HTML chega pronto da API com o `font-size` resolvido (RN-05). Se a implementação precisar mexer em `resolvePrintGeometry`, a premissa caiu e é hora de parar e reabrir a spec.

O conjunto de valores passa a ser lido de um lugar só pelas duas telas, em vez de duplicado — senão elas divergem no primeiro ajuste, e o operador vê 12 numa e 10 na outra.

## Decisões arquiteturais

- **O conjunto fechado é compartilhado, não copiado**: a tela de configuração e a de impressoras leem a mesma constante.
- **`null` é "herda", zero não existe** (RN-03), no mesmo molde do comentário que a área imprimível deixou no payload.
- **A fonte não entra em `resolvePrintGeometry`** (RN-05): geometria é papel, fonte é conteúdo, e o conteúdo é da API.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | Tamanho da fonte por impressora na tela de impressoras | [#120](https://github.com/sgrande-delivery/delivery-printer/issues/120) | [tasks/120-printer-font-size-field.md](./tasks/120-printer-font-size-field.md) | — | executada |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

Uma task só.

## Dependências de outros repos

A coluna e a resolução são da [delivery-api#1964](https://github.com/sgrande-delivery/delivery-api/issues/1964); o contrato está inline, e **a tela não espera a rota subir** para ser construída.

**Ordem de deploy: a API primeiro, e aqui isso é mais duro que no painel** (RN-04). A atualização deste app só alcança o PDV quando o operador fecha pela bandeja — dias, e fora do nosso controle. Uma versão do app que mande `font_size_px` para uma API sem a coluna faz o operador escolher, ver "salvo" e o papel não mudar. O aviso vai no relatório do ship.

## Aprendizados que valem para as próximas tasks

- **A decisão 2 da spec estava errada, e a execução a corrigiu.** Ela mandava usar o `OptionCardGroup`, que é o controle da tela de **configuração**; na tela de **impressoras** o padrão é `Switch` + `Stepper`, que a seção de área imprimível já usa — e é nessa seção que o campo entra. `min` 12, `max` 24, `step` 2 dão o conjunto fechado sem controle novo, e dois controles diferentes para a mesma pergunta na mesma gaveta faria o operador duvidar de qual vale.
- **O tamanho da loja já está na mão, no `/users/me`.** `restaurant.printer_settings.font_size` chega pelo `useAuth()`, então o estado herdado diz o número sem requisição nova — o que no painel não foi possível, porque lá o formulário não carrega a configuração de impressão.
- **Crescer o `UpdatePrinterPayload` quebra cinco testes, e nenhum deles em compilação.** Eles comparam o payload por igualdade exata (`toHaveBeenCalledWith` com objeto literal, `toEqual`), então a falha aparece só na execução. Ao acrescentar chave ao payload, procurar por `toHaveBeenCalledWith(` e `toEqual({` sobre ele antes de rodar a suíte.
- **A suíte inteira roda em 45 s** (95 arquivos, 1 297 testes) e o `npm run lint` não escreve no working tree — pode rodar depois de montar o escopo do commit, ao contrário dos outros repos da casa.
