# Plan — Pedido não fica parado quando a API falha ao entregar o comprovante

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#126](https://github.com/sgrande-delivery/delivery-printer/issues/126)
**Branch de trabalho:** `feat/126-printing-receipt-fetch-resilience`, cortada de `origin/master` (`40d5aa5`) em 2026-12-05

## Abordagem técnica

Tudo no **renderer**, num hook só (`src/renderer/hooks/usePrintingOrder.ts`) e num serviço novo. Nenhum canal IPC, evento de socket ou rota nova: a fila do main (`print-queue-worker.ts:225-280`) já deduplica por pedido + tipo e já distingue `event` de `scan`, e é nela que a garantia contra papel duplicado continua morando.

```
printOrder ─┐                                   ┌─ 404/408/425/429/5xx/rede ─▶ espera 2 s, 5 s, 15 s, 30 s ─┐
            ├─▶ print(key = uuid:layout) ─▶ GET ┤                                                         │
varredura ──┘     └─ já em curso? junta-se     └─ ok ─▶ enqueueReceipts(source) ─▶ fila ─▶ onJobPrinted ─▶ PATCH /printed
                                                  outro erro, ou tentativas esgotadas ─▶ log + aviso
```

- **`src/renderer/services/receiptFetch.ts` (novo):** `isTransientFetchError` (a tabela de status da RN-02/RN-03) e `fetchWithRetry`, que nunca rejeita — devolve `{ ok, value | error, attempts, aborted }` — e recebe um `AbortSignal` para o desmonte (RN-07). Fica fora do hook para ser testável sem React e sem socket.
- **`print` vira dois pedaços:** `fetchAndEnqueue` (busca com tentativas + enfileiramento, o corpo antigo) e `print`, que guarda a busca em curso num `Map` por `uuid:layout` (RN-04). O `source` da busca em curso é mutável, e um `event` que se junta a uma busca de `scan` o promove.
- **Varredura periódica:** o efeito de `isConnected` (`usePrintingOrder.ts:195-210` na base) passa a armar um `setInterval` de 90 s enquanto conectado, limpo no cleanup; a varredura em si ganha uma guarda (`useRef<boolean>`) contra sobreposição (RN-06).

## Decisões arquiteturais

- **Esperas de 2 s, 5 s, 15 s e 30 s (cinco tentativas, ~52 s no total).** O primeiro degrau é curto porque o caso medido — a API anunciando antes de gravar — se resolve em milissegundos, e 2 s já é folga larga. Os seguintes cobrem o que dura dezenas de segundos: restart de container no deploy, 502 do Nginx enquanto o upstream sobe. Passar de ~1 min já é queda, e aí quem recolhe o pedido é a varredura periódica, não a tentativa. Cinco tentativas e o teto de 30 s são os mesmos números da fila de impressão (`MAX_ATTEMPTS`, `BACKOFF_MAX_MS` em `.claude/rules/printing.md`), o que deixa o log de uma e de outra legível do mesmo jeito.
- **Varredura a cada 90 s.** Precisa ser maior que a janela de tentativas (~52 s), para que a varredura normalmente encontre o pedido depois que as tentativas do evento já acabaram em vez de se juntar a elas; e é o que mantém o pior caso abaixo de 2 min, contra os 10 e 45 min do incidente. 60 s dobraria a carga de `/orders/print/list` (SQL cru sobre `orders` + `order_status` + `order_printed`) por PDV ligado sem ganho que o operador perceba; 120 s deixaria o pedido preso perto de 2,5 min no pior caso. O `printer_ping` de 30 s é socket, não HTTP — não é termo de comparação para carga na API.
- **`setInterval` com guarda, não `setTimeout` encadeado.** A guarda é necessária de qualquer jeito, porque a varredura da reconexão pode cruzar com a do intervalo; com ela, o `setInterval` é o mais simples de limpar no cleanup.
- **Aviso único por pedido + layout só para a varredura** (RN-05): um `Set` em `useRef`, limpo quando a busca daquele pedido dá certo. Vive na memória de propósito — reabrir o app avisa de novo, o que é o comportamento certo para "o pedido continua preso".
- **O 401 não ganha tratamento novo.** O interceptor (`src/renderer/services/apiErrorInterceptor.ts`) já resolve sessão expirada; o hook só precisa não repetir.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | Busca do comprovante com nova tentativa e espera crescente em erro transitório | [#127](https://github.com/sgrande-delivery/delivery-printer/issues/127) | [127-receipt-fetch-retry.md](./tasks/127-receipt-fetch-retry.md) | — | executada |
| 02 | Varredura periódica de pedidos pendentes enquanto conectado | [#128](https://github.com/sgrande-delivery/delivery-printer/issues/128) | [128-periodic-pending-scan.md](./tasks/128-periodic-pending-scan.md) | 01 | executada |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

01 antes de 02: a varredura periódica sem a junção de buscas da 01 abriria uma segunda busca do mesmo pedido a cada 90 s enquanto as tentativas do evento estão em curso, e sem a nova tentativa ela seria só uma forma mais frequente de desistir.

## Dependências de outros repos

- **`delivery-api`:** a correção da causa raiz (emitir `printOrder` só depois de gravar o pedido) está em PR separado lá. As duas entregas são independentes: esta não exige nada novo da API, e a da API não exige nada deste app. Esta continua valendo depois da da API, para toda falha momentânea.
- A atualização chega quando o operador fecha o app pela bandeja (ver `CLAUDE.md`, "Condições de release"): até lá, a loja depende só da correção da API.

## Verificação da entrega

`npm run typecheck`, `npm run lint` e `npm test`. Os testes do hook usam relógio falso para as esperas e para o intervalo da varredura. Não há canal IPC nem empacotamento envolvidos. Verificação manual, se o revisor quiser: `npm run dev` contra uma API local com `print-created` devolvendo 404 nas primeiras chamadas, e o log do app (`Exportar logs`) mostrando as linhas `receipt fetch failed, retrying`.

## Aprendizados que valem para as próximas tasks

- **Teste de hook com relógio falso não usa `waitFor`.** O `waitFor` do Testing Library só reconhece o relógio falso do Jest; com `vi.useFakeTimers()` ele espera por um tempo que não anda. O padrão daqui é `act(async () => { await vi.advanceTimersByTimeAsync(ms) })` (helper `advance` em `usePrintingOrder.test.ts`), que avança o relógio e drena as promessas do caminho.
- **Toda repetição periódica precisa perguntar o que ela faz com o aviso.** A varredura a cada 90 s transformou dois avisos que eram raros (busca que falhou, marcação que falhou) em avisos a cada intervalo; os dois passaram a sair uma vez por pedido.
