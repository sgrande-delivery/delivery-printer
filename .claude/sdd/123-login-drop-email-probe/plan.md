# Plan — O login deixa de sondar o e-mail na API

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#123](https://github.com/sgrande-delivery/delivery-printer/issues/123)
**Branch de trabalho:** `feat/123-login-drop-email-probe`: uma por spec, com todas as tasks em sequência, um commit por task e um PR no fim. O `/execute` completa com a base e a data. **Base sugerida: `origin/master`** — ela já contém o redesenho da #42 (commit `fd4bca3`), que é o ponto de partida desta spec

## Abordagem técnica

A mudança é uma **subtração**, e o caminho que sobra já existe inteiro. Hoje:

```
etapa 1 ──checkEmail(email)──▶ GET /user/show/{email} ──▶ { name } ──▶ setName + setStep('password')
                                        │
                                        └─ 401 ──▶ 'E-mail não encontrado'

etapa 2 ──login(email, password)──▶ POST /login ──▶ sessão  |  401 ──▶ 'Usuário ou senha incorretos'
```

Depois:

```
etapa 1 ──▶ setStep('password')                       (local, síncrono, sem rede)

etapa 2 ──login(email, password)──▶ POST /login ──▶ sessão  |  401 ──▶ 'Usuário ou senha incorretos'
```

A etapa 2 **não muda em nada**: o `login` do provider (`src/renderer/providers/auth.tsx:92-105`) já é o único ponto que decide sessão, já traduz 401 numa mensagem que não distingue usuário de senha, e já é o caminho por onde todo login passa. Por isso a remoção não precisa de substituto: o servidor continua decidindo, como o precedente do `delivery-client` mediu.

O que muda em código é pequeno e concentrado em três arquivos de tela mais o provider:

| Arquivo | O que muda |
|---|---|
| `src/renderer/providers/auth.tsx` | `checkEmail` sai da interface (`:30`), da implementação (`:107-118`), do objeto de valor (`:152`) e das deps do `useMemo` (`:167`) |
| `src/renderer/components/login/Login.tsx` | o ramo `step === 'email'` do `handleSubmit` (`:33-48`) vira avanço local; o estado `name` (`:14`) sai, e com ele a prop do `PasswordStep` (`:89`) |
| `src/renderer/components/login/PasswordStep.tsx` | `name` sai da interface (`:11`) e do corpo (`:30`); o título colapsa no `'Olá'` (`:41`); o comentário da RN-12 (`:38`) sai com o nome, porque perde o assunto |
| `src/renderer/components/login/__tests__/Login.test.tsx` | o mock de `checkEmail` (`:22`, `:50`) sai, o teste do e-mail desconhecido (`:112-121`) é removido, o helper `goToPassword` (`:39-45`) deixa de esperar, e a saudação esperada passa a ser `'Olá'` (`:68`) |

**O `UsernameStep.tsx` não muda.** Ele não conhece o `checkEmail`: recebe `email`, `handleChange` e `loading`, e a validação que faz é a do formulário (`type="email"`, `required`, `:24-25`), que continua valendo (spec, RN-03). É um bom indicador de que a sonda nunca pertenceu à etapa — ela pertencia ao `handleSubmit`.

## Decisões arquiteturais

