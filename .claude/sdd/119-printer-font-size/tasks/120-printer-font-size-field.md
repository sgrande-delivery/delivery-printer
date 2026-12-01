# 120 — Tamanho da fonte, geral e por tipo, na tela de impressoras

**Issue:** [#120](https://github.com/sgrande-delivery/delivery-printer/issues/120)
**Feature:** [Tamanho da fonte por impressora](../spec.md) — issue #119
**Tipo:** enhancement
**Depende de:** —
**Status:** executada

## Objetivo

O operador escolhe a fonte de cada impressora e, dentro dela, uma para a conta e outra para os comprovantes de saída, com a tela dizendo o que cada vazio herda.

## Contexto

- Cobre a **RF-01** a **RF-07** e as **RN-01** a **RN-05** da spec.
- **O conjunto já existe:** `CLOSED_SETS.font_size` (`renderer/components/printer-settings/printerSettingsModel.ts`) é `[12, 14, 16, 18, 20, 22, 24]`, com `optionLabel` devolvendo `"N px"`. Esta task passa a **compartilhar** essa constante com a tela de impressoras em vez de copiá-la: duas cópias divergem no primeiro ajuste, e o operador vê um conjunto numa tela e outro na outra.
- **O lugar já existe:** a tela de impressoras ganhou a área imprimível na #109, e o `UpdatePrinterPayload` (`renderer/services/printers.ts:25`) é o que o app manda no `PUT`. **RN-03:** o `PUT` leva o registro inteiro, então campo fora do payload é campo que o salvamento de qualquer outro apaga na API.
- **RN-05, a linha que não se cruza:** o HTML do comprovante chega pronto da API, com o `font-size` resolvido. Esta frente é só configuração. **Se a implementação precisar mexer em `resolvePrintGeometry` ou no caminho de impressão, a premissa da spec caiu** — parar e reabrir, não contornar.
- **RN-01:** com esta task o app passa a ter fonte em duas telas. As duas precisam dizer qual vence, ou o chamado que chega é "o app não salva".

## Mudanças

### 1. O conjunto, num lugar só

A constante do conjunto fechado e o rótulo `"N px"` passam a morar onde as duas telas alcançam, e a tela de configuração passa a ler de lá. Nada muda no que ela oferece — o conjunto é o mesmo —, e é por isso que esta parte é refactor sem mudança de comportamento.

### 2. O payload

`renderer/services/printers.ts` (alterado): `font_size_px`, `bill_font_size_px` e `shipment_font_size_px`, todos `number | null`, no `UpdatePrinterPayload`, com o comentário dizendo o que `null` significa em cada nível — "herda da loja" no geral, "segue o geral desta impressora" nos de tipo —, no molde do que a área imprimível deixou ali.

### 3. O controle na tela de impressoras

`renderer/components/printers/` (novo componente): o `OptionCardGroup` com o conjunto para o **geral**, mais a opção de não escolher, e abaixo dele os dois de tipo como exceção — cada um com a sua opção de seguir o geral. Os dois de tipo aparecem só quando o geral tem escolha própria (decisão 1).

Quando o geral não tem escolha, o texto diz que herda da loja **e mostra o número**, que o app já tem carregado (decisão 3). Os rótulos nomeiam o documento: "Conta da mesa" e "Entregas e retiradas", nunca `bill` e `shipment` — o operador não sabe que o `DispatchedOrderOnly` existe, e não precisa saber.

### 4. A ponte com o cadastro

`renderer/services/printerGeometry.ts` (alterado, se necessário): os três acompanham os da área imprimível na leitura e na escrita do cadastro. **Não** entram nas preferências locais de geometria — a fonte não é geometria de papel (RN-05).

### 5. A frase na tela de configuração

`renderer/components/printer-settings/` (alterado): a seção da fonte passa a dizer que uma impressora com fonte própria ignora este valor. É o que fecha a RN-01.

## Testes

- o conjunto compartilhado devolve os mesmos valores para as duas telas (o teste que protege o refactor da mudança 1)
- impressora sem fonte própria mostra o estado de herança, com o número da loja
- escolher 18 no geral monta o `PUT` com `font_size_px: 18`
- com o geral escolhido, os dois de tipo aparecem; sem ele, não
- escolher 20 na conta monta o `PUT` com `bill_font_size_px: 20` e `shipment_font_size_px: null`
- limpar o geral monta o `PUT` com os três `null`
- salvar outro campo mantém os três no payload — o caso da RN-03
- os rótulos nomeiam os documentos, não os grupos técnicos
- a tela de configuração mostra a frase da RN-01
- nada em `resolvePrintGeometry` mudou — um teste de arquitetura, ou um grep no review

O molde dos testes de componente e de serviço é o que a #109 deixou em `src/renderer/**/__tests__/`.

### Integração / sanity

- `npm run lint` (escreve no working tree: rodar antes de conferir o `git status`)
- `npm run test`
- `npx tsc -p tsconfig.build.json --noEmit --incremental false`
- app rodando, nas duas telas

## Critérios de aceitação

- [ ] A tela oferece os três, no conjunto de 12 a 24, com rótulo em px
- [ ] Sem escolha no geral, mostra que herda da loja e qual é o valor, e esconde os de tipo
- [ ] Tipo sem escolha diz que segue o geral daquela impressora
- [ ] 18 no geral e 20 na conta vão no `PUT` e voltam na reabertura
- [ ] Limpar um deles manda `null` só naquele
- [ ] Salvar outro campo não apaga nenhum dos três
- [ ] Os rótulos nomeiam a conta da mesa e as entregas e retiradas
- [ ] A tela de configuração diz que a da impressora vence
- [ ] O conjunto é lido de um lugar só pelas duas telas
- [ ] Nada no caminho de impressão mudou
- [ ] `lint`, `test` e type-check limpos

## Fora de escopo

- A fonte da loja (só ganha a frase)
- Família de fonte, margem, modelo e cópias
- O caminho de impressão (RN-05)
- A tela do painel — [delivery-admin#1413](https://github.com/sgrande-delivery/delivery-admin/issues/1413)

## Branch

`feat/119-printer-font-size`, cortada da base que o `/execute` confirmar. Um commit para esta task.
