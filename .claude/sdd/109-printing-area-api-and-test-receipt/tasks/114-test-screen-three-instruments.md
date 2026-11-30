# 05 — A tela de teste separa os três instrumentos

**Issue:** [#114](https://github.com/sgrande-delivery/delivery-printer/issues/114)
**Feature:** [Área imprimível na API e comprovante de teste pelo servidor](../spec.md) — issue #109
**Tipo:** feature
**Processo:** renderer
**Depende de:** 04 (#113)
**Status:** pendente

## Objetivo

Separar na interface os três instrumentos que, sem nome próprio, se chamariam todos "teste": o **comprovante de teste** (vem do servidor, com a configuração de impressão vigente), a **página de teste** (local, moldura fechada nos quatro lados) e a **página de medição** (local, régua sobre a bobina inteira). Cada um com o texto do que responde, para que o suporte possa guiar o operador por telefone sem ele apertar o errado.

## Contexto

- Cobre a **RF-07** e a **RN-10** da spec, e a **decisão pendente 5**: o app **também** imprime o comprovante de teste do servidor — é a mesma busca e a mesma fila da task 04, o operador no PDV tem o mesmo direito de conferir a configuração, e sem isso a tela fica com dois instrumentos locais e nenhum que mostre o comprovante de verdade.
- A tela está em `src/renderer/components/test-print/`, com o estado e os textos em `testPrintView.ts`: o rótulo do botão em `:33` (`'Imprimir página de teste'`) e as mensagens de estado em `:19-30`. **Lógica que decide texto sai do componente e vira função pura testável** (`.claude/rules/renderer-ui.md`) — foi o que permitiu testar por mutação sem timer, e é onde o novo também vai.
- **"Enviado", nunca "impresso"** (`:17-18` e `:26`): o enfileiramento resolve antes de sair papel, e só o papel confirma o resto. Vale igual para o comprovante de teste.
- A gaveta da tela Impressoras tem os botões **"Medir"** (`UsefulWidthSection.tsx:154`) e **"Imprimir teste"** (`:157`). Os nomes dos dois lugares precisam combinar depois desta task, senão o suporte diz "aperte Imprimir teste" e o operador aperta um instrumento diferente do que o suporte espera.
- A pré-visualização da tela desenha a página **local** e não desenha a escala (spec 95, "Fora do escopo"; spec 38, RN-09). O comprovante de teste **não tem pré-visualização** aqui: o HTML é do servidor, e desenhar uma aproximação seria prometer o que esta tela não pode garantir. Dizer isso no texto, não desenhar.
- A fonte única do texto da página local é `src/shared/testPrintContent.ts` — e existe teste que compara o HTML real com o DOM renderizado. Texto da página local **continua saindo de lá**; o texto *da tela* sobre o que cada instrumento responde é da tela.
- A tela é filha do único `ProtectedRoute`, dentro do `AppShell`, que é o dono dos hooks de socket e de impressão: **a tela não monta hook de socket** (`.claude/rules/renderer-ui.md`). A busca do comprovante de teste é HTTP, e isso ela pode fazer.
- Depende da task 04 (o `kind`, a busca e o filtro de dispositivo).

## Mudanças

### 1. Os três instrumentos, nomeados

`src/renderer/components/test-print/` (alterado): a tela passa a oferecer, para a impressora selecionada:

| Instrumento | O que responde | De onde vem |
|---|---|---|
| **Comprovante de teste** | "a configuração que escolhi está boa?" — fonte, modelo, margem | `GET /printers/{id}/test-print`, pela fila (task 04) |
| **Página de teste** | "a moldura fecha nos quatro lados?" | local, `buildTestPrintPage`, `purpose: 'check'` |
| **Página de medição** | "quantos milímetros esta cabeça imprime?" | local, `purpose: 'measure'` |

Cada um com uma frase do que responde, não só o rótulo. O comprovante de teste em primeiro lugar: é o que o lojista quer ver, e os outros dois são diagnóstico.

### 2. Os textos e o estado, nas funções puras

`src/renderer/components/test-print/testPrintView.ts` (alterado):

- O `TestStatus` (`:6`) passa a saber **qual** instrumento está sendo enviado, para a mensagem dizer o nome certo ("Enviando o comprovante de teste para …").
- `buttonLabel` (`:32`) deixa de ser um rótulo só.
- As mensagens continuam dizendo "Enviado às hh:mm. Confira se a página saiu." — ajustando "página"/"comprovante" conforme o instrumento.
- O caso novo que só o comprovante de teste tem: **a impressora selecionada não casa dispositivo nesta máquina**. A página local já é enviável nesse estado de propósito (`isMissing`, `:44-46`: "testar é como o operador descobre"), mas o comprovante de teste vai pela regra da task 04 e **não sai** sem dispositivo. O texto tem de dizer isso **antes** de o operador apertar, em vez de deixar o botão enviar e nada acontecer.

### 3. Os nomes alinhados na gaveta

`src/renderer/components/printers/UsefulWidthSection.tsx` (alterado): os rótulos "Medir" e "Imprimir teste" (`:154` e `:157`) passam a usar os mesmos nomes da tela de teste ("Medir" continua; "Imprimir teste" vira o nome do instrumento local que ele de fato imprime).

## Testes

### `src/renderer/components/test-print/__tests__/testPrintView.test.ts` (atualizado)

- A mensagem de envio nomeia o instrumento escolhido.
- O rótulo do botão de cada instrumento.
- Impressora sem dispositivo casado: o comprovante de teste é anunciado como indisponível, e a página de teste e a de medição continuam enviáveis.

### `src/renderer/components/test-print/__tests__/TestPrint.test.tsx` (atualizado)

- Os três instrumentos aparecem com nomes distintos, e nenhum deles é só "Teste".
- Cada botão dispara o caminho certo: os dois locais pelo `window.electron.printTest` (com `purpose` `check`/`measure`), o do servidor pela busca da task 04.
- A pré-visualização continua sendo a da página local, e o comprovante de teste não desenha pré-visualização.
- CSS Modules: asserção de presença por elemento contra `styles.<chave>` nos elementos que carregam layout — chave errada não dá erro, `cx(styles.errada)` some calado.

### Integração / sanity

- Ícone novo, se houver, entra na união `IconName` **e** na lista que gera o recorte da fonte (senão aparece como texto).
- `npm run typecheck`, `npm test` e `npm run lint` sem erro novo (baseline: 0 erros, 1 aviso em `Login.tsx:23`).

## Critérios de aceitação

- [ ] A tela `/print-test` mostra os três instrumentos com nomes distintos e uma frase do que cada um responde
- [ ] O comprovante de teste sai com a configuração de impressão vigente, pela fila, e aparece no Histórico com o rótulo da task 04
- [ ] Impressora selecionada sem dispositivo casado nesta máquina: a tela diz, **antes** do clique, que o comprovante de teste não sai aqui, e os dois instrumentos locais continuam disponíveis
- [ ] Nenhuma mensagem diz "impresso" quando o que houve foi enfileiramento
- [ ] Os nomes dos botões da gaveta de impressoras combinam com os da tela de teste
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando
- [ ] `npm run lint` sem erro novo

## Fora de escopo

- **Pré-visualização do comprovante de teste.** O HTML é do servidor; desenhar aproximação seria prometer o que a tela não garante.
- **Mudar a régua, a escala de 5 mm ou o conteúdo da página local** (`src/shared/testPrintContent.ts`). Spec 89, e a fonte única continua lá.
- **Remover as páginas locais** (spec, RN-09).
- **Redesenhar a tela.** O desenho congelado da spec 38 é a referência de medida, cor e ordem; aqui se acrescenta instrumento e texto.
- **Tela ou rota nova.** Os três instrumentos moram na `/print-test` que já existe.

## Branch

`feat/109-printing-area-api-and-test-receipt`, a branch da spec, com um commit por task. Base sugerida: `origin/master`.
