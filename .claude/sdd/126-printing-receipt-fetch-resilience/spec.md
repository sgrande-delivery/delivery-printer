# Spec — Pedido não fica parado quando a API falha ao entregar o comprovante

**Status:** rascunho
**Criada em:** 2026-12-05
**Escopo:** renderer
**Issue:** [#126](https://github.com/sgrande-delivery/delivery-printer/issues/126)

## Contexto

O printer é quem aprova o pedido: recebe `printOrder` no `/order`, pede o HTML em `GET orders/{uuid}/print-created`, entrega à fila durável e, quando o main avisa que imprimiu, chama `PATCH /orders/{uuid}/printed` — é essa marcação que leva o pedido de `o` para `a` na `delivery-api`. Hoje, se o `GET` do comprovante falha, `print` (`src/renderer/hooks/usePrintingOrder.ts:66-80`) loga, avisa o operador e **desiste**. O único caminho que recolhe o pedido depois disso é a varredura `GET /orders/print/list` (`:195-210`), e ela só roda quando `isConnected` muda — ou seja, quando o socket `/order` cai e volta.

Em **04/12/2026** a `delivery-api` respondeu **404** ao `print-created` porque emitiu o `printOrder` antes de terminar de gravar o pedido (corrida corrigida em PR separado na `delivery-api`). Na **Pizzaria Dom Rafael** os pedidos **#89** e **#203** ficaram **45 e 10 minutos** parados em "aguardando aprovação" até alguém aprová-los à mão: o socket não caiu, então nenhuma varredura os recolheu, e o aviso na tela foi lido (quando foi) como "falhou a impressão", não como "o pedido está preso".

A causa raiz é da API, mas o printer não pode depender de a API nunca falhar por alguns segundos: deploy, restart de container, 502 do Nginx e a própria corrida acima são falhas momentâneas, e o custo de cada uma hoje é um pedido parado sem prazo.

## Objetivo

Falha momentânea da API ao entregar o comprovante deixa de prender pedido: o printer tenta de novo sozinho, com espera crescente, e só avisa o operador quando as tentativas acabam; e, enquanto conectado, ele procura periodicamente os pedidos que a API ainda considera não impressos, de modo que nenhum fique parado além de alguns minutos mesmo quando todas as tentativas falharam.

## Requisitos funcionais

- **RF-01** — A busca do comprovante de pedido (`print-created` e `print-dispatched`) é repetida com espera crescente quando o erro é transitório: HTTP 404, 408, 425, 429, 5xx, e erro sem resposta (rede, timeout).
- **RF-02** — Erro não transitório (401, 403 e os demais 4xx, ou erro que não é de HTTP) não se repete: segue direto para o aviso, como hoje.
- **RF-03** — O operador só é avisado quando as tentativas acabam; cada tentativa falha vai para o log com pedido, layout, número da tentativa e a espera até a próxima.
- **RF-04** — O mesmo pedido + layout que chega de novo durante as tentativas (pelo evento ou pela varredura) junta-se à busca em curso: uma busca, um enfileiramento.
- **RF-05** — Enquanto o socket `/order` está conectado, a varredura de `/orders/print/list` roda periodicamente, além da que já roda na reconexão.
- **RF-06** — Duas varreduras nunca correm ao mesmo tempo, e o timer para ao desconectar e ao desmontar.

## Regras de negócio

- **RN-01** — **Repetir a busca é seguro; repetir a impressão não.** O `GET` do comprovante não tem efeito colateral na API, por isso pode tentar de novo quantas vezes for útil. O que não pode duplicar é o papel, e quem garante isso continua sendo a deduplicação da fila por pedido + tipo (`print-queue-worker.ts`, `enqueue`) e a marcação idempotente (spec 15, RN-03). Esta spec não cria controle local de "já imprimi" (spec 1, RN-02).
- **RN-02** — **404 é transitório aqui, e de propósito.** Para estas rotas, 404 significa "a API anunciou um pedido que ainda não consegue ler" — foi exatamente o incidente. Um pedido que de fato não existe gasta cinco tentativas (~52 s) e termina no mesmo aviso de hoje; o custo é baixo e o benefício é o caso real.
- **RN-03** — **401 não se repete aqui.** O `apiErrorInterceptor` já renova a sessão expirada e repete a chamada, ou manda para o login; o que chega ao hook como 401 é sessão recusada, e repetir não muda a resposta (spec 1, RN-04: não autenticado e sem servidor são estados diferentes).
- **RN-04** — **Uma busca por pedido + layout de cada vez.** O mesmo pedido chega pelo `printOrder` e pela varredura (`.claude/rules/printing.md`, "Reentrância"), e com tentativas que duram até ~52 s a janela em que os dois caminhos se cruzam deixou de ser rara. A segunda chegada espera a primeira em vez de abrir outra busca. Se quem chega é um **evento** e a busca em curso é da **varredura**, o enfileiramento sai como `event`: o `source` é o que separa "a rede oscilou" de "alguém apertou Imprimir", e a fila só deixa o `event` passar por cima de um irmão já impresso.
- **RN-05** — **Aviso ao operador é sobre o que ele pode resolver** (spec 11, RN-03). Tentativa intermediária é log, não tela. E a falha do mesmo pedido descoberta de novo pela varredura periódica avisa **uma vez** por sessão do app: sem isso, um pedido com comprovante quebrado na API repetiria o mesmo aviso a cada varredura e treinaria o operador a ignorar a tela. Evento do painel sempre avisa — é alguém pedindo agora. O mesmo vale para a falha da **marcação** (`PATCH /printed`), que a varredura periódica passa a repetir a cada intervalo: o aviso, que já diz que ela será tentada de novo, sai uma vez por pedido.
- **RN-06** — **Varredura nunca sobrepõe varredura.** A que chega com outra em curso é pulada e registrada no log; a seguinte roda no próximo intervalo. Duas varreduras simultâneas não duplicariam papel (RN-01, RN-04), mas dobrariam a carga na API exatamente quando ela está lenta.
- **RN-07** — **Logout interrompe as tentativas sem avisar ninguém.** Desmontar o hook aborta as esperas: sem sessão, a próxima tentativa só daria 401, e o aviso não teria a quem servir.

## Fora do escopo

- **A causa raiz** — o `printOrder` emitido antes de o pedido estar gravado — é corrigida na `delivery-api`, em PR separado.
- **O comprovante de teste do painel** (`printTestReceipt`) continua sem nova tentativa: é o suporte olhando para a impressora, e ele pede de novo.
- **Mesa** (`usePrintingBoard`) não muda: não passa pela aprovação de pedido.
- **A varredura continua pedindo só `print-created`** (spec 15 já registrou que `print-dispatched` não tem varredura); mudar isso é decisão de produto à parte.
- **O texto do aviso** não muda.

## Critérios de aceitação

- [ ] `print-created` respondendo 404 e depois 200: o comprovante é enfileirado uma vez, e o pedido marcado uma vez quando imprime.
- [ ] Com a API respondendo 5xx sempre: cinco tentativas, um aviso ao operador no fim, nada enfileirado.
- [ ] 401: uma tentativa só.
- [ ] Evento e varredura do mesmo pedido durante as tentativas: uma busca e um enfileiramento.
- [ ] Conectado, a varredura roda de novo a cada intervalo; com uma em curso, a seguinte é pulada; desconectado ou desmontado, para.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes.
