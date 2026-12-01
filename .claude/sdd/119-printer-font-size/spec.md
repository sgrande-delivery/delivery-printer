# Spec — Tamanho da fonte por impressora e por tipo de documento na tela de impressoras

**Status:** rascunho
**Criada em:** 2026-12-01
**Escopo:** cross-repo
**Issue:** [#119](https://github.com/sgrande-delivery/delivery-printer/issues/119)

## Contexto

O app do PDV já edita o tamanho da fonte — mas o **da loja**. `src/renderer/components/printer-settings/printerSettingsModel.ts` tem `font_size` num conjunto fechado de 12 a 24 px, gravado pelo `PUT /printerSettings`, e o comentário do `CLOSED_SETS` explica por que o conjunto é fechado: *"a `delivery-api` não valida nada no `PUT /printerSettings` (sem `FormRequest`; o caso de uso grava as chaves que chegarem), então estes conjuntos são a única guarda contra fonte 0 (comprovante em branco) e 0 cópias (sem comprovante)"*.

O que falta é a fonte **por impressora**, ao lado da área imprimível que a feature #109 pôs na tela de impressoras (`src/renderer/components/printers/`, com o `UpdatePrinterPayload` de `src/renderer/services/printers.ts:25`). A loja com uma bobina de 58 na cozinha e uma de 80 no balcão já configura largura útil por impressora; a fonte continua sendo uma só para as duas, e a que cabe em 80 mm estoura em 58.

E falta um segundo corte, que é o que o pedido acrescentou: **nem todo documento daquela impressora quer o mesmo corpo**. A conta da mesa é lida pelo cliente, sentado, e quer letra grande; o comprovante de saída — entrega e retirada — é etiqueta de conferência, e letra grande ali gasta bobina e corta informação.

A `delivery-api` passa a guardar três tamanhos por impressora ([delivery-api#1964](https://github.com/sgrande-delivery/delivery-api/issues/1964)) — geral, conta e saída —, com a resolução "tipo, depois impressora, depois loja, depois 14 px". Esta spec é a entrada disso no PDV.

## Objetivo

Na tela de impressoras do PDV, o operador escolhe o tamanho da fonte daquela impressora, ou deixa herdar o da loja sabendo pela tela que é isso que acontece.

## Requisitos funcionais

- **RF-01** — a tela de impressoras oferece o tamanho da fonte **geral** daquela impressora
- **RF-02** — oferece também um tamanho para a **conta** e outro para os **comprovantes de saída**, cada um opcional
- **RF-02b** — não escolher o geral é "herda da loja"; não escolher um tipo é "segue o geral desta impressora" — e a tela diz qual dos dois
- **RF-03** — salvar grava o valor na impressora pelo `PUT` do cadastro
- **RF-04** — limpar a escolha volta a herdar
- **RF-05** — a tela reabre com o valor gravado
- **RF-06** — salvar outro campo da impressora **não** apaga a fonte
- **RF-07** — a tela de configuração passa a dizer que a fonte da impressora vence a da loja

## Regras de negócio

- **RN-01 — o ajuste passa a existir em duas telas deste app, e isso é o maior risco da frente.** A tela de configuração continua com a fonte **da loja**; a de impressoras passa a ter a **da impressora**, que vence. Sem dizer isso nas duas, o operador muda a da configuração, o papel não muda, e o chamado que chega é "o app não salva" — não "a fonte está errada".
- **RN-02 — o conjunto fechado continua sendo a forma certa de oferecer.** Para a fonte da loja ele é a **única** guarda, porque a rota não valida; para a da impressora a API valida de 8 a 32, e o conjunto deixa de ser a única defesa — mas segue sendo o que impede o operador de digitar um número que ninguém conferiu no papel. O mesmo conjunto de 12 a 24, para as duas telas falarem a mesma língua.
- **RN-03 — o `PUT` manda o registro inteiro, então o campo entra no payload tipado.** `UpdatePrinterPayload` (`services/printers.ts:25`) é o que o app envia; campo que não está nele é campo que o salvamento de qualquer outro apaga na API. Os dois campos da área imprimível entraram ali como **obrigatórios** na #109, e o comentário deles registra que `null` explícito é "automática" e que **zero não é desligado**. A fonte segue a mesma regra: `null` é "herda", zero não existe.
- **RN-04 — a atualização do app só chega ao PDV quando o operador fecha pela bandeja.** É a regra que a #109 pagou, e ela decide a ordem de deploy: a API **primeiro**, sempre. Uma versão do app que mande `font_size_px` para uma API sem a coluna faz o operador escolher, ver "salvo" e o papel não mudar — exatamente o sintoma que a RN-01 tenta evitar na tela, chegando pela porta do deploy.
- **RN-05 — o app não decide fonte nenhuma na impressão.** O HTML do comprovante chega pronto da API, com o `font-size` já resolvido. Esta frente é só **configuração**: nada em `resolvePrintGeometry` ou no caminho de impressão muda. Se alguém precisar mexer ali, a premissa desta spec está errada e é hora de parar.

## Fora do escopo

- A fonte **da loja**, na tela de configuração: continua onde está, ganhando só a frase da RN-01
- Família de fonte, margem, modelo de documento e cópias por impressora
- Qualquer coisa no caminho de impressão (RN-05)
- A tela do painel: é a [delivery-admin#1413](https://github.com/sgrande-delivery/delivery-admin/issues/1413)

## Contrato consumido

```
GET  /printers        → cada item leva os três, `number | null`:
                        font_size_px, bill_font_size_px, shipment_font_size_px
PUT  /printers/{id}   → aceita os três, `integer | null`, de 8 a 32
       null explícito → volta a herdar o nível acima

no papel, por documento (resolvido na API, não aqui):
  conta da mesa        → bill_font_size_px → font_size_px → loja → 14
  entrega e retirada   → shipment_font_size_px → font_size_px → loja → 14
  pedido, caixa, teste → font_size_px → loja → 14
```

## Critérios de aceitação

- [ ] A tela oferece os três, no conjunto de 12 a 24
- [ ] Sem escolha no geral, a tela diz que herda da loja
- [ ] Tipo sem escolha diz que segue o geral daquela impressora
- [ ] Escolher 18 no geral e 20 na conta grava os dois, e a tela reabre com eles
- [ ] Limpar um deles volta a herdar só aquele
- [ ] Salvar só o nome da impressora não apaga nenhum dos três
- [ ] Os rótulos nomeiam a conta da mesa e as entregas e retiradas, não os grupos técnicos
- [ ] A tela de configuração diz que a da impressora vence
- [ ] Nada em `resolvePrintGeometry` nem no caminho de impressão mudou
- [ ] `npm run lint`, `npm run test` e o type-check limpos
- [ ] Conferido com o app rodando, nas duas telas

## Decisões pendentes

| # | Tema | Recomendação default |
|---|------|----------------------|
| 1 | Onde os campos entram | **Na mesma seção da área imprimível**, na tela de impressoras, abaixo dela. É onde o operador já vai quando o papel sai errado, e é o lugar em que a #109 pôs o ajuste por impressora. O geral primeiro; os dois de tipo abaixo dele, como exceção, e só quando o geral tem escolha própria |
| 2 | Forma do controle | **O `Stepper` com `step` 2, não o `OptionCardGroup`** — a recomendação anterior estava errada e foi corrigida na execução. O `OptionCardGroup` é o controle da tela de **configuração**; na tela de **impressoras**, o par `Switch` + `Stepper` é o que a seção de área imprimível já usa, e é nessa seção que o campo entra. `min` 12, `max` 24, `step` 2 produzem exatamente o conjunto fechado, então nada se perde — e dois controles diferentes para a mesma pergunta na mesma gaveta é o que faria o operador duvidar de qual vale |
| 3 | Mostrar o valor herdado quando não há escolha | **Sim** — o app já tem a configuração da loja carregada (`renderer/types/restaurant.ts`), então o número está na mão sem busca nova. É o que diferencia "herda 14" de "não sei o que vai sair" |
