# Spec — O login deixa de sondar o e-mail na API

**Status:** rascunho
**Criada em:** 2026-12-02
**Escopo:** renderer, cross-repo (`delivery-api`, `delivery-admin`)
**Issue:** [#123](https://github.com/sgrande-delivery/delivery-printer/issues/123)

## Contexto

O login deste app tem duas etapas, e a primeira existe para fazer **uma pergunta ao servidor**: o `checkEmail` do provider (`src/renderer/providers/auth.tsx:107-118`) chama `GET /user/show/{email}` e traduz **401** em `'E-mail não encontrado'`. O retorno é usado para duas coisas na tela: avançar para a etapa da senha e guardar o **nome** do usuário, que a etapa 2 mostra na saudação (`src/renderer/components/login/Login.tsx:37-42`, `PasswordStep.tsx:30` e `:41`).

Essa rota da `delivery-api` responde **sem autenticação**: o middleware dela é só `['assign.guard:admin', 'throttle:20,1']`, **sem o `admin.jwt.auth`** (medido em 2026-12-02). Qualquer um, sem sessão nenhuma, descobre se um e-mail tem conta de admin na plataforma — um **oráculo de enumeração**, limitado apenas pelo throttle de 20 por minuto. Não é uma falha deste app, mas é este app o último cliente dela, e é por aqui que o corte começa.

**O `delivery-client` já fez exatamente essa remoção**, no login social, e deixou a justificativa escrita no docblock do `socialLogin` (`delivery-client`, `src/providers/AuthProvider.tsx:234-256`). O raciocínio de lá vale inteiro aqui, e é o precedente desta spec:

> O v1 chamava `GET /user/show/{emailOrPhone}` antes do login social e decidia cadastro-vs-login pelo 401 — rota pública […] que responde 401 para quem não existe: **um oráculo de enumeração de e-mail e de telefone, disponível a qualquer um** sem passar por rede social nenhuma.
>
> **Quem decide é o servidor, e ele já decide** […] Então "conta não existe → vai para `/cadastro`" continua valendo, **com uma requisição a menos e sem a sonda**.

A medição de lá é a mesma daqui: o `POST /login` já decide sozinho, e já responde 401 para credencial recusada (`auth.tsx:99-100`, que traduz em `'Usuário ou senha incorretos'`). A sonda era **uma requisição a mais** cuja única função exclusiva era distinguir "esse e-mail não existe" de "essa senha está errada" — e essa distinção *é* o vazamento.

**O redesenho do login já entrou, e não está em disputa com esta spec.** A task [#42](https://github.com/sgrande-delivery/delivery-printer/issues/42) da feature [#38](https://github.com/sgrande-delivery/delivery-printer/issues/38) está **executada e mergeada em `origin/master`** (commit `fd4bca3`, "feat(ui): redesign the login in two steps, with the logo in the package (#42)"; as 12 tasks da #38 estão `shipped` e a `feat/38-ui-redesign-shell-and-screens` é ancestral de `origin/master`). A issue #42 continua **aberta** no GitHub porque o PR da #38 foi contra `feature/api-v2-and-redesign`, e `Closes` só é honrado quando a base é a branch default — o estado da issue não é o estado do código. Então o painel de marca, o rótulo de etapa, o chip de voltar e o realce `focus-within` **já são o que está no ar**, e esta spec parte deles. O chip mostra **o e-mail** (`PasswordStep.tsx:36`), não o nome: o desenho **não depende** do que a sonda devolve, e as duas mudanças convergem.

## Objetivo

A etapa 1 do login passa a ser **local**: coleta o e-mail e avança, sem requisição. As duas etapas ficam, o desenho fica, e o que sai é a pergunta pública "esse e-mail existe?" — com ela, o oráculo de enumeração deste cliente e a última dependência deste app na rota `GET /user/show/{email}`, que a `delivery-api` pode então remover.

## O contrato (idêntico nas três specs)

Este bloco é o contrato, escrito nas palavras em que foi decidido, e é o mesmo nas specs do `delivery-api` e do `delivery-admin`:

- A API **remove** `GET api/admin/user/show/{email}`
- Este app **mantém as duas etapas**, mas a etapa 1 passa a ser local: coleta o e-mail e avança, **sem requisição**
- A etapa 2 continua `auth.login(email, password)`; e-mail inexistente agora cai no **mesmo 401** de senha errada, e é esse o ponto — deixa de existir resposta que distinga "não existe" de "senha errada"
- O **nome do usuário deixa de aparecer** na etapa da senha, por decisão explícita do dev
- Some o caminho de erro "E-mail não encontrado", e os testes que o cobrem mudam
- `checkEmail` sai do provider e da interface

**Ordem de deploy: este app entra primeiro, a API depois.** Ver RN-05, que é a regra que protege produção.

## Requisitos funcionais

- **RF-01** — A etapa 1 coleta o e-mail e avança para a etapa da senha **sem nenhuma requisição**. O avanço é síncrono: não há promessa a esperar, nem estado de carregando nessa transição.
- **RF-02** — A etapa 2 continua chamando `auth.login(email, password)`, e credencial recusada continua sendo mostrada pelo `useMessaging()`, com o mesmo texto de hoje (`'Usuário ou senha incorretos'`).
- **RF-03** — `checkEmail` sai da **interface** do contexto (`auth.tsx:30`), da **implementação** (`:107-118`), do **objeto de valor** (`:152`) e das **dependências** do `useMemo` (`:167`). Nenhum rastro de `/user/show` sobra no `src/`.
- **RF-04** — A etapa da senha **não mostra nome de usuário**: o título do `StepHeader` passa a não depender de dado vindo do servidor, e o `name` sai do estado da tela e das props do passo.
- **RF-05** — O chip de voltar continua mostrando **o e-mail digitado** e continua devolvendo à etapa 1 **com o endereço preenchido** (comportamento da #42, que não se altera).
- **RF-06** — O caminho de erro `'E-mail não encontrado'` deixa de existir — nem mensagem, nem verificação local que o imite.

## Regras de negócio

- **RN-01** — **As duas etapas ficam; o que sai é a requisição.** A decisão do dev, literal: *"o login pode ser por etapas, mas simplesmente colhe o email e depois solicita a senha"*. *Por quê:* as etapas não existem por causa da validação — existem porque o desenho da task #42 as tem, com rótulo "Passo 1 de 2", chip de voltar e dois cabeçalhos. Colapsar em um formulário único seria desfazer trabalho que já está em `master`, numa spec que não é de interface.
- **RN-02** — **E-mail inexistente passa a cair no mesmo 401 de senha errada, e isso é o objetivo, não um efeito colateral.** O `login` do provider já traduz 401 em `'Usuário ou senha incorretos'` (`auth.tsx:99-100`), mensagem que de propósito não diz qual dos dois está errado. *Por quê:* resposta que distingue "não existe" de "senha errada" **é** o oráculo. Qualquer tentativa de preservar a mensagem "E-mail não encontrado" — na API, por outra rota, ou por heurística no cliente — recria a vulnerabilidade com outro nome.
- **RN-03** — **O que valida o campo da etapa 1 é o formulário, não o servidor.** Continuam valendo o `type="email"` e o `required` do campo (`UsernameStep.tsx:24-25`), que é validação de **forma**. *Por quê:* verificar **existência** exige servidor, e é exatamente essa pergunta que está sendo removida; validação local que tente adivinhar existência (lista, domínio conhecido, cache) é o oráculo de volta, pior e em cópia.
- **RN-04** — **O nome do usuário deixa de aparecer na etapa da senha.** Decisão explícita do dev. A saudação `Olá, ${name}` (`PasswordStep.tsx:41`) não tem de onde vir antes do login: o nome só existe depois do `POST /login`, que já devolve a sessão inteira pelo `applySession`. *Por quê:* buscar o nome por outra rota pública seria **mudar o oráculo de lugar**, e buscá-lo depois do login não serve a uma tela que deixa de existir no instante em que o login dá certo. A **RN-12 da spec 38** (saudação não infere gênero) continua valendo onde houver saudação — aqui ela deixa de ter nome para inferir nada.
- **RN-05** — **Este app entra primeiro, a API depois — e é esta a regra que protege produção.** Se `GET /user/show/{email}` morrer antes de a versão nova chegar ao PDV, a etapa 1 recebe **404**, e o `catch` do `checkEmail` só traduz **401** (`auth.tsx:112-113`): o 404 escapa como erro cru do axios, o `messaging.handleOpen(err.message)` mostra texto de biblioteca, e **o login da impressora para para todo mundo que ainda não atualizou**. *Por quê:* impressora é equipamento de loja em operação, e a atualização só chega quando o operador **fecha o app pela bandeja** (`.claude/rules/autoupdate.md`) — pode levar dias, e fechar pela janela não produz `quit`. Enquanto houver PDV na versão antiga, a rota tem de continuar no ar; quem decide que não há mais é quem acompanha a adoção da versão, não esta spec.
- **RN-06** — **Remover a sonda não é mexer na sessão.** O `me()` ao montar (`Login.tsx:21-28`), o `sessionStatus`, o refresh no interceptor do axios, o `applySession` e o `ProtectedRoute` ficam exatamente como estão. *Por quê:* o que está sendo removido é a pergunta **pública** "esse e-mail existe?"; a identidade autenticada — que vem do token verificado, e não do que o cliente digita — não é afetada. A dívida conhecida de o `Login` navegar por conta própria em vez de consumir o `sessionStatus` (origem do aviso `react-hooks/set-state-in-effect` em `Login.tsx:23`, rebaixado de propósito no `eslint.config.mjs`) continua sendo **task própria**, registrada desde a #42, e não se resolve de carona aqui.
- **RN-07** — **A tela não se redesenha nesta spec.** Medida, cor, painel de marca, chip, variante `boxed` do `TextField` e realce de foco são da #42 e **já estão em `origin/master`**; aqui muda o **título da etapa 2** e o que o provider expõe. *Por quê:* a #42 e esta spec tocam **os mesmos três arquivos** — `src/renderer/components/login/Login.tsx`, `src/renderer/components/login/PasswordStep.tsx` e `src/renderer/components/login/__tests__/Login.test.tsx` —, e a **#42 entrou primeiro**: um diff que reabra o desenho carrega trabalho dela junto e esconde o desta. Como ela já está mergeada, não há dependência de ordem a cumprir: esta spec corta de `origin/master`, que já a contém.
- **RN-08** — **Prop e estado que ninguém preenche saem; não ficam opcionais.** O `name` deixa o estado do `Login` (`Login.tsx:14`) e a interface do `PasswordStep` (`:11`), em vez de virar `name?: string`. *Por quê:* campo opcional que nada preenche é o convite documentado para a sonda voltar — alguém o encontra vazio e procura uma rota que o encha.

## Fora do escopo

- **Remover a rota `GET api/admin/user/show/{email}`** — é a spec do `delivery-api`, e ela sai **depois** desta (RN-05).
- **O lado do `delivery-admin`** — a mesma remoção no painel tem spec própria lá.
- **Redesenhar o login.** A #42 já entrou (RN-07).
- **Fazer o `Login` consumir `sessionStatus` em vez de chamar `me()` ao montar**, e tirar o `history.push('/login')` do `services/apiErrorInterceptor.ts` — as duas são tasks próprias, registradas desde a #42 (RN-06).
- **Rate limit, bloqueio progressivo e auditoria de tentativa de login.** É da `delivery-api`, e o throttle de hoje é dela.
- **Mudar a mensagem `'Usuário ou senha incorretos'`.** Ela já é o texto que não distingue os dois casos, que é o que a RN-02 quer.
- **"Esqueci minha senha", lembrar e-mail, entrar com outro provedor** — fora de escopo desde a #42.

## Critérios de aceitação

- [ ] Digitar um e-mail **que não existe** e avançar: a tela vai para a etapa 2, e a aba de rede do devtools mostra **nenhuma requisição** nessa transição
- [ ] Na etapa 2, e-mail inexistente e senha errada produzem **a mesma mensagem** (`'Usuário ou senha incorretos'`) — não há mais resposta que distinga os dois
- [ ] `grep -rn "user/show\|checkEmail\|E-mail não encontrado" src/` sai **vazio**
- [ ] A etapa 2 **não mostra nome de usuário nenhum**
- [ ] O chip de voltar continua com o e-mail, e voltar continua preservando o endereço digitado
- [ ] Login com credencial correta continua entrando, com a sessão e o restaurante carregados como hoje (RN-06)
- [ ] `npm run typecheck`, `npm run lint` e `npm test` no baseline do CLAUDE.md (0 erro; o aviso pré-existente do `Login.tsx:23` segue sendo o único)
- [ ] Release pelo fluxo de pré-release (CLAUDE.md, "Condições de release"), e a rota da API **ainda no ar** quando esta versão for promovida (RN-05)

## Decisões pendentes

| # | Tema | Recomendação default |
|---|------|----------------------|
| 1 | O título da etapa 2, agora sem o nome | **`'Olá'`** — é o ramo de fallback que o código **já tem** (`PasswordStep.tsx:41`, ``title={name ? `Olá, ${name}` : 'Olá'}``), então a mudança é colapsar o ternário, não inventar texto novo. O subtítulo "Digite sua senha para começar a imprimir." continua carregando a instrução, e o chip logo acima já diz de quem é a conta |
| 2 | O `messaging.handleClose()` ao avançar (`Login.tsx:41`) | **Fica.** Hoje ele fecha a mensagem no sucesso da sonda; depois da remoção, a única mensagem que pode estar aberta na etapa 1 é o erro de credencial de quem voltou pelo chip — e avançar de novo deve limpá-la |
| 3 | O teste do caminho "E-mail não encontrado" (`Login.test.tsx:112-121`) | **Removido, não adaptado**: o caminho que ele cobre deixa de existir. No lugar entra a prova de que avançar é **síncrono** — `getByText('Passo 2 de 2')` logo após o clique, **sem `await`** —, que é precisamente o que o caminho antigo não permitia, e por isso mata a mutação de alguém reintroduzir uma requisição ali |
| 4 | O estado de carregando na etapa 1 | **Sai dessa transição.** Sem requisição não há o que esperar, e manter o `setLoading(true)` faria o `InsideSaving` piscar sobre uma mudança de estado local. O `loading` continua existindo para o `me()` do mount e para o `login` da etapa 2 |
