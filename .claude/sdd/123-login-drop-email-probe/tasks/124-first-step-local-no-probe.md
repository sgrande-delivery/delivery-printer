# 01 — A etapa 1 do login passa a ser local, e o `checkEmail` sai do provider

**Issue:** [#124](https://github.com/sgrande-delivery/delivery-printer/issues/124)
**Feature:** [O login deixa de sondar o e-mail na API](../spec.md) — issue #123
**Tipo:** refactor (segurança)
**Processo:** renderer
**Depende de:** —
**Status:** pendente

## Objetivo

A etapa 1 do login coleta o e-mail e avança **sem requisição**, e o `checkEmail` sai do provider por inteiro — com ele, o último consumidor da rota pública que diz se um e-mail tem conta de admin. As duas etapas ficam, o desenho da #42 fica, e o nome do usuário deixa de aparecer na etapa da senha.

## Contexto

- Cobre **RF-01** a **RF-06** e as **RN-01** a **RN-08** da spec, e as quatro decisões pendentes (todas pela recomendação default).
- **A sonda:** `checkEmail` (`src/renderer/providers/auth.tsx:107-118`) chama `GET /user/show/{email}` (`:109`) e traduz 401 em `'E-mail não encontrado'` (`:113`). Está exposto em **quatro** lugares do provider: interface (`:30`), implementação (`:107`), objeto de valor do `useMemo` (`:152`) e **array de dependências** do mesmo `useMemo` (`:167`) — os dois últimos são o mesmo `useMemo`, não dois objetos de contexto.
- **O único chamador é `Login.tsx:37`** (medido: `git grep -n checkEmail origin/master -- src/` devolve só o provider, o `Login.tsx` e o teste).
- **A etapa 2 não muda.** O `login` (`auth.tsx:92-105`) já traduz 401 em `'Usuário ou senha incorretos'` (`:100`), que de propósito não diz qual dos dois está errado — é a mensagem que a RN-02 quer, e ela já existe.
- **O `UsernameStep.tsx` não muda:** ele não conhece o `checkEmail` (recebe `email`, `handleChange`, `loading`), e a validação que faz é a do formulário (`type="email"` + `required`, `:24-25`), que continua valendo (RN-03).
- **O redesenho da #42 já está em `origin/master`** (commit `fd4bca3`): painel de marca, `StepHeader`, chip de voltar com **o e-mail** (`PasswordStep.tsx:36`) e o realce `focus-within`. **Não reabrir nada disso** (RN-07): a #42 e esta task tocam os mesmos três arquivos, e ela entrou primeiro.
- **O nome:** hoje ele vem da sonda (`Login.tsx:39`), vive no estado da tela (`:14`), desce como prop (`:89`) e aparece na saudação (`PasswordStep.tsx:30` e `:41`). Sai inteiro (RN-04, RN-08).

## Mudanças

### 1. `src/renderer/providers/auth.tsx` — o `checkEmail` sai dos quatro lugares

- **Interface** (`:30`): remover `checkEmail(email: string): Promise<User>;`.
- **Implementação** (`:107-118`): remover o `useCallback` inteiro, com o `api.get` e o `catch` que traduz 401.
- **Objeto de valor** (`:152`) e **deps do `useMemo`** (`:167`): remover `checkEmail,` dos dois.
- **Os imports ficam como estão:** `User` continua em uso (`user: User` na interface e o estado da sessão) e `AxiosError` continua em uso no `login` (`:99`) e no `isSessionRefused` (`:19`). Conferir com o typecheck, não presumir.

### 2. `src/renderer/components/login/Login.tsx` — a etapa 1 vira local

- `:14` — remover `const [name, setName] = useState('');`.
- `:33-48` — o ramo `step === 'email'` do `handleSubmit` passa a fechar a mensagem e avançar, e nada mais: sem `setLoading` (decisão 4 — sem requisição não há o que esperar, e o `InsideSaving` piscaria sobre uma mudança de estado local), sem `then`, sem `catch`, sem `finally`. O `messaging.handleClose()` **fica** (decisão 2): quem voltou pelo chip com um erro de credencial na tela deve ver a mensagem limpar ao avançar de novo.
- `:89` — `login={{ email, password, name }}` passa a `login={{ email, password }}`.
- O `loading` **continua existindo** para o `me()` do mount (`:21-28`) e para o `login` da etapa 2 (`:50-61`), e o `useEffect` do mount **não se toca** (RN-06).

### 3. `src/renderer/components/login/PasswordStep.tsx` — a saudação perde o nome

- `:11` — remover `name: string;` da forma da prop `login`.
- `:30` — remover `const name = login.name.trim();`.
- `:38` — o comentário `Neutral on purpose (RN-12): the app knows the name, not who the person is.` sai junto: sem nome, ele perde o assunto, e comentário que descreve o que não está mais ali é pior que nenhum.
- `:41` — ``title={name ? `Olá, ${name}` : 'Olá'}`` passa a `title="Olá"` (decisão 1: é o ramo que o código já tinha, não texto novo). O `label` e o `subtitle` não mudam.
- O chip (`:34-37`) e o `input` oculto de `username` (`:66`) **não mudam**.

### 4. Nenhum rastro sobra

`grep -rn "user/show\|checkEmail\|E-mail não encontrado" src/` tem de sair **vazio** ao fim da task.

## Testes

### `src/renderer/components/login/__tests__/Login.test.tsx` (atualizado)

- `:22` — `checkEmail: vi.fn(),` sai do objeto `vi.hoisted`. **É essa remoção que é a rede:** o mock passa a não ter a função, então uma chamada reintroduzida na etapa 1 estoura `TypeError` no teste em vez de passar calada.
- `:50` — a linha `auth.checkEmail.mockReset().mockResolvedValue({ name: 'Maria' })` sai do `beforeEach`.
- `:39-45` — o helper `goToPassword` deixa de esperar a etapa 2: `await screen.findByText('Passo 2 de 2')` passa a `screen.getByText('Passo 2 de 2')`. A função continua `async`, porque o `waitFor` do `:41` (o `me()` do mount, que mantém o formulário travado até rejeitar) **fica**.
- `:68` — a saudação esperada passa de `'Olá, Maria'` para `'Olá'`, em `getByRole('heading', { name: 'Olá' })`, que já é correspondência de texto inteiro e por isso reprova qualquer nome concatenado. A asserção `queryByText(/bem-vind/i)` do `:69` **fica** (rede da RN-12 da spec 38).
- `:112-121` — o teste `shows an unknown e-mail through the messaging provider and stays on step 1` é **removido**, não adaptado (decisão 3): o caminho que ele cobre deixa de existir.
- **Teste novo — avançar é síncrono e não faz requisição:** depois do `waitFor` do mount, preencher o e-mail, clicar em "Próximo" e afirmar `expect(screen.getByText('Passo 2 de 2')).toBeInTheDocument()` **na mesma linha de execução, sem `await`, sem `findBy` e sem `waitFor`**. Com qualquer promessa no caminho, o React não teria recomposto ainda e o teste falha — é a prova por mecanismo de que a etapa 1 não espera nada, e é o que mata a mutação de reintroduzir uma requisição ali. Afirmar no mesmo teste que `auth.login` **não** foi chamado, para que avançar não possa passar a tentar login.
- **Teste novo — a etapa 2 não mostra nome:** na etapa da senha, o único cabeçalho é `'Olá'`, e o chip continua mostrando o e-mail digitado.
- Os testes estruturais de classe (`:143-193`) continuam valendo e passam pelo `goToPassword` atualizado; o `expectNoUndefinedClasses(container)` fica nos dois.

### Integração / sanity

- `npm run typecheck` — é ele que cobra o chamador esquecido da propriedade removida da interface, nos dois lados (`tsconfig.web.json` para o renderer).
- `npm test` e `npm run lint` sem erro novo (baseline do CLAUDE.md: 0 erro, 1 aviso em `Login.tsx:23`, que esta task **não** resolve — RN-06).
- `grep -rn "user/show\|checkEmail\|E-mail não encontrado" src/` vazio.
- **Manual, em dev, com a aba de rede aberta:** digitar um e-mail que não existe, avançar — **nenhuma requisição** parte —, digitar qualquer senha e conferir que a mensagem é `'Usuário ou senha incorretos'`. Depois, entrar com credencial correta e conferir que a sessão e o restaurante carregam como hoje.

## Critérios de aceitação

- [ ] Avançar da etapa 1 não dispara requisição nenhuma (conferido na aba de rede, e provado no teste pela ausência de `await`)
- [ ] E-mail inexistente e senha errada produzem **a mesma** mensagem, `'Usuário ou senha incorretos'`
- [ ] A etapa 2 não mostra nome de usuário: o cabeçalho é `'Olá'`
- [ ] O chip de voltar continua com o e-mail, e voltar continua preservando o endereço digitado
- [ ] `grep -rn "user/show\|checkEmail\|E-mail não encontrado" src/` sai vazio
- [ ] Login com credencial correta continua entrando, com sessão e restaurante carregados
- [ ] `npm run typecheck` sem erros
- [ ] `npm test` passando, com o teste do e-mail desconhecido removido e os dois testes novos no lugar
- [ ] `npm run lint` sem erro novo, e o aviso do `Login.tsx:23` **não aumenta**

## Fora de escopo

- **Remover a rota `GET api/admin/user/show/{email}`** — spec do `delivery-api`, e sai **depois** desta versão ser promovida (spec, RN-05).
- **O lado do `delivery-admin`** — spec própria lá.
- **Redesenhar a tela.** O desenho da #42 já está em `master` e não se reabre (RN-07).
- **Fazer o `Login` consumir `sessionStatus` em vez de `me()` ao montar**, e o `history.push('/login')` do `services/apiErrorInterceptor.ts` — tasks próprias desde a #42 (RN-06).
- **Rate limit, bloqueio progressivo e auditoria de tentativa** — é da `delivery-api`.
- **Mudar a mensagem `'Usuário ou senha incorretos'`** — ela já é a que não distingue os dois casos.

## Branch

`feat/123-login-drop-email-probe`, a branch da spec, com um commit por task. Base sugerida: `origin/master`, que já contém o redesenho da #42.