- **A remoção é no provider, não na tela.** Tirar só a chamada do `Login.tsx` e deixar o `checkEmail` exposto no contexto manteria a rota viva por um chamador futuro e deixaria a `delivery-api` sem poder remover nada. O contrato diz "`checkEmail` sai do provider e da interface", e é a interface que impede a volta.
- **Prop e estado saem, não viram opcionais** (spec, RN-08). `name?: string` que nada preenche é o convite para alguém procurar uma rota que o encha.
- **O título da etapa 2 colapsa no ramo que já existe** (decisão pendente 1). ``title={name ? `Olá, ${name}` : 'Olá'}`` (`PasswordStep.tsx:41`) já tem o caso sem nome escrito e testado pelo próprio autor da #42 — usar esse ramo é a menor mudança possível de interface, e não reabre o desenho (spec, RN-07).
- **A prova do requisito é a ausência de `await`.** O teste novo pede a etapa 2 com `getByText` **imediatamente** após o clique, sem `findBy`/`waitFor`: com qualquer promessa no caminho, o React não teria recomposto ainda e o teste falharia. É a asserção que mata a mutação de reintroduzir uma requisição ali — "não faz requisição" medido por mecanismo, não por confiança no mock.
- **Uma task só, e isso é consequência do repo, não comodidade.** Ver "Ordem de execução".

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | A etapa 1 do login passa a ser local, e o `checkEmail` sai do provider | [#124](https://github.com/sgrande-delivery/delivery-printer/issues/124) | [124-first-step-local-no-probe.md](./tasks/124-first-step-local-no-probe.md) | — | pendente |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

Uma task, e a quebra em duas foi considerada e **recusada por uma razão do repo**: quebrar em "01 — o provider" e "02 — a tela" produziria um primeiro commit que **não compila**, porque o `Login.tsx:37` chama `auth.checkEmail` e o `tsconfig.web.json` cobraria a propriedade que deixou de existir na interface. O CLAUDE.md é explícito sobre o porquê isso não é aceitável aqui: *"`master` publica […] cada commit da spec tem de compilar e passar sozinho"*. A remoção da interface e a da chamada são **o mesmo instante**, então são o mesmo commit.

## Dependências de outros repos

**Implementar contra o contrato, sem esperar a outra ponta** (CLAUDE.md, "Contrato cross-repo não bloqueia implementação"): esta task não fica bloqueada porque a rota ainda está no ar, e não se troca a remoção por flag, mock ou TODO. Motivo real para parar seria as specs **divergirem** no contrato — e o contrato está transcrito, nas mesmas palavras, na seção "O contrato (idêntico nas três specs)" da [spec.md](./spec.md).

### `sgrande-delivery/delivery-api` — spec própria lá, aberta em paralelo

- Remove `GET api/admin/user/show/{email}`, cujo middleware medido em 2026-12-02 é `['assign.guard:admin', 'throttle:20,1']`, **sem `admin.jwt.auth`** — é essa ausência que faz dela um oráculo de enumeração.
- **A remoção de lá sai depois da promoção desta versão aqui** (spec, RN-05). Enquanto houver PDV na versão antiga, a rota tem de continuar no ar.

### `sgrande-delivery/delivery-admin` — spec própria lá, aberta em paralelo

- A mesma remoção no painel. Nada do painel é consumido por este app, então as duas pontas de cliente são independentes entre si; as duas são, cada uma, anteriores à remoção na API.

### A ordem completa, que é o que quebra produção se for invertida

1. **este app** (`delivery-printer`) e o **`delivery-admin`** sobem com a etapa 1 local;
2. a adoção da versão nova acontece nos PDVs — e **não é imediata**: a atualização chega quando o operador fecha o app **pela bandeja** (`.claude/rules/autoupdate.md`), e pode levar dias;
3. só então a `delivery-api` remove a rota.

Inverter 1 e 3 dá **404 na etapa 1** para todo PDV que ainda não atualizou, e o `catch` do `checkEmail` só traduz 401: o login da impressora para, em equipamento de loja em operação. O relatório do `/ship-release` tem de carregar essa ordem.

## Verificação da entrega

Além de `npm run typecheck`, `npm run lint` e `npm test` no baseline do CLAUDE.md (0 erro; o aviso de `Login.tsx:23` segue sendo o único):

- **Na aba de rede do devtools, em dev:** digitar e-mail, avançar, e conferir que **nenhuma requisição** parte nessa transição. É o requisito inteiro desta spec, e é a única verificação que o teste automatizado não faz de forma direta.
- **Com um e-mail que não existe:** avançar, digitar qualquer senha, e conferir que a mensagem é `'Usuário ou senha incorretos'` — a mesma de senha errada (spec, RN-02).
- **Com credencial correta:** o login entra, o restaurante carrega e a sidebar mostra a loja, como hoje (spec, RN-06).
- **`grep -rn "user/show\|checkEmail\|E-mail não encontrado" src/` vazio** — é o censo que prova que não sobrou chamador, e o `grep` é por arquivo do repo inteiro, não pelo escopo da task.
- **Não encosta em empacotamento nem no autoupdate**, então não há asar para abrir. O que o relatório do ship tem de dizer é a **ordem de deploy** (spec, RN-05) e que a rota da `delivery-api` precisa continuar no ar até a adoção da versão.

## Aprendizados que valem para as próximas tasks

- **O estado da issue não é o estado do código.** A #42 estava `OPEN` no GitHub e **mergeada em `origin/master`**: o PR da feature #38 foi contra `feature/api-v2-and-redesign`, e `Closes` só é honrado quando a base do PR é a branch default. Antes de declarar dependência de ordem com outra task, medir com `git merge-base --is-ancestor <branch> origin/master` e procurar o commit — não ler o estado da issue.
