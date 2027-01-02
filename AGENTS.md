# AGENTS.md

Instruções para qualquer agente trabalhando neste repositório — Claude Code, Codex,
Cursor, Gemini CLI, Grok. Este é o arquivo canônico; os demais apenas apontam para cá.

A CLI do Grok lê este arquivo nativamente, e também `CLAUDE.md` por compatibilidade.
Se a sua ferramenta lê outro arquivo de regras (`.cursorrules`, `GEMINI.md`,
`.clinerules`, `.github/copilot-instructions.md`), crie-o apontando para cá em vez de
copiar o conteúdo — duas cópias divergem na primeira edição.

## Commands

```bash
bun install          # install deps
bun run dev          # all apps
bun run dev:web      # web only
bun run dev:mobile   # app nativo (Expo); fica fora do `bun run dev`
bun run build        # full build
bun run check-types  # TypeScript across monorepo
bun run check        # Biome lint + format (auto-fix)
bun run test         # full test suite from repo root (env fake: raiz .env.test via bunfig preload)
bun run test:e2e     # Playwright (apps/e2e): desktop + mobile, banco e portas próprios — docs/e2e.md
```

`bun install` liga o hook `.githooks/pre-push` (`prepare` do package.json): Biome
nos arquivos do branch, tipos dos pacotes afetados e `bun run test`, ~25 s. É o que
os jobs `check` e `unit-test` pegariam; o E2E fica com o CI, que o pula em PR só de
`apps/mobile`, `docs` ou `*.md`. Pular uma vez:
`git push --no-verify`.

```bash
bun run db:generate  # generate migration files
bun run db:migrate   # run migrations (NODE_ENV=development localmente)
bun run db:journal   # relatório do journal; --upto <tag> / --all reconciliam
bun run db:push      # empurra o schema sem gerar migration (ver aviso abaixo)
bun run db:studio    # open Drizzle Studio
```

O CI confere ainda, além de lint, tipos, testes e E2E: migration nova com `DROP
TABLE`/`DROP COLUMN`, `RENAME`, `SET NOT NULL` ou `SET DATA TYPE` falha sem a linha
`-- contract: <motivo>` no arquivo (`scripts/check-migrations.sh`, também no pre-push);
schema mudado sem `db:generate` (job `unit-test`); o JavaScript de entrada do web acima
de 215 kB com gzip (job `e2e-worker`); o app empacotando no Metro (job `mobile`); e,
depois do deploy, `/` e `/api/app/status` respondendo (passo `Smoke`). O repositório tem
secret scanning com push protection e alertas do Dependabot ligados; o
`.github/dependabot.yml` só atualiza as actions.

Na lista de checks do PR os jobs aparecem pelo `name`, que diz o que rodam: `check` é
"lint, tipos e migrations", `unit-test` "testes e schema", `e2e-worker` "bundle do
Worker e tamanho", `mobile` "bundle do app" e `deploy` "deploy e smoke". A proteção de
`master` exige os checks por esse nome: mudou o `name`, mude a proteção junto.

Em PR, todos esses jobs esperam o `coderabbit` ("revisão do CodeRabbit"), que lê o
status `CodeRabbit` do commit e só libera quando a revisão termina ou ele avisa que não
vai revisar (cota de revisões acabou, bot): achado dele se corrige antes de gastar uma
rodada de CI. Sem status em 3 min, ou em pending por 15, segue sem ele; se o comentário
dele no PR diz que a revisão falhou ou a cota acabou com o status ainda em pending, segue
na hora. Erro da API ao ler o status não libera: ele tenta de novo até os 15 min. PR em pilha (base fora de `master`) também não espera: o CodeRabbit só revisa PR
para `master`. No push em `master` não espera.

Turbo filter syntax: `turbo -F <package-name> <task>` — use the `name` field from that package's `package.json`.

Testes de integração (`*.integration.test.ts`) são pulados sem banco descartável. Eles
rodam com `RUN_DISPOSABLE_DB_TESTS=1` e `LOAD_TEST_DATABASE_URL` no container
`findsports_load_test` (`docker compose --profile load-test up -d db-load-test`, porta
5433). O resolver de `packages/db` só aceita essa URL em loopback e com banco
`findsports_load_test` ou `findsports_load_test_<sufixo>`: um banco por worktree deixa
várias rodarem ao mesmo tempo no mesmo container, como no E2E.

```bash
docker exec findsports_load_test createdb -U findsports_load_test findsports_load_test_minha
export LOAD_TEST_DATABASE_URL=postgres://findsports_load_test:findsports_load_test_local@localhost:5433/findsports_load_test_minha
(cd packages/db && NODE_ENV=test bun run db:migrate)
RUN_DISPOSABLE_DB_TESTS=1 bun run test
```

`db:seed:load-test` (carga do k6) continua recusando tudo que não seja o banco sem sufixo.

Para subir o web de outra worktree no seu próprio banco de desenvolvimento, crie
`findsports_dev_<sufixo>` no container do dev e rode com
`DEV_DATABASE_URL=postgres://findsports_dev:findsports_dev_local@localhost:5432/findsports_dev_<sufixo>`
(só vale em `development`, só em loopback e só com esse nome; `DATABASE_URL` continua ignorada).

## Architecture

Turborepo monorepo, `bun` package manager, Biome for lint/format (2 spaces, single quotes).

### Apps
- **`apps/web`** — fullstack app: TanStack Start (SSR) + TanStack Router (file-based) + React 19. Runs on `localhost:3001`.
- **`apps/e2e`** — Playwright E2E suite against the Node build (`vite build` + `vite preview`) and a disposable Postgres. See `docs/e2e.md`.
- **`apps/mobile`** — app nativo: Expo SDK 57 + expo-router + Uniwind (Tailwind v4 no React Native). Ver "App mobile" abaixo.

### Packages
| Package | Import | Purpose |
|---|---|---|
| `packages/api` | `@findsports_oficial/api` | tRPC router + context |
| `packages/auth` | `@findsports_oficial/auth` | better-auth config |
| `packages/db` | `@findsports_oficial/db` | Drizzle ORM + PostgreSQL schema |
| `packages/env` | `@findsports_oficial/env/server` | type-safe server env vars (t3-oss) |
| `packages/ui` | `@findsports_oficial/ui/components/<name>` | shared shadcn/ui primitives |
| `packages/config` | `@findsports_oficial/config` | shared TS/tooling config |

### Data flow

tRPC requests hit `apps/web/src/routes/api/trpc/$.ts` → `fetchRequestHandler` → `packages/api/src/routers/index.ts`. Each request builds context via `createContext` which calls `better-auth` to hydrate a session from the request headers.

Auth requests hit `apps/web/src/routes/api/auth/$.ts` → better-auth handler.

### tRPC procedures

- `publicProcedure` — open
- `protectedProcedure` — throws `UNAUTHORIZED` if `ctx.session` is null; downstream code can assume session is set

Add new routers in `packages/api/src/routers/`, export from `routers/index.ts`.

### Database schema

Schema files live in `packages/db/src/schema/`. Each domain gets its own file; all are re-exported from `schema/index.ts`. `auth.ts` holds the better-auth tables.

IDs use `crypto.randomUUID()` as default.

**Migration é a via oficial em dev e em produção.** `NODE_ENV=development bun run db:migrate`
põe um banco local em dia; `db:generate` cria o arquivo versionado.

**Produção só migra pelo job `deploy` do CI** (`.github/workflows/ci.yml`, WEB-204):
push em `master` → `db:migrate:deploy` no banco de produção → `wrangler deploy` do
Worker `onside-web`. Como a migration sobe antes do
código e o rollback (`bunx wrangler rollback`) não a desfaz, ela tem de ser
compatível com o código anterior (expand → contract). PR publica no Worker
`onside-web-preview`, com o branch `preview` do Neon, depois de migrá-lo.

**Segredos do deploy só no job `deploy`.** O job `check` decide o alvo pelo evento,
sem ler segredo (`production` = push em `master` do repositório original; `preview` =
PR de branch deste repositório que não seja do Dependabot; fork e Dependabot pulam).
Só o `deploy`, que roda com `environment: production|preview`, lê
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` e `DATABASE_URL_PROD`/`_PREVIEW`, e
falha alto se faltar algum. O lugar desses segredos é o environment (`Production` com
política de branch `master`, `Preview` com o token do preview); secret de environment
sobrepõe o de repositório de mesmo nome. Job novo que precise de segredo de deploy
entra com `environment:`, nunca lendo segredo num job sem ele. Actions de terceiros
ficam fixadas por SHA de commit, com a versão em comentário.

**Preview** (`https://onside-web-preview.dev-guilhermebrasil.workers.dev`): uma URL só,
o último PR publicado ganha. Banco = branch `preview` do Neon (cópia de produção, com
e-mails de usuários reais) via Hyperdrive `onside-db-preview`; o CI migra pelo segredo
`DATABASE_URL_PREVIEW`. Segredos do Worker: `BETTER_AUTH_SECRET` próprio, chaves do
sandbox do Stripe (`STRIPE_SECRET_KEY` com `sk_test_`, `STRIPE_WEBHOOK_SECRET`),
`LOCATIONIQ_API_KEY`. No Stripe o modo vem da chave, e o env recusa chave viva
(`sk_live_`) fora do domínio `onside.sh`, então o preview não cobra cartão de verdade.
Ele roda com `NODE_ENV=production`, e uma var em `env.preview` desliga o que isso
ligaria: `EMAIL_DELIVERY=console` — **nenhum e-mail sai
do preview**: cadastro, verificação e reset de senha gravam o e-mail, com link e token,
no log do Worker (`bunx wrangler tail onside-web-preview`), que é como se testa.
Aceitável por ser ambiente de teste; o env recusa `EMAIL_DELIVERY=console` com
`PUBLIC_APP_URL` em `onside.sh`, e produção sem `EMAIL_API_KEY` continua falhando alto.
Sem chaves R2: upload de foto desligado. Para atualizar os dados, Neon → branch
`preview` → **Reset from parent** (mesma conexão; Hyperdrive e segredo não mudam).
O deploy do preview anonimiza o banco depois de migrar (`db:anonymize:preview`,
`packages/db/scripts/anonymize-preview.ts`): quem não é admin nem conta de teste
(`+qa`, `*.test`, `@onside.local`) perde o login e fica com nome e e-mail
inventados. Até o PR seguinte ao reset, os dados reais voltam; o Grimório fica.

`db:push` continua existindo para experimentar schema sem gerar arquivo, mas **não use
para pôr um banco em dia**: ele cria os objetos sem escrever em
`drizzle.__drizzle_migrations`, e o `migrate` seguinte tenta aplicar migrations cujos
objetos já existem e estoura no primeiro repetido. Além disso `push` é interativo e trava
sem TTY quando sugere truncar tabela, então não fecha o ciclo para um agente.

Se um banco já estiver nesse estado — journal atrás dos arquivos —, o caminho é
`db:journal`:

```bash
NODE_ENV=development bun run db:journal
# Faltando registrar (26): ... / drizzle-kit migrate aplicaria agora: ...

NODE_ENV=development bun run db:journal -- --upto 0028_event_ends_at_after_starts_at_check
NODE_ENV=development bun run db:migrate
```

`--upto <tag>` registra como aplicadas as migrations que o banco realmente tem, **sem
executar o SQL delas**, e deixa o `migrate` aplicar o resto pelo caminho normal. `--all`
registra o journal inteiro e só vale quando o banco veio de `db:push` do schema atual.
`--dry-run` mostra o plano sem escrever. O script é idempotente e não-interativo.

Não existe modo "descubra sozinho até onde o banco está": marcar como aplicada uma
migration que não está faz o `migrate` pular SQL de verdade, e o erro só aparece depois.
Rode `db:journal` sem argumento para ver o estado antes de escolher o corte.

### Relógio do jogo

"Que dia é" e "o jogo acabou" têm um dono só: `packages/db/src/event-window.ts`
(`brasiliaDay`, `brasiliaDayStart`, `getEventEnd`, `isEventLive`, `hasEventEnded`),
sem imports, lido pelo servidor, pelo web e pelo app. Em SQL, os mesmos nomes estão em
`event-window-sql.ts` (só servidor: `eventEndSql`, `eventEndedSql`, `eventNotEndedSql`,
`brasiliaDaySql`, `brasiliaTodaySql`, `brasiliaDayStartSql`, `onBrasiliaDaysSql`,
`utcNowSql`), e `event-window-sql.integration.test.ts` confere os dois lados no Postgres.
"Jogos de hoje" é `eventOnDaySql`: os que começam no dia e, em hoje, o de ontem que
ainda não acabou (o das 22:30, à 00:30); régua, lista do dia e contagens usam o mesmo.
"Hoje" é sempre o dia de Brasília; o fim derivado é exclusivo (no instante do fim o jogo
já acabou). `starts_at`, `ends_at` e `current_period_end` são `timestamp` sem fuso em
UTC: não compare com `now()` cru nem passe `Date` cru no `sql` (o driver o escreve no
fuso do processo); use `utcNowSql(now?)`. Não escreva `toLocaleDateString('en-CA', …)`,
`AT TIME ZONE 'America/Sao_Paulo'` nem `coalesce(ends_at, …)` à mão. Hora que a pessoa
digita é de Brasília, não do aparelho: campo de data e hora passa por `fromBrasiliaLocal`
e volta por `toBrasiliaLocal`, nunca `new Date('2026-12-17T17:00')` (lê no fuso do
navegador; um iPhone em UTC-5 gravou jogo 2h depois). O E2E tem um caso em `America/Bogota`.

### Catálogo de times e atletas

A tabela `team` (times, seleções, atletas e GPs da F1: `kind`) é gravada a partir de
`packages/db/src/catalog/data/<esporte>.json`, um item por linha (WEB-381). Fontes:
Wikidata (CC0) para futebol, NBA, NFL, UFC e tênis (código da ATP ou da WTA), e à mão
(`manual:`) para vôlei e NBB. **A F1 é por GP** (WEB-520, `kind` `race`, chave
`f1:gp:<id>`, à mão): sem piloto nem escuderia (os antigos, da Jolpica-F1, ficam
`hidden`, e quem os favoritou continua com eles) e sem a Jolpica. O traçado de cada pista,
o ícone do GP, está em `packages/db/src/f1-tracks.ts` (`bacinger/f1-circuits`, MIT); os
times da API trazem `catalogKey` para achá-lo. A Wikidata
guarda o nome de muita gente só na língua `mul`, que o `propose` usa quando falta o inglês. O ciclo:

```bash
bun run catalog:propose [esporte]   # consulta as fontes e acrescenta o que é novo ao JSON
NODE_ENV=development bun run db:catalog:sync   # grava no banco local (o deploy roda o mesmo)
```

O JSON é a versão revisada: o `propose` não muda nome, tipo nem destaque do que já
está lá, então o nome curto ("Corinthians", não "Sport Club Corinthians Paulista") se
corrige à mão no PR. Item que não deve aparecer leva `"hidden": true`, não é apagado:
o `propose` o traria de volta, e o `sync` nunca apaga linha (favoritos e jogos saem em
cascata). `featured` é a lista curta que a tela mostra sem busca; o resto aparece por
`pubs.searchTeams`. Escudo e foto não entram (marca do clube, licença das imagens).

### Título do jogo e card do bar

O título de um jogo sai de `gameTitle` em `packages/db/src/game-title.ts`, sem imports:
web, app e servidor (chat da IA) usam o mesmo. A regra (dono, 24/10/2026 e 02/01/2027):
**dois participantes → "A × B"; fora do confronto → o texto livre do bar; sem ele, o nome
do único participante ("GP de São Paulo", na corrida); sem ele, ou com 3+, o campeonato**.
Leitura em SQL cru usa o irmão `gameTitle` de `packages/api/src/lib/game-participants.ts`;
um teste de integração confere que os dois concordam. Não escreva outra cópia: o web tinha
três, e a corrida aparecia com dois nomes. Tela que põe um lado de cada (escudos, ticket do
código) usa `matchSides` (só com dois) e nunca quebra o título de volta.

O card do bar nas listas (`pubs.search`, `nearbyWithoutGames`, `searchByLocation`) é
completado depois do cache por `toBarCards` (`routers/pubs.ts`): gasto médio pela
assinatura vigente, características, quem vai (piso do `readGoing`) e a exibição pública
da nota. O que pode envelhecer um TTL fica no cache; o que não pode, ali.

### Environment variables

Split by runtime boundary:
- `packages/env/src/server.ts` — `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `LOCATIONIQ_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NODE_ENV`
- `apps/web/src/lib/env.ts` — client-safe `VITE_*` vars only

`TURNSTILE_SECRET_KEY` é obrigatória em produção com `PUBLIC_APP_URL` em `onside.sh`
(o env recusa subir sem ela); no preview e no `vite dev` segue opcional.

Campos de `user` que o servidor grava (`role` além de `fan`/`pub`, `stripeCustomerId`,
`onboardingCompleted`, `twoFactorEnabled`, `banned`) levam `input: false` ou validador,
senão `/sign-up/email` e `/update-user` os aceitam do cliente. Campo de plugin substitui
o anterior inteiro: para mudar um, redeclare-o num plugin depois do que o criou
(`packages/auth/src/index.ts`).

**E-mail (WEB-476):** todo envio passa por `sendEmail`
(`packages/auth/src/verification-email.ts`), um `POST <EMAIL_API_URL>/emails` no
da MillionSend (plano Free da nuvem, 100 por dia). O provedor é `EMAIL_API_URL` (var do
`wrangler.jsonc`, padrão `https://api.millionsend.com`) com o segredo `EMAIL_API_KEY` e o
remetente `EMAIL_FROM`. A Resend saiu em 29/10/2026 (WEB-482). DNS de envio:
`docs/email-dns.md`.

**Orçamento da cota:** todos os envios dividem a mesma cota da conta, então
`sendEmail` pede `category` e conta o envio em `rate_limit` antes de chamar o provedor
(`packages/auth/src/email-budget.ts`, valores em `EMAIL_BUDGET`). Cada categoria tem
um balde por dia de UTC, e a soma fica em 90: `signup` (verificação do cadastro, 25),
`verify` (reenvio, login sem verificar e admin, 15), `reset` (15), `notices` (25),
`feedback` (5) e `export` (5); um flood de cadastro não come o reset nem os avisos da
segunda. As três abertas sem login contam também por IP (`extrairIp`, o mesmo do
tRPC): 5 por IP no dia, somadas, e `verify`/`reset` 3 por hora para o mesmo endereço
**a partir do mesmo IP** (contar só pelo endereço deixaria outra pessoa travar o reset
da vítima; cadastrar, entrar duas vezes sem verificar e reenviar cabe). Nas chaves de
`rate_limit`, e-mail e IP vão como HMAC com o `BETTER_AUTH_SECRET` (`emailBudgetHash`),
sem dado pessoal; as linhas vencidas ainda não são apagadas por rotina. Passou de um
teto, ou o provedor respondeu 429: `EmailBudgetExceeded`, sem chamar o provedor, e
`email_budget_refused` no log. Verificação e reset recusados saem calados (a resposta
do better-auth não muda); o admin (reenviar e reset no Houdini) é avisado antes por
`emailCategoryExhausted`; `feedback.send` (3 por pessoa no dia) e `account.requestExport`
respondem `TOO_MANY_REQUESTS` sem devolver a tentativa. Outbox do E2E,
`EMAIL_DELIVERY=console` e falta de chave não contam. Testes sem banco passam `reserve`
(dublê); o `fakeEmailApi` zera os baldes de hoje a cada teste.

Client env lives in the app, not in `packages/env`: `import.meta.env` is only
typed where Vite's types are, and the shared package needed an `any` cast to
compile — which erased the boundary it existed to provide.

Import from the correct boundary or you'll expose server secrets to the browser.

Onde os valores de produção moram (Worker `onside-web`): o que não é segredo em
`vars` no `apps/web/wrangler.jsonc`; segredos por `wrangler secret put` (lista em
`apps/web/.dev.vars.example`); `VITE_*` são de build e vêm das `vars` do GitHub
Actions no job `deploy`. O Worker não lê `DATABASE_URL` — o banco vem do binding
`HYPERDRIVE`; ela só existe para migration e scripts.

### Cobrança (Stripe)

Cartão pelo Stripe, via plugin `@better-auth/stripe` (WEB-31). Checkout
(`/api/auth/subscription/upgrade`), portal (`/api/auth/subscription/billing-portal`)
e webhook (`/api/auth/stripe/webhook`, com assinatura conferida) são rotas do plugin.

- **Fonte do app é a tabela `subscription`** (`packages/db/src/schema/platform.ts`):
  plano, situação, fim do período. Quem a mantém é o `onEvent` do plugin, em
  `packages/auth/src/stripe-sync.ts`, que busca no Stripe o estado atual da
  assinatura a cada evento — por isso evento repetido ou fora de ordem não estraga
  nada. A tabela de tradução Stripe → `subscription_status` está no topo desse arquivo.
- `stripe_subscription` é do plugin (é como ele evita segunda assinatura para o mesmo
  dono). O app não lê plano dali.
- Planos são achados por **lookup key** (`starter_monthly`, `pro_monthly`,
  `elite_monthly`), iguais no sandbox e em produção: `packages/auth/src/stripe-plan.ts`.
- **Plano anual no cartão** (WEB-442): preço de 10 meses (`ANNUAL_MONTHS`, "2 meses
  grátis"), lookup keys `starter_yearly`, `pro_yearly` e `elite_yearly` (o
  `annualDiscountLookupKey` do plugin), intervalo anual. O preço anual vira o mesmo
  `subscription.plan` (`planForLookupKey`), então limites e recursos não mudam; o
  Starter anual conta os jogos por mês, como o teste (`getEventCreationPeriod`).
  **O desconto de fundador vale no anual** (dono, 14/11/2026, no lugar do "cupom só
  no mensal" de 28/10): anual de fundador = 10 × o mensal de fundador (R$ 690, 1.190,
  2.690). O `FOUNDER_COUPON_ID` é de valor fixo por fatura (no anual tiraria R$ 28
  do ano), então o anual leva o segundo cupom, `FOUNDER_ANNUAL_COUPON_ID`
  (`fundador_anual`, R$ 280 por fatura, para sempre), pelo mesmo `discounts` do
  checkout (`checkoutParamsFor` com `annual`, vindo do
  `subscription.upgrade({ annual })`). Mesmas 100 vagas, cartão e Pix
  (`readFounderCoupon`). Sem vaga, o anual sai a preço de tabela, sem
  código promocional. O teste do cadastro vale igual (`trial_end`). Na assinatura
  anual, `monthly_discount_reais` é o desconto da fatura do ano (280). O Pix também
  tem anual (ver "Pix anual" abaixo). `/plan` mostra Mensal/Anual para quem vai ao
  checkout (teste, teste vencido, sem assinatura) e para quem paga no Pix; quem já
  assina no cartão troca de plano no portal, no intervalo em que está. O "Anual" só liga com os três preços anuais ativos e o cupom
  `fundador_anual` de R$ 280 para sempre na conta (`pub.getAnnualPlansAvailable`,
  `annualPlansAvailable`); sem eles fica "em breve" e o mensal não muda. A conta da
  tela é `annualDeal` (`apps/web/src/lib/plan-catalog.ts`): sempre economiza dois
  meses do mensal que o bar pagaria. Mensal ou anual da assinatura vem de
  `stripe_subscription.billing_interval`, que o plugin grava
  (`getMySubscription().billingInterval`); `billedPlan` dá o preço e o "/ano" ao card
  do plano, ao placar e ao recibo. **Troca de plano no cartão fica no intervalo da
  assinatura**: o hook do `/subscription/upgrade` recusa `annual` diferente do
  `stripe_subscription.billing_interval` da assinatura viva
  (`changesBillingInterval`, `BILLING_INTERVAL_MISMATCH`), e a `/plan` manda o do
  assinante. Sem isso a anual virava mensal com o cupom de R$ 280 em cada fatura.
  Mudar entre mensal e anual no cartão não tem caminho no app.
  **O cupom de fundador acompanha o intervalo do preço** (dono, 15/11/2026: os dois
  cupons valem em todos os planos, mensais e anuais, sem `applies_to`): o portal do
  Stripe deixa trocar de preço fora do nosso hook, então o webhook troca o cupom de
  fundador que não bate com o intervalo pelo do intervalo certo
  (`fixFounderCouponInterval`, `stripe_founder_coupon_interval_fixed`), mantendo os
  outros descontos e com chave de idempotência por desconto errado. Stripe recusando
  o cupom certo (o `eM7dQpMF` com teto esgotado, por exemplo), o errado sai assim
  mesmo e o bar fica sem desconto de fundador até o dono resolver
  (`stripe_founder_coupon_interval_refused` no log): o cupom do outro intervalo nunca
  fica.
- **Vagas de fundador são do app** (`founderSeatCount`, `FOUNDER_SEATS` = 100): linhas
  de `subscription` com o desconto de fundador (R$ 28 ou R$ 280; cartão e Pix, uma por
  bar), também com a assinatura encerrada. `times_redeemed` do Stripe não conta: a
  troca de cupom acima resgata de novo e contaria o bar duas vezes. O cupom no Stripe
  só diz se a oferta segue (`valid`); o `max_redemptions` dele, se houver, encerra a
  oferta antes do teto do app.
- **Rotas do plugin que o app recusa** (`billing-access.ts`): `/subscription/cancel`
  e `/subscription/restore` (404; o cancelamento é pelo portal,
  `createSubscriptionCancelUrl`) e `metadata` no corpo do `/subscription/upgrade`
  (o plugin a mescla na assinatura, e o webhook lê dali `founderCoupon` e
  `pixUpgradeCents`). `/subscription/success` fica: é a volta do checkout.
- **Teste grátis nasce no cadastro, sem cartão**: 90 dias para todo bar novo,
  contados de quando ele vai ao ar no `completePub` (`ONBOARDING_TRIAL`, em
  `packages/api/src/lib/plan-limits.ts`), no plano que a rotina do cadastro recomenda
  (`recommendPlan`, `packages/api/src/lib/pub-routine.ts`; ver "Cadastro do bar e
  primeiro valor"). Cliente anterior, sem rotina, nasce no Elite. Quem contrata antes
  do fim herda a data: o checkout manda `trial_end` e o Stripe só cobra quando o teste
  acabaria (`packages/auth/src/stripe-checkout.ts`).
- **Um teste por e-mail** (dono, 20/11/2026): `trial_grant` guarda o HMAC do e-mail
  normalizado (sem `+etiqueta`, sem os pontos do Gmail) e do endereço, sem FK para a
  conta, e sobrevive à exclusão (`lib/trial-grant.ts`). E-mail que já ganhou o teste:
  o `completePub` cria o bar sem assinatura e fora do ar, responde `trial: false`, e
  web e app vão ao plano sem prometer teste (`onboarding.trialAvailable`). No Houdini,
  a ficha do bar tem "Liberar teste" (`adminBars.startTrial`, Grimório
  `bar.start_trial`) e o aviso "Mesmo endereço de um bar anterior", que não bloqueia.
  Vale a partir do deploy: contas anteriores não têm linha.
- **O teste do cadastro vale para qualquer plano** (WEB-358): o dono escolhe o do teste
  depois do primeiro jogo e troca em `/plan` ("Testar o X grátis"), sem cartão e
  quantas vezes quiser, por `pub.changeTrialPlan`. Só `subscription.plan` muda (e
  `bar.trial_plan_chosen_at`, a primeira vez); o fim do teste é o mesmo. Com
  assinatura no Stripe ou teste vencido a troca é recusada: o caminho é contratar.
  No Starter o limite de jogos conta por mês, de trás para frente a partir do fim do
  teste (`getEventCreationPeriod`), e **o primeiro jogo que o bar publicou na vida não
  conta** ("por conta da Onside", `countedTowardsLimit` em
  `lib/event-creation-policy.ts`).
- **Teste do cadastro vencido tira o bar do ar** (WEB-357): sem assinatura no Stripe e
  com o período encerrado, a reconciliação diária (`reconcileBarPlans`, em
  `packages/api/src/lib/bar-plan-sync.ts`) desliga `bar.is_active` junto com o
  rebaixamento de plano — então há até um dia entre o vencimento e a saída do ar.
  Contratar um plano religa o bar pelo `applyStripeSubscription`. `past_due` não entra
  nessa regra: continua no ar com os recursos do Starter.
- **Excluir a conta encerra a assinatura no Stripe** (WEB-336): assinatura viva não
  bloqueia mais a exclusão; o servidor cancela no Stripe e só então apaga a conta, e se
  o Stripe falhar nada é excluído (`packages/auth/src/account-deletion.ts`).
- **Motivo do cancelamento** (WEB-445): "Por que está cancelando?" grava em
  `subscription_cancel_reason` ao abrir o portal (intenção). Só quando o webhook vê a
  assinatura agendada para acabar ou encerrada o último motivo do dia antes do pedido
  (`canceled_at`) vai a `cancellation_details` no Stripe (`stripe-sync.ts`), sem
  sobrescrever o que o portal trouxe. Lista e feedback do Stripe em
  `packages/db/src/cancel-reasons.ts`.
- **Nome e empresa da assinatura vêm do cadastro, não do checkout** (WEB-328): o
  checkout não pede nenhum dos dois. Antes de a sessão abrir, o cliente do Stripe
  recebe `user.name`, `bar.name` e, se ainda não tiver endereço, o do bar
  (`stripe-checkout.ts`); no `checkout.session.completed` os nomes são regravados
  (`stripe-sync.ts`). O checkout hospedado não mostra esses dados preenchidos: o
  endereço de cobrança é digitado na primeira compra. `/plan` avisa em nome de quem
  a assinatura sai. Cobrança sempre em BRL (Adaptive Pricing desligado na sessão).
- **Dados da nota** (WEB-444): razão social, CNPJ e e-mail para notas em
  `/admin/billing`, nas colunas `bar.legal_name`, `cnpj` e `invoice_email`, por
  `pub.updateInvoiceDetails`. Com cliente no Stripe, ele recebe os três antes do banco
  (recusa ou Stripe fora do ar não grava nada): a razão social vira a empresa no lugar
  do nome do bar, o CNPJ o único `br_cnpj` e o e-mail o do cliente (vazio volta ao de
  acesso). O checkout e o fim dele mandam o que estiver preenchido. CNPJ conferido pelo
  dígito, com letras ou só números (`@findsports_oficial/db/cnpj`).
- **Cobrança não tem chave em `app_config`** (WEB-233): a contratação está sempre
  aberta, o teste do cadastro é a constante acima e o cupom de fundador é
  `FOUNDER_COUPON_ID` (`stripe-checkout.ts`), o mesmo id no sandbox e em produção.
  Todo checkout novo sai com ele enquanto o Stripe o der como válido e houver vaga
  (`founderSeatCount`); esgotado, expirado ou inexistente na conta, o checkout segue
  a preço de tabela (`usableFounderCoupon`). A oferta acaba no painel do Stripe, não no app.
- **Pix Automático pela AbacatePay** (11/11/2026): `ABACATE_PAY_API_KEY` (`abc_dev_`
  é o Modo Teste; `abc_prod_` só em `onside.sh`) e `ABACATE_PAY_WEBHOOK_SECRET`; sem a
  chave o Pix some das telas. Cliente em `packages/auth/src/abacatepay.ts`, produtos
  achados por `externalId` (`<plano>_monthly` e `<plano>_founder_monthly`: o cupom não
  vale no Pix, o preço de fundador é o produto). `subscription.provider = 'abacatepay'`.
  O webhook (`/api/abacatepay/webhook`, segredo + HMAC) relê a assinatura na AbacatePay
  (`applyPixSubscription`, `pix-sync.ts`), como no Stripe. O segredo vale só pelo
  cabeçalho `X-Webhook-Secret` (a AbacatePay o manda também na query, que vai ao log).
  Bar, plano, fundador e intervalo saem do checkout da assinatura lido na AbacatePay
  (`checkoutId`: `externalId` e produto, `trustedPixRef`), nunca do corpo; corpo ou
  produto que não bate vai ao log (`pix_webhook_untrusted`) e responde 200, sem reenvio. As 100 vagas de fundador
  somam cartão e Pix (`founderSeatCount`). Checkout de fundador só nasce com vaga, mas
  checkout aberto não reserva vaga. **Pago depois de esgotar, o preço de fundador
  é honrado** (dono, 15/11/2026: sem aviso de esgotado antes de pagar, vale o
  preço de fundador; com aviso, preço cheio, e o Pix hoje não tem esse aviso): o
  webhook grava o desconto mesmo passando de 100 e registra
  `pix_founder_seat_overflow` (a conta só serve ao log, sem lock: dois pagos ao
  mesmo tempo podem escapar dele). Conta que não fecha (Stripe sem responder, sem
  `STRIPE_SECRET_KEY`, ou o banco) não trava o aviso: vai ao log como
  `pix_founder_seat_unverified`, com o motivo. A AbacatePay só cancela na hora: o painel
  grava `cancel_at` no fim do mês pago e `reconcileBarPlans` encerra depois. Trocar de
  plano no Pix é uma autorização nova (a anterior é cancelada). **No teste do
  cadastro o Pix espera o fim dele** (dono, 11/11/2026): a AbacatePay não agenda
  débito, então `pub.schedulePixAfterTrial` só grava `subscription.pix_after_trial_at`,
  e e-mail (3 dias antes e no último dia, `sendPixTrialReminders` na rotina
  `bar_notices`) e painel pedem a autorização; "Autorizar agora" encerra o teste.
  O checkout não recebe CPF nem CNPJ: a AbacatePay pede "CPF ou CNPJ" de quem paga
  (a empresa ou o dono). **Configuração da conta:** `bun run pix:setup` cria o webhook
  deste endereço com o segredo do ambiente (a API não devolve o segredo, então ele nasce
  daqui) e `bun run pix:check` confere produtos e preços, o webhook, o endpoint publicado
  (aviso assinado com o segredo local: 200 é o mesmo segredo do Worker, 401 é outro) e
  se a conta aceita assinatura com Pix (abre e apaga um checkout). Para produção, rode
  com `ABACATE_PAY_API_KEY`, `ABACATE_PAY_WEBHOOK_SECRET` e
  `PUBLIC_APP_URL=https://www.onside.sh` no ambiente. Aviso recusado vai ao log como
  `pix_webhook_rejected`, com o motivo: a AbacatePay não reenvia 401.
  **A leitura da AbacatePay atrasa** (GET de assinatura e listagens mostraram o estado
  antigo por ~1 min no Modo Teste): aviso que a leitura contradiz (pago com `PENDING`,
  cancelado com `ACTIVE`) responde 500 para ser reenviado (`readLagsBehind`), e nada
  de invalidar checkout pela listagem: o pendente fica em `subscription.pix_checkout_id`
  e o seguinte o apaga (`replacePendingPixCheckout`). A situação (`active`/`past_due`)
  sai do fim do ciclo pago, não da ordem dos avisos (`pixStanding`).
  **Pix anual** (dono, 14/11/2026): produtos `<plano>_yearly` (R$ 970, 1.470, 2.970)
  e `<plano>_founder_yearly` (R$ 690, 1.190, 2.690), ciclo `ANNUALLY`, achados por
  `externalId` como os mensais; `pix:setup` cria os que faltam e `pix:check` confere
  todos. O checkout anual marca o `externalId` com `:y` no fim (sem ele, mensal),
  e o webhook grava `subscription.billing_interval = 'year'` e, no fundador, o
  desconto do ano (280, `pixFounderDiscountReais`), como o cartão anual. O intervalo
  do Pix mora em `subscription.billing_interval` (o do cartão segue em
  `stripe_subscription`, `readBillingInterval`): `pub.schedulePixAfterTrial({ annual })`
  o grava no teste do cadastro, e o lembrete e o "Autorizar agora" usam o do ano. No
  `/plan`, o anual passa pela janela "Como você quer pagar?" com cartão e Pix, e quem
  paga no Pix troca de intervalo por uma autorização nova (`startPixCheckout` com
  `annual`; a anterior é cancelada, como na troca de plano). Na subida do Pix anual
  para o cartão, o mensal atual é o ano em 12 (`pixMonthlyReais`).
  **Do Pix para o cartão** (WEB-536): em `/plan`, quem paga por Pix vê o cartão na
  janela "Como você quer pagar?" (troca de plano, ou "Passar para o cartão" no mesmo
  plano; mensal ou anual). A sessão é nossa, não do plugin (`startCardFromPix`, via
  `pub.startCardFromPix`; o `/subscription/upgrade` recusa Pix ativo,
  `blocksCardOverPix`): `trial_end` = fim do ciclo pago, e na **subida** a diferença
  (`pixUpgradeCents`, a mesma conta na tela: proporcional de mensal novo − mensal do
  Pix, preços pagos de fato, anual = 10/12, pelo resto do ciclo pago: um mês, ou
  12 no Pix anual) vai como item avulso, que o Stripe cobra
  na tela do checkout (dono, 14/11/2026: a troca só vale com a diferença paga).
  Cartão recusado não cria assinatura; voltando sem concluir, `/plan?troca=cartao`
  diz que nada mudou e pede outro cartão. Com a diferença na sessão, o cupom de
  A sessão leva `cardFromPix` na metadata, e o webhook cancela a assinatura do
  cartão que chega sobre Pix vivo sem ele (um checkout do plugin aberto no teste do
  cadastro e pago depois do Pix; `pix_card_over_pix`), e o bar segue no Pix.
  fundador vai na metadata e o webhook o aplica (`applyUpgradeCoupon`), só com
  `pixUpgradeCents` e só o cupom de fundador do intervalo da assinatura
  (`upgradeCouponFor`); outro vai ao log (`pix_upgrade_coupon_untrusted`). No webhook,
  a ordem é: primeira fatura paga (`upgradePaid`; sem ela a assinatura do cartão é
  cancelada e o bar segue no Pix), cupom, Pix cancelado na AbacatePay, linha do
  Stripe; falha na AbacatePay lança e o Stripe reenvia, com o bar no Pix. A
  assinatura entra no plugin pelo `customer.subscription.created`. Sem
  `ABACATE_PAY_API_KEY` a sessão é recusada: o Pix não seria cancelado. O fundador
  do Pix leva a vaga, e o `cancelled` do Pix que chega depois não é da assinatura
  atual e não derruba nada.

### Assinatura pela App Store (WEB-475, WEB-521)

O app vende o plano pela App Store com o Superwall; o servidor só fica sabendo pelo webhook
V2 dele, `POST /api/superwall/webhook` (`packages/auth/src/app-store-webhook.ts`, assinatura
svix com `SUPERWALL_WEBHOOK_SECRET`, `whsec_…`; sem ela responde 503).
`subscription.provider = 'app_store'`.

- **O bar é achado pelo id dele:** o app chama `identify(bar.id)` (UUID, vira o
  `appAccountToken` da Apple) e ele volta em `app_user_id`. Produtos: `<plano>_monthly` e
  `<plano>_founder_monthly` (a loja não tem cupom; fundador é o produto, e conta nas vagas).
- **Ordem:** os avisos chegam repetidos e fora de ordem; vale o maior `sequence`
  (`subscription.provider_sequence`).
- **Situação:** ativa e carência são `active`; cobrança em nova tentativa, `past_due`;
  vencida e revogada, `cancelled` com o bar fora do ar. Ativa sem renovação grava `cancel_at`.
- **Uma assinatura por bar:** com a da App Store em vigor o site não abre checkout, portal
  nem Pix (`onAppStore`, código `APP_STORE_SUBSCRIPTION`), e checkout do site pago depois é
  cancelado. Compra na loja sobre assinatura viva do site não vale
  (`app_store_over_live_subscription` no log). O upsert do Stripe e do Pix só grava com a
  App Store fora de vigor (`notOnAppStore`), senão falha e o reenvio cancela a do site;
  o que já foi pago nela é estornado à mão, pelo log. Restaurar em outra conta leva a assinatura.
- **Gerencia onde comprou:** o site mostra "Assinatura pela App Store", sem pagamento nem
  dados da nota (nota só para quem assina pelo site).
- **Excluir a conta espera** a pessoa cancelar na Apple (`renewsOnAppStore`): o servidor
  recusa e o app abre `app/cancelar-assinatura.tsx`. Cancelada, libera na hora, e o que
  resta do período pago se perde (dono, 29/12/2026).
- **Sandbox** (TestFlight, revisão da Apple) em `onside.sh` só vale para conta de teste
  nossa, `+qa` no domínio `onside.sh` (`acceptsSandbox`): em provedor aberto qualquer um
  cria um `+qa`.
- O "realizado" do Houdini não soma a App Store, e a projeção a mostra antes da comissão.

### Painel do bar no web (`/admin`)

Desenho aprovado pelo dono em 29/12/2026 ("a semana pronta"); a pele está em
`DESIGN.md`, "Painel do bar". Tudo em `apps/web/src/components/painel/`:

- **Casca** (`painel-shell.tsx`, `casca.css`): o nome do bar abre o que não é do dia a
  dia (Quem vai, Validar código, Plano e cobrança, Configurações, tema, sair); quatro
  abas (Hoje, Jogos, Desempenho, Meu espaço), que no celular descem para o pé; e "Novo
  jogo", que vale em toda tela (`novoJogo` em `routes/admin.tsx`): sem vaga ou sem plano
  ele não abre a folha, avisa o motivo com o caminho. `/admin/mais` só redireciona.
- **CSS:** classe `pm-` é peça do desenho novo (`mesa.css`, `casca.css`, `hoje.css`,
  `oferta.css`), `pn-` é a das telas de antes, já na mesma pele (`painel*.css`). Tudo sob
  `.pn3`. O `Dialogo` e o aviso do sonner moram no `<body>`: a pele deles no painel é
  `body:has(.pn3:not(.tc-pn))`, em `painel.css`. O painel passa de celular a computador
  em 700 px, nas duas famílias: tablet em pé (744 a 834) é o computador em colunas
  estreitas, e quem o confere é `tests/pub-admin/tablet.e2e.ts`.
- **Hoje** (`hoje.tsx`; contas em `hoje-semana.ts`): os próximos 7 dias numa lista só, os
  jogos do bar e as sugestões. Sem nada no ar, a semana vem marcada e um botão põe tudo no
  ar; com jogo no ar, tocar na bolacha põe ou tira na hora (`hoje-lista.tsx`). O que o
  dono decidiu e ainda não é dado do servidor (tirou uma sugestão, corrigiu a hora, "Vai
  passar") fica no navegador, por bar e por semana (`semana-local.ts`). De 3 h antes do
  jogo até o fim dele, com alguém marcado, o Elite vê o balcão em cima (`porta.tsx`);
  jogo ao vivo sem ninguém marcado vira o convite para o próximo, com o QR. Sem jogo e
  sem sugestão, a cena com o Jules. Com o bar fora do ar a semana volta a "pronta", sem
  pôr no ar nem divulgar, mesmo com jogo já publicado.
- **Um jogo, uma linha:** a linha é o dia de Brasília e o título (`chaveDe`), então
  corrigir a hora ou pôr no ar não a duplica nem perde o que o dono escolheu. A sugestão
  some quando o bar já tem aquele jogo no dia, no ar ou em rascunho, também com outra
  hora (`catalog.ts` e `nearby-bars.ts`, em `packages/api/src/lib/game-suggestions/`), e a
  dos bares perto cede à do catálogo (`sameSuggestion`).
- **O recado** (`recado.tsx`): um por tela, com o Jules na forma do assunto. A ordem em
  Hoje está em `hoje.tsx`: espalhar o cartaz, confirmar o jogo de hoje que tem gente, o
  alerta de perfil, "Tudo pronto por hoje". Zero não aparece para o dono: sem número, a
  tela diz o que fazer.
- **Avisos do plano** (`avisos.tsx`): bar fora do ar, limite de jogos, plano parado e, só
  nos últimos 14 dias, o fim do teste do cadastro.
- **Tirar do ar:** `pub.updateEvent({ publish: false })` devolve o jogo a rascunho. Quem
  tinha marcado recebe e-mail e push, uma vez por pessoa e jogo
  (`lib/event-called-off.ts`, `bar_notice` com `<jogo>:<pessoa>`: se o jogo volta e cai de
  novo, só quem marcou depois é avisado), e vê o aviso em Minha agenda; a presença e o
  código ficam, para o caso de o jogo voltar, mas `readMyGames` só devolve o código com o
  jogo no ar. "Não vai", no recado, pede a mesma confirmação. **Excluir** um jogo no ar que
  ainda não começou avisa do mesmo jeito (`pub.deleteEvent`, que lê quem marcou antes de
  apagar). Lista que lê presença (pós-jogo, chamado de amigo, próximo jogo do amigo,
  "Faltou lançar?", quem vai, números do bar) filtra `event.published_at`: jogo fora do ar
  não conta.
- **Canal do jogo:** `event.channel` (até 40 caracteres, opcional), escrito no "Novo jogo"
  e corrigido em Hoje.

### Divulgar: cartaz, link curto e prévia

- **O cartaz** é uma árvore de nós só (`packages/api/src/lib/share-card/card.ts`, de um
  jogo, e `week.ts`, da semana). A página a desenha (`painel/cartaz.tsx`, medidas em
  `cqw`) e o servidor a transforma em PNG (`render.ts`, satori e resvg em WebAssembly):
  `/api/share/card.png` e `/api/share/week.png`, abertos. O cache da borda é pelo que a
  imagem mostra, não pelo endereço (`pngResponse`, `http.ts`): mudou o jogo, a imagem nova
  sai na hora, e parâmetro inventado na URL não desenha de novo. As escolhas são listas
  fechadas (`packages/db/src/share-card.ts`): nada de texto livre, porque promoção no
  cartaz só sai da oferta da casa do Elite. A chamada que não vale para o jogo ("Telão e
  som ligados" sem os dois, "Hoje tem jogo aqui" em outro dia) vira a primeira que vale
  (`validShareCalls`, na folha e na imagem). "N vão" só no Elite: o dono vê a partir de 5,
  quem não é do bar, do piso público (15).
- **Letra do cartaz:** as fontes só têm o latim básico, então todo texto passa por
  `printable` (`metrics.ts`): emoji sai, "Świątek" vira "Swiatek". `fitLines` nunca passa
  das linhas nem da altura pedidas (corta com "…"), e `markRoom` dá a folga do acento e da
  cedilha na altura de linha justa.
- **O link** é `/j/<código>` (tabela `share_link`, com as escolhas do cartaz e `opens`):
  conta quem abriu, menos robô de prévia, e leva a `/bar/<slug>?jogo=…&ref=…`, cuja prévia
  no WhatsApp é o mesmo cartaz. O da semana é a página do bar com `?ref=semana`. O `ref`
  do jogo não vai ao PostHog (`semDadosSensiveis`): a política diz que não guardamos quem
  abriu.
  `share.sheet` é aberta (visitante divulga como torcedor); `share.eventOpens` é
  do dono.
- **O gerador é pesado e só entra por `import()`**: a página do bar o carrega apenas com
  `?jogo=` ou `?ref=semana` (`functions/public-bar.ts`). Import estático ali quebrou
  `/bar/<slug>` no build (ciclo de chunks com o `qr.js`), sem aparecer no `vite dev`. Os
  `.wasm` do Worker são importados em `wasm.worker.ts`, pelo `worker.ts`; no Node,
  `wasm-slot.ts` os lê do disco.

### Alerta de perfil do bar

Um aviso por vez no painel (web e app) sobre o que falta no perfil, numa fila fixa:
`horario` (sem `opening_hours`), `whatsapp` (telefone com 10+ dígitos sem "aceita
WhatsApp"), `oferta` (só Elite vigente), `cardapio` (Pro e Elite vigentes), `descricao`
(nem aprovada nem em revisão) e `times` (nenhum time da casa). Chaves em
`packages/db/src/profile-alerts.ts`; regras em `packages/api/src/lib/profile-alert.ts`;
`pub.getProfileAlert` (`{ alert }`) e `pub.dismissProfileAlert`. "Agora não" vale 3 dias
na conta do bar (`bar_profile_alert.dismissed_until`). A leitura grava `shown_on` (dia de
Brasília): se o assunto mostrado hoje saiu da fila (resolvido, dispensado ou fora do
plano), nada aparece até amanhã, sem mexer nas mutations de cada campo. Bar fora do ar
não tem alerta.

No web ele é o recado do Jules em Hoje, e só lá (`components/painel/alerta-perfil.tsx`,
`useAlertaDePerfil`): título, porquê e o botão que leva a Meu espaço no campo
(`/admin/meu-espaco#esp-hor`, `#esp-wpp`, `#esp-oferta`, `#esp-menu`, `#esp-desc`,
`#esp-tdc`; `irParaCampo` rola e foca). O da oferta já traz as ofertas prontas para
escolher ali. O X é otimista, com o aviso "Lembramos de novo em <dia>"; falha devolve o
alerta. Aparece com a semana no ar e cede ao "Primeiros passos", ao passeio, ao balcão em
dia de jogo e aos recados de espalhar e de confirmar o jogo de hoje. Só lê quando pode
mostrar (a leitura grava `shown_on`); erro não mostra nada. Meu espaço e Times da casa
invalidam `getProfileAlert` ao salvar.

No app (`apps/mobile/components/profile-alert.tsx`, `useProfileAlert`): `view` no topo do
conteúdo de Hoje, Jogos, Quem vai, Desempenho e Configurações do bar (não em Meu espaço),
`toast` na raiz da tela. Cores `warn*` na `PALETTE`. Erro ao ler não mostra nada. **O app
só mostra o que resolve** (dono, 16/11/2026): pede `getProfileAlert({ skip: ['whatsapp',
'cardapio'] })`, e o servidor tira os dois só daquela leitura (o seguinte aparece no lugar;
pulado não conta como resolvido na regra do `shown_on`, então o web segue com o dele). O
link de horário e oferta abre `completar-perfil?passo=3`, o de descrição `?passo=2` (um
passo só: salvar, "Depois" e voltar fecham a tela, sem a rotina; a oferta só aparece no
Elite vigente, o mesmo de quem recebe o assunto), e o de times Meu espaço
(`?aba=dados&secao=times`, rola até os times da casa).
O X some na hora, avisa "Tudo bem. Lembramos de novo em <dia>." e, se o servidor recusar,
o alerta volta. Mutation que resolve um assunto já vence o cache inteiro (`query-client.ts`).

### Avisos por e-mail do bar (WEB-441)

Em `/admin/configuracoes` → Avisos por e-mail o dono liga e desliga três e-mails
(`bar.notice_*`, `pub.updateNotices`, interruptores que gravam na hora; padrões do
design 2b: resumo e jogo lotando ligados, grade vazia desligada). Regras, textos e envio
em `packages/api/src/lib/bar-notices.ts`, pelo `sendEmail` de sempre:
- **Resumo da semana** e **grade vazia** saem às segundas pelo cron diário (rotina
  `bar_notices` em `lib/jobs.ts`, a última do `runScheduledJobs`, 01:00 de Brasília;
  nos outros dias ela não faz nada). Só bar no ar. Presenças e códigos só no resumo do
  Elite (`bar.plan`). Com os dois ligados e a semana vazia vai só o resumo.
- **Jogo lotando** sai na marcação (`setAttendance`) que passa de 20, uma vez por jogo,
  depois da resposta (`runInBackground`). O e-mail não diz o número exato.
- **Fim do teste** (PRO-7, dono em 17/12/2026; os Termos de Uso prometem): bar no ar no
  teste do cadastro sem assinatura e sem Pix agendado recebe "Seu teste acaba em DD/MM"
  com pelo menos 7 dias de antecedência (`sendTrialEndNotices`, rotina `bar_notices` de
  todo dia): a janela é de 8 dias (`TRIAL_END_NOTICE_WINDOW_MS`, os 7 mais o intervalo do
  cron), então a primeira rodada que pega o teste ainda está a mais de 7 dias do fim;
  cron perdido avisa depois, com menos. Uma vez por teste (`bar_notice` com o dia do
  fim). O e-mail diz a data do fim, não quantos dias faltam. Sem interruptor: é
  operacional. Quem agendou o Pix recebe só o lembrete do Pix.
- `bar_notice` (bar, tipo, semana ou jogo) garante uma vez só; envio recusado apaga a
  linha e a falha sobe para o `job_run` (Bastidores do Houdini, que roda a rotina na
  hora e só manda o que faltou).
- "Notificações no celular" segue "em breve".

### Números do painel para todos os planos (WEB-449)

A série diária do Desempenho é de todos os planos: `dailyProfileViews` e
`dailyHighIntentActions` (WhatsApp, rota e telefone já somados por dia, então o plano sem
os canais não vê a divisão). O card "Interesse de hoje" do app (`app/(bar)/casa.tsx`; o
web não o tem mais) é `commercialAnalytics.getMyWeekdayInterest`
(`lib/commercial-analytics/weekday-interest.ts`): pessoas interessadas no dia da casa,
da meia-noite até agora, contra a média da mesma janela nas quatro semanas antes (cabem
nos 30 dias do Starter; semana de antes de o bar existir não entra; com menos de duas,
"—").

A retenção do plano (`maxDaysRetention`: 30 dias no Starter, 365 no Pro) é contada a
partir de hoje, não só pelo tamanho da janela: `assertAnalyticsPeriodAllowed` recusa
início antes dos últimos N dias de Brasília no overview e no breakdown por jogo, com um
dia de folga (o painel calcula o período uma vez, e a aba aberta desde antes da
meia-noite pede o início de ontem). O período personalizado do Desempenho para nos N
dias exatos.

### Origem do cadastro e Anúncios do Houdini

Link de anúncio com `utm_source`/`utm_medium`/`utm_campaign`: o middleware de
`apps/web/src/start.ts` (`applySignupOrigin`) guarda as etiquetas no cookie
`onside_origem` (30 dias, só as etiquetas, o último link ganha), e o
`databaseHooks.user.create.after` do auth grava `signup_origin` no cadastro pelo web
(`packages/auth/src/signup-origin-record.ts`; regra pura em
`packages/db/src/signup-origin.ts`). Não depende do aceite de cookies de análise
(política de privacidade, seção de cookies, "De origem do cadastro"); cadastro pelo
app não entra. `/houdini/anuncios` (`houdini.ads`) soma por campanha cadastros,
e-mail confirmado, onboarding e bares no ar, ao lado de gasto, impressões e cliques
que o admin copia da Meta (`ad_campaign`, `houdini.ads.setNumbers`, Grimório
`ad.set_numbers`): a Onside não lê a API de anúncios.

### Baixar meus dados (WEB-418)

`account.requestExport` monta o JSON no servidor e o manda de anexo para o e-mail da
sessão: para o bar, conta, bar (com os dados da nota), plano, jogos (com o canal) e os
links de divulgação que criou, nada de torcedor; para quem não é bar, perfil,
preferências, bares salvos, jogos, avaliações e os links que criou (o web não tem amigos
nem conquistas, e o arquivo não inventa essas seções). Um pedido a cada 24 h
por conta (`rate_limit`, chave `data-export:user:<id>`): o segundo volta
`TOO_MANY_REQUESTS` com a frase para a tela, e envio que falha devolve o pedido. No
painel, Configurações → Privacidade → "Pedir arquivo". Testes de integração e E2E não
mandam e-mail: dublê da API (`fakeEmailApi`) e outbox do E2E.

### Avaliação do bar (WEB-398, WEB-408, WEB-451)

"Voltaria para ver jogo aqui?", presa a um jogo (`bar_rating`, uma por bar, torcedor e
jogo). Junto vão "O que pesou?" (seis etiquetas de `RATING_REASONS`,
`packages/api/src/lib/rating-reasons.ts`, id nunca reusado), estrelas de 1 a 5,
comentário de até 280 e "Mostrar meu nome" (`identified`; limites em
`@findsports_oficial/db/rating-limits`). Quem pode responder: quem mostrou intenção de ir
àquele jogo (rota, WhatsApp ou telefone, "Vou assistir aqui" ou check-in), depois do fim
e por 14 dias. As regras moram em `packages/api/src/lib/post-game.ts` (`postGame.pending`,
`answer`, `undo`: "Você foi?" e "Voltaria?" numa fila só, a resposta numa transação). No
web, os cards antigos do `/dashboard` seguem em `ratings.submit` e `attendance.report`,
que agora são adaptadores dela; o servidor aceita a avaliação sem estrelas (o app novo as
exige na tela), e o card do web não as pergunta.

- **Só a verificada entra na nota** (WEB-408): código validado no balcão (e não desfeito)
  ou check-in "Estou aqui" (`attendance.checkIn`, `lib/check-in.ts`: até 150 m do bar, na
  janela do código, um por jogo, dois por dia de Brasília, `TOO_MANY_REQUESTS` acima;
  o web não tem tela, quem chama é o app). **Check-in só verifica com a conta de 7 dias
  ou mais na hora dele** (relatório de vulnerabilidades, dono em 20/11/2026: GPS se
  falsifica; `checkInVerifies`, migration 0101); o de conta nova segue como visita
  (conquistas, ranking). `bar_rating.verified` é do banco (triggers das migrations 0083 e
  0101: a regra de `lib/visits.ts` menos esse check-in); `rating_count`, `rating_positive`
  e `rating_stars_*` do bar contam só as verificadas. A 0083 recontou os bares: quem só
  tinha avaliação sem código validado ficou sem nota pública; a 0101 recontou de novo.
  A ficha do bar no Houdini avisa a semana com 3+ verificadas de contas com menos de 30
  dias (`adminBars.ficha().youngRaterWeeks`).
- **Piso público: 5 avaliações verificadas** (`RATING_PUBLIC_FLOOR`, `lib/rating.ts`,
  decisão do dono para não expor o bar com uma única negativa). Abaixo dele nada da nota
  sai na leitura pública: nem %, nem estrelas, nem "O que pesou?", nem comentários. Vale
  para `pubs.getById` (`rating`, `ratingReasons`, `reviews`), a busca e a ordenação por
  nota, e o `app_config` `rating.public_display` continua por cima. Com ela desligada, a
  nota também sai da ordem padrão da busca (a qualidade vale 0 em `linear.ts` e
  `tiered.ts`): o `nextCursor` leva a chave da ordem em base64 legível.
- **Comentário passa pela revisão da Onside** (`/houdini/revisao`,
  `adminReview.decideComment`, decisão no Grimório como `bar.rating_comment_*`). Recusado
  não aparece em lugar nenhum e o torcedor não é avisado; o resto da avaliação vale.
  Comentário trocado volta à revisão; o mesmo texto reenviado guarda a decisão.
- **Leitura**: `readRatingList` (`lib/rating-list.ts`). A pública ("O que dizem",
  `pubs.getById().reviews`) traz os 3 mais recentes verificados e aprovados, com nome só
  de quem quis. O dono (`pub.getMyRatings`) vê todas desde a primeira, com a nota das
  verificadas, a média das estrelas, quantas não verificadas ficam fora (`unverified`),
  o comentário aprovado e `commentPending` (há comentário esperando, sem o texto). No
  painel é "Voltariam pra assistir aqui?", em Meu espaço (`ListaDeAvaliacoes`,
  `components/painel/avaliacao.tsx`), com o selo "Não verificada".

### Oferta da casa por jogo (WEB-422, WEB-464)

Só Elite. `bar.house_offer` é a padrão (Meu espaço e Revisão do cadastro, com as
sugestões e a prévia da 28f; **sem prazo**). Cada jogo pode trocar (`event.house_offer`)
ou desligar (`event.no_house_offer`, "sem oferta neste jogo"); nulo e falso herda a
padrão. A regra é `effectiveHouseOffer` (`packages/api/src/lib/house-offer.ts`) e vale
em tudo: `pubs.getById` devolve `events[].houseOffer` já resolvida (a `houseOffer` do
topo é a padrão, para o app anterior), o código do balcão copia a deste jogo em
`offer_snapshot` e o filtro "Oferta da casa" da busca olha o jogo que casa
(`jogoComOferta`, em `pub-search/shared.ts`). O painel troca pela folha da oferta
(`FolhaDaOferta`, `components/painel/oferta-folha.tsx`: ofertas prontas em desenho,
"Outra" para escrever, e onde vale), aberta de Hoje, de Meu espaço (grava na hora, fora da
barra de salvar) e do jogo aberto em Jogos; também no "Novo jogo"/"Editar jogo" e no
interruptor do jogo aberto (`pub.createEvent`/`updateEvent`, campos `houseOffer` e
`noHouseOffer`, recusados fora do Elite).

### Código do balcão pela comanda (WEB-412)

Opção do bar Elite, **desligada por padrão** (`bar.confirms_codes_later`), escolhida
junto da oferta em Meu espaço (Na hora / Depois do jogo, pela comanda), por
`pub.updateCodeConfirmation`. Ligada, a tela do código do torcedor fala com o garçom
("anote na comanda"), o card traz o recado pronto para a equipe, e o dono lança os
códigos anotados em `/admin/quem-vai` por `reservationValidation.logLate`, até 48 h
depois do fim do jogo (`getLateEntryWindow`). Acima da caixa, "Faltou lançar?"
(`reservationValidation.notLogged`) lista pelo nome quem marcou e não foi lançado, sem
ler `attendance_report`. O uso fica com `late = true` e `used_at` na
hora do lançamento: quem conta visita usa a data do jogo (`event.starts_at`). A Onside não confere se o cliente estava no bar: fraude é risco do bar,
decisão do dono. Bar "na hora" não lança depois. O alfabeto do código não tem O, 0,
I, 1 nem L (`CODE_ALPHABET`), para não confundir anotado à mão.

### IA (Workers AI, WEB-424; busca com IA, WEB-400)

Binding `AI` no `wrangler.jsonc` (produção e preview) e um AI Gateway por ambiente em
`AI_GATEWAY_ID` (`onside-prod`, `onside-preview`; **crie os dois no painel da Cloudflare**,
com o teto de US$ 40/mês e alertas em 50% e 80% no de produção). Sem Gateway em produção a
IA não chama nada. O `worker.ts` entrega o binding a `packages/api/src/lib/ai/binding.ts`; o
`vite dev` roda em Node sem ele, e em `development` a chamada vai pela API REST do Workers
AI com o token do login do `wrangler` e o Gateway `default` (o `getPlatformProxy` trava no
Bun). Toda chamada passa por `runAi` (`lib/ai/run.ts`): confere `ai.enabled` (desligada por
padrão, no `app_config`), o teto do mês somando `ai_run.cost_usd`, US$ 1,50/mês e 30
chamadas/dia por pessoa, manda `run_id`, `variant` e `feature` como metadados do Gateway e
grava uma linha em `ai_run`. A linha `running` nasce numa transação com
`pg_advisory_xact_lock` por pessoa, que relê o uso e confere os tetos de novo, e o chat
aceita uma mensagem por vez (linha `running` de mais de 5 min não segura): pedidos
simultâneos não furam os limites (`AiBlockedError` volta como a trava de sempre). Polegar
e ações vão em `ai_action` (abrir bar, Vou assistir,
rota, Ligar e WhatsApp da página do bar vinda da IA, WEB-427). Tetos e sorteio
(hash de usuário + teste, pesos em `ai.variant_weights`, que somam 100 em cada teste) são
puros em `lib/ai/limits.ts`; os valores dos tetos e limites moram em `ai.limits` no
`app_config` (padrão: US$ 40, US$ 1,50 e 30 chamadas por pessoa, 10 e 100 mensagens), e o
teto do Gateway de produção é à parte: subir um sem o outro não libera nada.

A tela "IA" do Houdini (`routes/houdini/_app/ia.tsx`, `houdini.ia.overview` e `runs`, só
admin) mostra a situação, os braços dos dois testes, quem mais gasta e o registro, e muda
`ai.enabled`, pesos e limites pelo `appConfig.set` (sem prazo, com confirmação e Grimório).
As contas estão em `lib/ai/report.ts`: conversa é a sequência da mesma pessoa no mesmo braço
sem pausa de mais de 30 min; converte com `ai_action` em até 24 h da resposta; a diferença
B − A sai com intervalo de 95% só com 100 conversas por braço e 5 com e 5 sem ação em cada.

O chat (`routers/ai.ts`, `lib/ai/chat.ts`) só consulta a Onside pelas ferramentas de
`lib/ai/chat-tools.ts`, que chamam `pubs.*` com a sessão do torcedor (máximo 3 por mensagem,
termina em `responder`); bar citado que nenhuma ferramenta devolveu sai da resposta.
Característica acima das 6 que a busca aceita não recusa o pedido (WEB-458): ficam as de
"Para ver o jogo", depois as outras na ordem do modelo, e o app acrescenta à resposta
quais ficaram de fora (`searchAmenities`, `withLeftOut`). Falha:
nova tentativa no mesmo modelo, depois o outro braço. Limite do chat: 10 por dia e 100 por
mês (Brasília), contando só resposta útil (`ai_run.useful`). Modelos e preços em
`lib/ai/models.ts`, com o raciocínio de cada um (`reasoningEffort`: o Gemini recusa `none`
e vai em `minimal`). Modelo de fora chamado sem Gateway responde `2021 Insufficient
balance`; pelo Gateway os cinco respondem (`packages/api/scripts/ai-smoke.ts`). No `vite
dev`, ligue `ai.enabled` no seu banco (cada mensagem chama os modelos de verdade e gasta
crédito; para testar sem rede, os testes dublam o modelo com `setAiBinding`). Só os modelos
decididos: nada de trocar por outro do catálogo sem o dono. Conjunto
offline (só roda com autorização e teto de custo): `packages/api/scripts/ai-chat-eval.ts` (34 pedidos: filtros certos, bares
inventados, tempo e custo).

**Recomendador com IA (WEB-426):** a afinidade da IA (`score` de 0 a 4 por bar,
15 primeiros do controle numa chamada) troca o eixo "Seu estilo" no `rankRecommendations`
(`context.affinity`); pedido, leitura e regra de falha em
`lib/recommendations/ai-affinity.ts`. **Fase 2, A × C** (dono, 14/11/2026: o B, Jev, saiu
por perder do controle no painel às cegas): `recommendations.today` sorteia o braço na
rodada nova do dia (`lib/recommendations/ai-round.ts`, hash do id + `recommender-2026-11`,
pesos A e C de `ai.variant_weights.recommender`; o peso do `b` é ignorado). Só com
`ai.enabled` **e** `ai.recommender_enabled` (nasce desligado; Houdini › IA › "O teste");
desligado, a rodada sai como sempre e nada vai a `ai_run`. **Só o app entra no teste** (dono, 14/11/2026): o app manda `x-onside-client: app` (`apps/mobile/lib/trpc.ts`, lido por `lib/client-app.ts`), e pedido do web cria a rodada no controle, sem `ai_run`. A rodada é uma por dia: se a pessoa abrir primeiro no web, o app lê a mesma rodada, fora da comparação. Ligado, toda rodada nova tem uma
linha em `ai_run` com o **mesmo `run_id` da rodada** (A: `assigned_model = 'control'`, sem
chamada), e as ações dos cards (`recommendation_event`, com o `runId` da rodada) chegam ao
braço sem coluna nova. No C a chamada vai pelo `runAi` com teto de 2,5 s por chamada
(`AFFINITY_TIMEOUT_MS`; não os 300 ms do ADR 0001: o Clef-flash mediu 3,3 s de p95 na
fase 1, e a espera só acontece na primeira abertura do dia, dono em 14/11/2026): erro tem uma nova tentativa no mesmo modelo,
demora e teto (`aiGate`) caem direto na ordem do controle, com `error`/`timeout` na linha.
Sem cache próprio: a rodada fica gravada o dia todo. O "Ampliar" (`refill`) segue só a
regra. A tela IA do Houdini lê A × C pela rodada (`readRecommender` em
`routers/houdini-ia.ts`): conversão por pessoa em 7 dias (Curti, rota, telefone,
WhatsApp, "Vou assistir" num card, ou visita num bar da rodada), Passo, queda para o
controle, custo por mil rodadas e a regra de parada (`recommenderStops` em
`lib/ai/report.ts`: queda > 2%, Passo do C 30% acima do A, teto do mês).
`bun packages/api/scripts/recommender-eval.ts` compara A, B e C em perfis sintéticos com
semente (trio que muda, Kendall, tempo, custo; `--out` grava o JSON do painel) com o modelo
dublado; o modelo de verdade só com `--live --max-usd <teto>` (autorização do dono).

**Chat em eventos (Rodada 24):** `ai.converse` é uma mutation que devolve um async iterable
(`ChatEvent`, `lib/ai/events.ts`, que o app importa como tipo): `run` primeiro (o `run_id`),
`step` ("Entendi o pedido",
"Achei o jogo", "Procurando bares que vão passar", "Comparar e ordenar", só os que o pedido
usa; numa busca, "Comparar e ordenar" chega já como `todo` e o app o mantém vazio no fim),
`tool` (`run` → `done`, ou `wait` na proposta), `bars` assim que a busca devolve (sai de
novo antes do texto se a resposta escolheu outros ou outra ordem: a última lista vale),
`text` com citação `[[n]]` (renumerada depois da conferência; fora do intervalo sai),
`proposal` e `done` (chips com `key` = `<argumento do pubs.search>:<valor>`, fontes,
até 3 sugestões, `thoughtMs`, `searches`). Trava, braços, reserva e `ai_run` são os do chat.
`marcar_vou_assistir` e `lembrar` só propõem: a proposta vira `ai_proposal` depois da linha
do `ai_run` e só `ai.confirm` executa (uma vez, só o dono; "Vou assistir" pelo
`setAttendance`, chamado por `createFriendCall`, lembrete por `recommendations.remind` com
`beforeMinutes: 180`, o "Me lembrar 3 h antes", que aparece em Avisos 3 h antes do jogo e,
com push (WEB-416), avisa nessa hora; sem `beforeMinutes`, o "Lembrar" de Bares pra você vale o dia;
cada ação grava `ai_action`; falha volta com `code` estável, `ConfirmFailure`). Só propõe
quando a mensagem pede (marcar, chamar, lembrar), e "Chamar" só com o nome escrito nela;
amigo é achado só entre os aceitos. O trabalho vai pelo `waitUntil` (`runInBackground`):
o app desconectar não perde o `ai_run` nem para a mensagem. Parar é explícito (WEB-430):
`ai.stop` com o `run_id` marca a linha `stopped` (ela nasce `running` no `runAi`), a próxima
chamada ao modelo não sai, a já feita fica no custo e a mensagem não desconta (não é útil).
Resposta pronta não para. A resposta sai com `Cache-Control: no-transform`,
para a compressão da borda não juntar os eventos. O app fala com
`ai.converse` pelo `httpBatchStreamLink` com o `fetch` de `expo/fetch` (`splitLink` em
`apps/mobile/lib/trpc.ts`). Fumaça contra um web rodando:
`packages/api/scripts/ai-converse-smoke.ts`.

**Conversa gravada das contas de teste** (dono, 09/12/2026): o servidor não guarda texto
da IA, com uma exceção. Admin, contas de QA (`+qa`, `*.test`, `@onside.local`) e os
e-mails de `ai.transcript_emails` (`app_config`, editável nos Feitiços; os testadores
internos do TestFlight entram ali, nunca no código) têm cada `ai.converse` gravado em
`ai_transcript`: o pedido, os eventos na ordem em que o app os recebeu e as ferramentas
com argumentos e resultado (`lib/ai/transcript.ts`). Fica 30 dias (`closeStaleRuns`
apaga). Leitura: Houdini › IA › Registro › ⋯ › "Ver a conversa"
(`houdini.ia.transcript`); no app em desenvolvimento, `busca-ia?replay=<run_id>`
repassa a conversa na tela (`ai.replay`, só de quem a fez ou de admin com 2FA).

### UI / Styling

Global styles and design tokens: `packages/ui/src/styles/globals.css`. Tailwind v4.

Add shared primitives (used across multiple apps):
```bash
npx shadcn@latest add <component> -c packages/ui
```

Add app-specific blocks: run shadcn CLI from `apps/web`.

Import shared components: `import { Button } from "@findsports_oficial/ui/components/button"`

**Acabamento de interface:** antes de mexer em tela, CSS, texto de tela ou animação (web
e app), e em todo pedido de revisão de design, use a skill `ui-polish`
(`.agents/skills/ui-polish/`): as regras da casa, a varredura do código (`scripts/scan.ts`),
a medição da tela renderizada em 1280 e 390, claro e escuro (`scripts/shoot.ts`), e a
passagem pelas skills de animação.

### Mapa

MapLibre GL JS com basemap Protomaps: archive `.pmtiles` no R2, tiles ZXY via
Worker `apps/tiles` em `tiles.onside.sh` (WEB-218). Componente em
`apps/web/src/components/app/onside-map.tsx`, estilo em
`apps/web/src/lib/map-style.ts`, glyphs e sprite em `apps/web/public/map/`.
**Antes de mexer em tiles, estilo ou rebuild, leia `docs/map-tiles.md`** —
runbook, deploy do Worker e armadilhas (URL absoluta para sprite/glyphs,
`maplibre-gl` fora do `optimizeDeps` do Vite).

### SEO

Nome do site no Google (JSON-LD `WebSite`/`Organization` da home), o que é
indexável, `robots.txt` e favicons: **leia `docs/seo.md` antes de mexer em
`<title>`, `head`, sitemap ou ícones.**

### Página pública do bar (`/bar/$slug`)

Aberta sem login (decisão do dono, 05/11/2026, que revoga "web só para bares" nesta
página) e indexável com o bar no ar. Endereço `/bar/<nome-e-bairro>-<8 hex do id>`
(`packages/db/src/bar-slug.ts`): quem resolve é o prefixo; nome diferente redireciona
301 para o atual, prefixo que bate em mais de um bar é 404 (teto anotado lá; o caminho
é uma coluna `slug`). `/pub/<id>` antigo (QR, WhatsApp, app, painel, Houdini) responde
301 para o canônico. O HTML do servidor sai de `readPublicBarPage`
(`packages/api/src/lib/public-bar-page.ts`, pela server function `functions/public-bar.ts`),
sem nada da sessão; presença, código do balcão, salvo e amigos que vão (só amigo aceito
que deixa ver, `readFriendsGoing`) vêm depois, no cliente, por `pubs.pageViewer`. O que
grava pede login pela folha da própria página, que leva a ação em `?acao=vou|salvar`
(com `?jogo=`) e a conclui na volta, inclusive do cadastro, da confirmação de e-mail e
do 2FA. Nota, "% voltariam" e "O que pesou?" (etiquetas sem número) só acima do piso
público (`rating`, decidido no servidor); abaixo, a seção diz que as primeiras
avaliações estão chegando. Bar fora do ar: 200 com `noindex` (o dono vê a prévia).
Telas e contas em `apps/web/src/components/bar-page/`; título, descrição, cartão do
WhatsApp e JSON-LD (`BarOrPub` + um `Event` por jogo) em `bar-page-model.ts`. Ver
`docs/seo.md`.

Performance da home no celular (prioridade das fontes,
o que não pode entrar no JavaScript de entrada) e como medir com Lighthouse:
`docs/perf-home.md`.

### E2E

Playwright em `apps/e2e`, job `e2e` no CI. **Antes de escrever ou rodar teste de
navegador, leia `docs/e2e.md`** — fixtures, dublês (outbox de e-mail, stub da
LocationIQ, R2, API e webhook do Stripe), por que o servidor roda sem cache e as
variáveis `E2E_PORT`/`E2E_DATABASE_URL` para rodar em paralelo entre worktrees.

### Erros (Sentry)

Organização `onside`, projetos `onside-web` (Worker e navegador, tag `onde`) e
`onside-app`. O DSN é público e só existe no build do job `deploy`
(`VITE_SENTRY_DSN`, var do GitHub) e no perfil `production` do `eas.json`
(`EXPO_PUBLIC_SENTRY_DSN`): dev, testes, E2E e simulador do CI não enviam nada.

- **Servidor** (`apps/web/src/worker.ts`): exceção sem tratamento, 5xx do tRPC (tag
  `trpc`), server function, rotina que falha ou roda com erros (`lib/jobs.ts`, tag `job`)
  e **todo `console.error`**, agrupado pelo nome da linha (`evt`, `event` ou `msg`).
  Falha nova que merece aviso: `console.error(JSON.stringify({ evt: 'nome', … }))`, sem
  mais nada. Recusa esperada é `console.warn`. O monitor `rotinas-diarias` avisa quando o
  cron da 01:00 não roda.
- **Navegador** (`lib/sentry.ts`): o SDK desce depois do `load`, fora do JavaScript de
  entrada. O código para o suporte da página 500 é a tag `ref` (busque `ref:264C10FE`).
- **App** (`apps/mobile/lib/sentry.ts`): queda nativa, app travado e erro de JavaScript.
  Só em build de loja.
- **Privacidade:** tudo passa por `limparEventoSentry`
  (`packages/api/src/lib/sentry-scrub.ts`): sem usuário, IP, cookie, query de URL, e-mail
  nem os `params:` do erro do Drizzle. Sem replay e sem tracing. Por isso não depende do
  aceite de cookies; mudou o que vai, mude a política (seção 9.2).
- **Houdini:** seção "Erros" do Bastidores (`lib/sentry-issues.ts`), com o segredo
  `SENTRY_API_TOKEN` do Worker (só `event:read`).
- **Source maps:** `SENTRY_AUTH_TOKEN` nos environments `Production`, `Preview` e
  `testflight`. O job `deploy` os envia e apaga de `dist` antes de publicar.

### Houdini (painel interno)

O painel interno é o Houdini (projeto Houdini no Linear, WEB-383 em diante), em
`houdini.onside.sh`, servido pelo mesmo Worker; o antigo `/internal` saiu (WEB-393). As rotas são `/houdini/*`; no host
próprio o `rewrite` do router tira o prefixo (`apps/web/src/lib/houdini-host.ts`). No
`www` o caminho `/houdini` dá 404 (admin é mandado para o host); no preview e no
`vite dev` o Houdini responde em `/houdini`. Quem entra é decidido no servidor por
`lib/houdini-gate.ts`: só admin com 2FA ligado; o resto recebe o 404 de verdade (a
"Cortina"). O 2FA é flag da conta (`user.twoFactorEnabled`, lida também por
`adminProcedure` e `admin-guard.ts`), não da sessão: por isso ligar o 2FA encerra as
outras sessões da conta (`packages/auth/src/two-factor-enable.ts`), e toda sessão
seguinte passa pelo login com TOTP. Pelo mesmo motivo, em conta com 2FA o link de
confirmação de e-mail só confirma, sem abrir sessão (`verify-email-two-factor.ts`). Telas novas entram em `routes/houdini/_app/` e no grupo delas em
`HOUDINI_NAV_GROUPS` (`components/houdini/shell.tsx`). O visual é o redesign na
linguagem da Onside (WEB-480, canvas https://claude.ai/artifact/DmzHetdEyDNRP3eWaXqzHz),
todo em `components/houdini/houdini.css`, preso a `.houdini`: Anton, Archivo e Geist
Mono, acid e sombra dura. O tema segue o do sistema (escuro por padrão), e toda
diferença entre claro e escuro é token `--hd-*`.
Jogo em rascunho (WEB-436) fica fora de
Jogos e de toda contagem do Houdini; só a aba Jogos da ficha do bar o mostra, marcado "Rascunho". A seção IA está em "IA (Workers AI…)".

Revisão (`/houdini/revisao`, `adminReview`, WEB-462, WEB-478 e WEB-451): fotos e
descrições dos bares e comentários das avaliações (ver "Avaliação do bar"), aprovar ou
recusar com motivo, cada decisão no Grimório (`bar.photo_*`, `bar.description_*`,
`bar.rating_comment_*`). **Toda foto do bar (`bar_photo`, até 12 em todo plano; recusada
não conta) e toda descrição passam por ela antes de o torcedor ver**: `pubs.getById`
só devolve fotos `approved`, e `bar.description` é a última aprovada (o dono escreve
em `description_pending`; apagar tira do ar na hora). A capa é uma foto da galeria, de
todo plano: "Usar como capa" numa aprovada grava `bar.photo_url` na hora; numa em
revisão (`cover_requested`), quando for aprovada. As outras fotos são do Pro e do
Elite (`lib/bar-gallery.ts`). Upload por `/api/bar/photo?galeria` (`&capa` deixa o
Starter mandar a capa) e `pub.addPhoto`; `bar.gallery_photos` é a coluna antiga, sem
leitura. Painel: `components/painel/espaco-fotos.tsx`.

**Chave assinada fica registrada** (`media_upload`, `packages/auth/src/media-upload-record.ts`):
`/api/bar/photo` e `/api/user/avatar` gravam a chave ao assinar o `PUT`. `pub.addPhoto`
e o `image` do `/update-user` (avatar novo, outro `?v=`) só aceitam chave assinada para
aquela conta e ainda sem confirmar, e leem os primeiros bytes no R2: JPG, PNG ou WebP
iguais ao `content-type` guardado, senão o arquivo sai do bucket na hora e a resposta
recusa. A rotina `media_cleanup` (cron diário, 100 por execução) apaga do bucket o que
ficou 24 h sem confirmar, menos o avatar em uso e a chave que já está em `bar_photo`.
Testes dublam o bucket com `setMediaStore`; o E2E, pelo stub (`R2_MEDIA_API_BASE_URL`).

### Cadastro do bar e primeiro valor (WEB-501)

Protótipo `docs/design/redesign-2026-11/painel/index.src.html` (branch do guia
navegável). Duas partes:

- **Cadastro** (`routes/(onboarding)/onboarding.pub.tsx`): Boas-vindas,
  Estabelecimento, Características, Horário, Sua rotina e Revisão, sem passo de
  plano. Horário é opcional ("Pular por agora", e o passo pulado não ganha o
  visto no topo): a mesma semana e a mesma validação de Meu espaço (`horario` em
  `components/painel/espaco-rascunho.ts`), com atalhos (`pub-hours-step.tsx`); vai
  no rascunho e no `completePub` (`openingHours`), e pulado não manda nada. A rotina
  (jogos por mês, gasto por cliente, o que o dono espera; `routineSchema`) vai no
  rascunho e no `completePub`, que a grava em `bar.routine` e começa o teste no plano
  que ela recomenda, com `bar.trial_plan_chosen_at` nulo. O comprovante não tem plano
  ("você escolhe já já") e traz "Primeiro jogo por conta da Onside".
- **Depois do "no ar"** (`/onboarding/pub/no-ar`, `PUB_LIVE_PATH`, `?passo=`):
  "Seu primeiro jogo" (sugestões abaixo e o "Novo jogo" do painel), "Assim o torcedor
  vê" (o `CartaoBar` de verdade do Explorar, a página `/bar/<slug>` num iframe, e
  WhatsApp, copiar link e QR para imprimir) e "Plano do teste" (`PubPlanStep`, o
  recomendado marcado; escolher é o `pub.changeTrialPlan`). Os dois primeiros dá para
  pular ("Ir para o painel", "Fazer depois"); o passo pulado não ganha o visto no topo
  (`PubObShell` com `done`). O plano não: enquanto `precisaEscolherPlano`
  (`lib/trial-plan-choice.ts`: data nula, teste do cadastro em vigor e sem Stripe), o
  layout de `/admin` leva à escolha. A rotina fica no bar, então a escolha abre igual
  em outro aparelho; "Mudar minhas respostas" ali só muda a recomendação da tela.
  Bar de antes da coluna e o criado pelo código anterior contam como escolhidos (o
  padrão da coluna é `now()`).
- **Sugestões de jogo** (`packages/api/src/lib/game-suggestions/`): a tela só conhece
  `pub.gameSuggestions` e `GameSuggestion`; a fonte é trocável (`GameSuggestionSource`
  em `index.ts`). Duas, nesta ordem: o catálogo dos jogos da semana (`catalog.ts`, ver
  "Jogos da semana" abaixo) e, para completar, `nearby-bars.ts`: jogos publicados (sem
  rascunho) por outros bares no ar da mesma cidade (`search_normalize`) nos próximos 7
  dias, um por jogo (início + título), os mais marcados primeiro, sem os que o bar já
  tem. Até 6 (a entrada `limit` pede até 10). Um toque é um `createEvent`
  com campeonato, times, texto livre e horário; telão e som herdam das
  características. Em Hoje elas são a semana pronta; "Seu primeiro jogo" usa a lista
  (`SugestoesDeJogo`).
- **Passeio e Primeiros passos** (`components/painel/passeio.tsx`): só para o bar do
  cadastro novo (`bar.routine`); o de antes não vê nada sozinho. A volta do plano do
  teste abre `/admin?passeio=1`, que começa o passeio: troca de rota de verdade (Hoje,
  Jogos, Meu espaço, Quem vai só no Elite, Desempenho, fim em Hoje), destaque com furo
  no elemento (`data-passeio="…"` nas telas), "N de M", Voltar/Próximo e "Pular o
  passeio". Starter e Pro têm 5 telas, Elite 6, sem as do que já está feito. **Nenhum
  passo anda sozinho**: a ação do passo (validar o código de exemplo) só troca o texto
  e o botão; Esc e "Pular" pausam, e "Continuar o passeio"
  no card segue das telas não vistas. O card "Primeiros passos" em Hoje marca pelo dado
  real (jogos publicados, capa ou capa pedida e horário, plano escolhido) e, o que não
  tem dado (passeio, link mandado, código de exemplo, card escondido), por conta no
  `localStorage` (`primeiros-passos-local.ts`, leitura e escrita em `try`). Some ao
  completar ou com "Esconder". O código de exemplo ("Treine o balcão", em Quem vai) é
  só na tela: não grava código nem visita.

### Jogo que não bate com a lista ou com outro bar (WEB-582)

O mesmo jogo com outro horário ou adversário é erro de digitação de alguém. A regra é
uma só, `packages/api/src/lib/game-conflicts.ts` (conta pura): mesmo esporte, mesmo dia
de Brasília (ou inícios a até 6 h, para o jogo que vira o dia), um time em comum e outro
início ou outro adversário. A mais de 12 h no mesmo dia, só o mesmo confronto: na NBA o
time joga à 00:30 e de novo às 22:00. Feminino e base (a Copinha inclusive) não se
comparam com o principal, nem prova sem confronto (sessões da F1). O time casa pelo id; o
texto livre passa pelo catálogo (`weekly-games/match-teams.ts`, o mesmo da lista: apelido
de dois times, como "Athletic", é o do país do adversário) e, sem ele, pelo nome contido
("Sundowns FC").
**Avisa, nunca bloqueia nem corrige sozinha**: a lista da semana também erra. Se a lista
tem o jogo igual, os outros bares não contam. `known-games.ts` lê o banco:

- **Ao publicar ou editar**, o web (`novo-jogo.tsx`, e o "Publicar" do rascunho em
  `jogos.tsx`) e o app perguntam a `pub.gameConflicts`, mostram o outro jogo (sem dizer
  de que bar) e deixam publicar assim mesmo. Sem resposta em 4 s, publica. Editar sem
  mexer em times nem horário não pergunta.
- **Em Hoje** (`hoje-lista.tsx`) a pergunta vale para o rascunho que vai ao ar com um
  toque, sozinho ou na semana inteira, e para a hora corrigida de um jogo do bar: o que
  não bate abre a edição com o aviso, e o resto da semana vai ao ar. A sugestão não
  pergunta: a hora da lista está na linha, e quem a troca a viu.
- **Jogos do Houdini**: aviso `divergent` ("não bate com outro"), sem conserto
  automático, nos jogos de ontem em diante.
- **Sugestões**: o jogo de bar perto que não bate com a lista não é sugerido.

### Jogos da semana com onde passa (WEB-433)

Catálogo único da semana (segunda a domingo de Brasília) em `weekly_game`, montado pela
rotina `weekly_games` do cron diário (`packages/api/src/lib/weekly-games/`): **domingo**
monta a semana que começa na segunda (`weeklyGamesWeek`; montada só na segunda, o Explorar
chegava ao domingo sem próximo dia com jogo), **quinta** procura de novo o canal só dos
jogos que ficaram sem; nos outros dias não faz nada, a não ser montar a semana que ainda
não tem catálogo. Método e números do protótipo em `docs/web-433-prototipo.md`:
- Escopo: campeonatos que algum bar no ar publicou nas últimas 8 semanas, mais os de
  sempre (`always.ts`: NFL, Paulistão, Série A, Copa do Brasil e Libertadores), até 17
  (`MAX_CHAMPIONSHIPS`). O campeonato é texto livre: `championshipKey` (`championship.ts`,
  WEB-581) junta as variações do mesmo ("Final - Copa do Brasil", "Brasileirão" e
  "Brasileirão Série A", "Mundial de Clubes" e "FIFA Intercontinental cup") **antes** do
  corte, cada bar contando uma vez, e o `rank.ts` lê o histórico do bar pela mesma chave.
  Nome novo do mesmo campeonato entra em `SAME_CHAMPIONSHIP`.
- **Champions League, Premier League e La Liga entram em toda montagem** pelo
  football-data (`CALENDAR_ALWAYS`), mesmo sem bar que as passe. Fora do escopo elas não
  ocupam vaga nem gastam busca, nem a de "onde assistir" (saem sem canal, e no Houdini
  aparecem como "toda semana, sem busca"); quando um bar passa a liga, ela entra no escopo
  e ganha as buscas.
- Calendário do **football-data.org** (plano grátis, `FOOTBALL_DATA_API_KEY`, cabeçalho
  `X-Auth-Token`) para as ligas que ele cobre: data e hora certas, sem canal. Opcional:
  sem a chave o catálogo sai só da busca. Atribuição não exigida (confirmado pelo
  football-data em 11/11/2026); a linha "Dados de jogos: football-data.org" fica como
  crédito.
  **Jolpica não**: licença não comercial.
- Busca: Web Search da Cloudflare com a **Exa** pelo AI Gateway → Browser Rendering
  `/markdown` nos 2 primeiros resultados legíveis (robots.txt respeitado, PDF pulado) →
  GPT-6 Luna extrai `{jogo, data, hora, canais}`; hora que a página não escreve sai. Jogo
  sem canal ganha uma busca "onde assistir" (até 12 por execução). Junção por dia + começo
  do nome dos times (`merge.ts`); os canais das fontes somam; lista igual em 3+ jogos da
  mesma página é a da competição e fica "a conferir" (`channel_confirmed` falso).
  Precisa de `CF_ACCOUNT_ID` e `CF_API_TOKEN` (no `vite dev`, o token do `wrangler`).
- Custo e teto: uma linha em `ai_run` por execução (`feature = 'weekly_games'`, sem
  pessoa), com busca (US$ 0,007), página e modelo somados. Teto do mês próprio,
  `weekly_games.config` no `app_config` (`monthlyBudgetUsd`, padrão US$ 5), separado do
  `ai.limits` do chat: antes de cada chamada o pior caso tem de caber, e passando a rotina
  para no meio e grava o que já achou. `enabled` nasce falso: o cron só roda ligado; o
  "Rodar agora" do Houdini roda sempre (monta se a semana não tem catálogo, senão procura
  canal).
- Sugestões por bar (`game-suggestions/catalog.ts` e `rank.ts`): próximos 7 dias, sem os
  que o bar já tem nem os dispensados (`bar_game_dismissal`, `pub.dismissGameSuggestion`,
  o "Não passo esse"), ordenados pelo histórico do bar (campeonato, times, dia e hora),
  torcedores e concorrência; o primeiro é `featured`. Números agregados: `fansInCity`
  (quem favoritou um dos times e escolheu a cidade do bar; abaixo de 10, nulo) e
  `barsInNeighborhood` (outros bares no ar do bairro que já publicaram o jogo). Campos
  novos do `GameSuggestion` são opcionais: cliente antigo segue igual.
- Houdini: `/houdini/jogos-da-semana` (`houdini.jogosDaSemana.overview`), com o catálogo,
  as fontes, o gasto do mês contra o teto e o "Rodar agora" (`bastidores.run`).
- **Times da casa** (`bar_team`, até 5, opcional, só clubes: sem seleção nem atleta;
  `lib/house-teams.ts`, busca por `pubs.searchTeams` com `clubsOnly`): Meu espaço do
  web e do app (`pub.getMyHouseTeams`, `pub.updateHouseTeams`) e a rotina do cadastro
  (web: `completePub.houseTeamIds`; app: a rotina vem depois do bar criado e grava por
  `updateHouseTeams`). Jogo com time da casa vem primeiro no `rank.ts`, sai com
  `houseTeam` (a etiqueta "Seu time") e o motivo "Do <time>, que você marcou".
- **Clássico** (WEB-529): jogo do catálogo que casa com as regras de clássico da busca
  (`classic_rule`, versão ativa; par de times por `team.slug`, em qualquer ordem, ou o
  campeonato) sai com `classic` (a etiqueta vermelha "Clássico" no card do web, do app e
  do e-mail) e ganha +4 no `rank.ts` (acima do histórico de um time, abaixo do time da
  casa). Par novo é versão nova de `classic_rule`, por migration (v2: 0093, decisão do
  dono em 12/11/2026; a busca lê sempre a maior versão).
- **Telas** (canvas "Jogos da semana pra você"): `SemanaPraVoce`
  (`components/painel/semana-pra-voce.tsx`, CSS `semana.css`) em "Seu primeiro jogo"; no
  painel do web elas são a semana de Hoje; no app, `components/week-games.tsx` (carrossel em Hoje e Jogos, card e
  linhas no Novo jogo). Só com o catálogo (`featured`); sem ele, a lista dos bares perto de
  sempre. A linha "Dados de jogos: football-data.org" fica perto da lista. O jogo publicado
  pelo card fica nele como "No ar" (Editar, Desfazer = `deleteEvent`; `createEvent` devolve
  `eventId`). `/admin/jogos?publicar=<id do catálogo>` leva a Hoje, com esse jogo aberto.
- **E-mail da segunda**: o resumo leva o card e até 3 outros, cada um com o link
  `?publicar=` (`weekSuggestionBlocks` em `bar-notices.ts`); por isso `weekly_games` roda
  antes de `bar_notices` no cron.
- **Faixa do jogo publicado** em Jogos (`pub.getMyEventNumbers`, `lib/event-numbers.ts`;
  frases em `numerosDoJogo`, `components/painel/faixa-do-jogo.ts`; zero não aparece):
  antes, se interessaram (WhatsApp, rota
  ou telefone pelo jogo, como no resto do painel) com os das últimas 24 h e outros bares
  do bairro com o jogo; ao vivo, no Elite, vão e chegaram com código;
  depois, viram o bar por ele, se interessaram e a % contra a média dos encerrados (com 5).
- **Fila das rotinas longas:** o "Rodar agora" de rotina em `QUEUED_JOBS`
  (`lib/job-queue.ts`) não espera na requisição (o `waitUntil` só segura 30 s): vai para a
  fila `onside-jobs` (`onside-jobs-preview` no preview; binding `JOBS`), e o `queue()` do
  `worker.ts` a roda com até 15 min, uma por vez e sem nova tentativa. O resultado ou a
  falha ficam em `job_run`. Sem fila (`vite dev`, testes), roda na requisição.

### Web do torcedor (WEB-501)

**Ver sem login, agir com login (dono, 05/11/2026; revoga o "web só para bares" de
24/10/2026).** O torcedor volta ao web no desenho "O Telão do Bar" (protótipo
`docs/design/redesign-2026-11/torcedor/index.html`). O Explorar (`/dashboard`) abre
para visitante; as telas de baixo dele (`/dashboard/*`: Meus jogos, código, Seus bares,
perfil, Bares pra você, preferências) pedem conta (`applyAuthGuards`). Bar continua
mandado ao `/admin`.

- **Casca:** `TorcedorShell` (`components/torcedor/shell.tsx`), com o cabeçalho, as
  abas de baixo no celular, o aviso e a folha de entrar. CSS do protótipo em
  `components/torcedor/torcedor.css`, preso a `.tc`; ícones em `icones.tsx` (o `IC`
  do protótipo). O escuro é o `data-theme` do `<html>`, como no painel.
- **O que grava pede login e volta concluído:** favoritar, "Vou assistir aqui" e o
  resto passam por `useTorcedor().agir`. Sem sessão abre a folha de entrar com o
  contexto (o bar, o jogo); entrando por ela a ação sai na hora. Cadastro, e-mail
  e 2FA levam a ação na URL, `?acao=<tipo>.<id>` (`vou.<jogo>`, `fav.<bar>`,
  `lembrar.<jogo>`, `app`; `components/torcedor/acao.ts`, dentro do `callbackUrl`), e quem a
  recebe com sessão a conclui uma vez: a casca do torcedor e a página do bar
  (`/bar/$slug`; `/pub/<id>` repassa a `acao`), pelo mesmo módulo. O formato antigo da
  página do bar (`?acao=vou` com `?jogo=`, `?acao=salvar`) continua aceito na leitura
  (`lerAcao` com o bar e o jogo da página). **A `?acao=` só sai sozinha se este
  navegador a guardou** (achado de segurança `web-acao-url-auto-executes-mutation`):
  a folha de entrar, da casca ou da página do bar, grava a ação no `localStorage` ao
  abrir (`guardarAcao`, um dia, uma vez) e a volta só a conclui se bater
  (`tomarAcaoPendente`). Link de fora, ou e-mail confirmado em outro aparelho, mostra
  um cartão de confirmação ("Marcar presença neste jogo?", `CONFIRMAR`, com jogo, bar
  e hora por `pubs.actionTarget`, aberta; sem alvo marcável a ação só sai da URL) e
  nada grava sem o toque; "Agora não" tira a `acao` da URL. Na página do bar só vale a ação dela:
  `fav` do próprio bar e `vou` de um jogo dele, o resto é ignorado.
- **Conta nova por uma ação: a ação primeiro, as preferências depois** (protótipo
  `bem-vindo-curto`). Torcedor sem onboarding com `?acao=` no destino não vai ao
  onboarding (`applyAuthGuards`, `acaoPulaOnboarding`; a confirmação do e-mail e a
  folha de entrar fazem o mesmo): a ação é concluída e ele cai na tela dela com o card
  escuro "Conta criada e presença marcada / bar salvo / lembrete marcado", pela URL
  `?novo=vou|vouc|fav` (`destinoContaNova`): o código (Elite) ou Meus jogos, e Seus
  bares › Favoritos; o lembrete vai direto à tela curta. "Escolher agora" abre
  `/dashboard/bem-vindo` (esportes, times e raio numa página, tudo opcional, com a
  tag do que já foi feito; `components/torcedor/conta-nova.tsx`). "Depois" (no card ou
  na tela) e "Salvar" chamam `onboarding.completeFan`, que aceita vir vazio: o
  "Depois" grava só `onboardingCompleted` (raio padrão da coluna, 3 km, nenhum
  esporte), e o app, que lê o mesmo `onboardingCompleted`, não pede o onboarding
  dele. Sem onboarding, a guarda só deixa a tela da ação, a do card (`?novo=`) e a
  curta (`contaNovaPodeVer`); fora delas, o onboarding de 5 passos. A ação `app` ("Me
  avise") e o cadastro sem ação seguem pelo onboarding de 5 passos, com a ação no
  `callbackUrl`. Conta de mais de um dia (`user.createdAt`, `contaRecente`) vê o
  mesmo card sem "Conta criada" ("Presença marcada", "Bar salvo", "Lembrete marcado").
  Os avisos (`.toast`) da casca são uma fila, um por vez, e o card só entra quando o
  último sai (`avisando` do `useTorcedor`). O aviso que precisa sobreviver à troca de
  rota usa `avisarNaProxima` (`components/torcedor/avisos.ts`; cada rota monta a sua
  casca), inclusive o da página do bar quando ela leva a conta nova ao web do torcedor.
- **Aviso de cookies:** um só em todo o site, o "Placar" (`consent/cookie-consent.css`):
  cartão no canto no desktop, folha no pé no celular. O que é preso ao pé da janela sobe
  por `--onside-consent-space`; no Explorar, as abas, o aviso da casca e o mapa do
  celular (com a folha de bares) acabam onde ele começa (`torcedor.css`).

- **Telas:** Explorar (`/dashboard`, régua do dia por `pubs.gameBoard`, aberta, em
  `lib/game-board.ts`; mapa `OnsideMap` com a gota, só por `import()`; na ordem
  padrão o Elite do clássico vai na frente e a tela grava `classic_exposure` e
  `classic_click`, com as regras da busca antiga; abaixo dos bares do jogo vem
  sempre "Sem jogo marcado", os bares do raio sem jogo publicado no dia, por
  `pubs.barsWithoutGame` (aberta, `lib/bars-without-game.ts`), que somem com a
  "Oferta da casa" e no mapa são o ponto oco `quiet`), Meus jogos
  (`/dashboard/games`, ingressos), "Como foi?" (`/dashboard/avaliar/$eventId`, a fila
  `postGame.pending` numa tela: estrelas obrigatórias, comentário em revisão, nome e a
  faixa de visita verificada só com código validado ou check-in), o código (`/dashboard/codigo/$eventId`), Seus bares (`/dashboard/seus-bares`,
  `attendance.visits`), perfil (`/dashboard/profile`, `achievements.mine`), Bares pra
  você (`/dashboard/pra-voce`, `recommendations.today`, frases de `domain/pra-voce.ts`,
  as mesmas do app) e Preferências (`/dashboard/preferencias`; conta e privacidade com as
  peças das Configurações do painel). Link para bar é `/pub/<id>`.
- **"Avisar quando tiver"** (WEB-578), na faixa do Explorar sem bar por perto com jogo:
  um e-mail, uma vez, quando um bar da área publicar jogo. Um aviso por pessoa em
  `area_alert` (`areaAlerts.mine`, `turnOn`, `turnOff`; apagado quando o e-mail sai): o ponto arredondado a duas casas
  (~1 km), o raio e `sent_at`; ligar em outro lugar ou raio troca o anterior, desligar
  apaga. A tela só o mostra ligado no mesmo lugar e raio (`mesmaArea`). Quem manda é
  `lib/area-alerts.ts`, em segundo plano ao publicar (`createEvent` sem rascunho e
  `updateEvent` que publica); vale jogo publicado depois de ligar, que ainda não acabou, de
  bar no ar. Categoria `notices` da cota de e-mails: sem cota, o aviso segue ligado e a
  rotina `area_alerts` do cron tenta no dia seguinte, depois do `bar_notices`. Visitante
  passa pela folha de entrar com `?acao=area.<lat>_<lng>_<raio>` (centésimos de grau), que
  não vai ao PostHog (`semDadosSensiveis`); sem localização, `?lugar=sp` o mantém em São
  Paulo depois de entrar, e a conta nova volta das preferências ao mesmo lugar.
- **Landing:** sem sessão, a chamada do torcedor ("Ver jogos de hoje") leva ao
  Explorar; a do bar segue no cadastro.
- **"Me avise quando o app chegar"** (`AppChegando`, em Meus jogos e no perfil): tabela
  `app_waitlist`, um e-mail único em minúsculas por linha, com `user_id` opcional (cascade
  na exclusão), `source` (`landing` ou `web`), `notified_at` e `unsubscribed_at`; o web
  grava o e-mail da sessão por `appWaitlist.join` (visitante passa pela folha de entrar) e
  "Não quero mais" (`leave`) marca `unsubscribed_at` em vez de apagar, o registro da
  recusa para o envio do lançamento. Nenhum e-mail sai ainda; a linha entra em "Baixar
  meus dados".
- **Em breve no web:** escolher avisos, quem vê onde você foi e ranking (ficam no app),
  nomes de amigos em "quem vai".

### App mobile

`apps/mobile` (pacote `mobile`), montado como o Better-T-Stack monta `native-uniwind`, sem a
HeroUI Native. Esquema `onside://`, identificador `sh.onside.app` (iOS e Android).

**Design do app:** projeto no Claude Design,
<https://claude.ai/design/p/5185ab40-42b3-4469-a0a7-9e96448d9e24> (a tela de entrada é o
arquivo `Onside Selecao 1 Entrada.dc.html`). É a referência de desenho e de texto das telas:
leia o arquivo da tela antes de implementá-la (`DesignSync`, depois de `/design-login`) e não
invente layout que o projeto não tem.

- **Não tem backend próprio.** Fala com a API do web: `EXPO_PUBLIC_SERVER_URL` + `/api/trpc` e
  `/api/auth` (`apps/mobile/.env`, modelo em `.env.example`). Só o **tipo** do router cruza a
  fronteira (`import type { AppRouter }` em `lib/trpc.ts`); código de servidor nunca entra no
  bundle do app.
- **Cache das consultas:** `lib/query-client.ts`. Resposta vale 30 s (`staleTime`);
  esportes, times, cidade, preferências, `friends.me` e `appConfig.getPublic`, 5 min
  (`lib/trpc.ts`). Toda mutation que dá certo, o `refreshSession` e o `ai.confirm` vencem o
  cache inteiro sem buscar nada (`refetchType: 'none'`): a próxima tela que abrir busca de
  novo, e a tela à vista atualiza pelo `invalidateQueries` da própria mutation. Escrita
  nova fora do `useMutation` (como `authClient`) tem de vencer o cache do mesmo jeito.
  Voltar do segundo plano revalida o que venceu (`focusManager` no `AppState`) e, sem rede,
  as consultas esperam (`onlineManager` no `expo-network`).
- **Admin no app** (dono, 07/12/2026): age como torcedor (`appRole` em
  `lib/account-role.ts`, `actsAsFan` no servidor, que libera o `fanProcedure`) e abre
  todas as telas, as do dono do bar inclusive (`leavesRoute` com `admin`).
- **Entrar na pele no app** (impersonar; dono, 27/12/2026): item do menu Você só do admin,
  `app/entrar-na-pele.tsx` (`adminUsers.list` e `adminUsers.impersonated`, as últimas pelo
  Grimório; exige 2FA). `components/skin.tsx`, na raiz e por cima de folhas e modais, tem a
  faixa (tinta em "Só olhar", acid em "Pode agir"), a folha de controle e os avisos; estado
  em `lib/skin.ts`, contas puras em `lib/skin-rules.ts`. Quem recusa escrita é o servidor; o
  modo é o cookie `onside_impersonation_mode`, trocado por `POST /api/auth/impersonation-mode`
  (grava no Grimório antes). Entrar guarda no SecureStore (`onside.pele`) a sessão do admin,
  usada uma vez quando a pele vence (1 h) ou cai; "Sair da conta" na pele volta ao admin, e o
  push não registra o aparelho. As conversas do Jules do admin ficam no aparelho e as da pele
  não são gravadas. **Leitura que grava** (query que cria linha no primeiro acesso) passa pela
  trava de "Só olhar", que só vê mutation: trate `impersonatedBy` nela, como
  `recommendations.today`, que não cria a rodada na pele. **Tela lê `useSafeAreaInsets` de `@/lib/insets`**, nunca do pacote, senão
  o topo fica sob a faixa (36 pt; `useSkinBand` para o que é fixo). Mutation que grava sozinha
  ao abrir a tela leva `meta: { quiet: true }`, senão mostra "Você está só olhando" sem toque.
  Recarregar a quente `lib/skin.ts` deixa dois ouvintes: reabra o app para testar a volta.
- **Sessão:** `@better-auth/expo` guarda a sessão no SecureStore e a manda como cabeçalho
  `Cookie`. No servidor, o plugin `expo()` e o esquema `onside://` em
  `packages/auth/src/trusted-origins.ts` (`APP_SCHEME`, igual ao `scheme` do `app.json`).
  `exp://` e `localhost:8081` só valem em `development`. **Só o servidor tira da
  conta** (WEB-538): o plugin guarda a última `/get-session` em `onside_session_data`,
  mas só a usa na partida se não venceu; a leitura que falha sem resposta (sem rede,
  timeout, 5xx) adota a guardada mesmo vencida (`sessionToKeep`, `lib/stored-session.ts`,
  ligado ao átomo da sessão em `lib/auth-client.ts`), e 401 ou 200 sem sessão saem.
  Sem nada guardado, mas com o cookie de sessão válido em `onside_cookie`, a conta
  fica sem dados (`accountWithoutData`, lido por `useAccountWithoutData`): a abertura
  mostra o "Sinal caiu" até a sessão chegar, e `useWithAccount` avisa sem conexão em
  vez de abrir o "Entrar". `useFan()` conta essa conta como conta, então link direto
  (bar, Explorar, Seus bares, Você) não mostra nada de visitante: as leituras da conta
  rodam e caem no erro da tela, e o menu Você troca o nome por "Sua conta continua
  aqui." e "Tentar". Sessão revogada sai na releitura, até 60 s depois (o cache do
  cookie no servidor). **O que o aparelho guarda da conta sai com ela, inteiro**
  (`cacheOwner` em `lib/stored-session.ts`, ligado em `lib/auth-client.ts`): quando o
  servidor diz que não há sessão (sair, sessão revogada, conta excluída) ou chega outra
  conta (link do e-mail, 2FA), o cache do React Query volta ao começo (tela à vista sem
  dado, buscando de novo; o resto apagado, mutations também), a conversa
  aberta da busca com IA sai (`lib/ai-recents.ts`), e `onAccountGone` tira os bares da
  resposta da IA no mapa (`explore-state`). **As
  conversas guardadas da IA ficam** (dono, 27/12/2026: quem sai e volta encontra as
  suas): um arquivo por conta, com o id da dona dentro (`{ owner, recents }`,
  `recentsStore`), que só abre, para ler e gravar, para a conta da sessão lida ou
  recuperada numa queda (`sessionAccount`; lendo a sessão, nada, e a busca com IA relê
  quando ela chega). Na pele não lê nem grava. Só "Excluir conta" no app apaga o arquivo. Lendo, numa
  queda e na conta sem dados nada sai; entrar vindo de visitante também não. O código
  guardado tem a própria saída. Filtros, atalhos, cidade sem conta, buscas recentes da
  busca normal, avisos lidos e o passeio são do aparelho e ficam. Coisa nova que guarde
  dado da conta no aparelho sai pelo `onAccountGone`. O papel (torcedor ou bar) só vem do servidor: a última sessão
  boa o grava em `onside.papel` no SecureStore, e 401 ou 200 sem sessão o apagam
  (`roleToStore`). `useAccountKind()` (`lib/account.ts`, regra em `accountKind`,
  `lib/account-role.ts`) é o papel da sessão ou, na conta sem dados, o guardado; sem
  papel guardado não chuta. `useFan()` sai dele, então o bar sem dados não vira
  torcedor. Na raiz, `useOfflineRouteGuard` manda à abertura a conta que abre tela do
  outro papel (`leavesRoute`: grupo `(bar)` e as telas do dono numa lista, as dos dois
  noutra, o resto é do torcedor), com a sessão ou sem dados; papel desconhecido só fica
  nas telas dos dois. A abertura mostra o "Sinal caiu" até a sessão chegar e então
  leva à área certa. Tela nova
  do dono entra em `OWNER`, senão a conta de bar é mandada de volta dela.
  O mesmo guarda leva o visitante (`useVisitor`: sem cookie de sessão válido, ou o
  servidor respondeu sem sessão, 401 ou 200 vazio, `isSignedOut`) ao menu Você quando
  um link abre tela que só existe com conta (`needsAccount`: as de `(fan)/voce/`, a aba
  Seus bares (`(fan)/favoritos`), `conquista`, `amigo`, `amigos-busca`, `contatos`,
  `avisos`, `nivel`, `pos-jogo`, `meu-codigo`, `bares-pra-voce`, `por-que`, `busca-ia`,
  `configuracoes`, `aparelhos`, `senha`, `duas-etapas` e `codigo`; cidade, filtros,
  atalhos, termos, busca e `convite` seguem abertos); a conta sem dados não é
  visitante, e com sessão guardada que a primeira leitura pode adotar
  (`hasRestorableSession`) o guarda espera essa leitura. Tela nova que só existe com conta entra em `ACCOUNT`. Em `__DEV__`, o
  navegador DEV abre sem conta `busca-ia?dubla=` e `bares-pra-voce?estado=`
  (`devScreenOpen`); em produção não. `codigo/[eventId]` fica aberta se o código daquele jogo está
  guardado no aparelho (`readTodayCode`) e o servidor não disse
  que não há sessão (`isSignedOut`, a mesma condição que apaga o código): cookie
  vencido sem rede não tira o código de quem está no balcão.
  Rede que mente também é queda: todo `fetch` do cliente passa
  por `authFetch` (`fetchOptions.customFetchImpl`). Em `/get-session`, um 200 que não é
  `null` nem a sessão do better-auth (`session.id`, `userId` igual a `user.id`,
  `expiresAt` em data; `isSessionBody`) vira erro de rede antes de o plugin gravar por
  cima do `onside_session_data` (portal de Wi-Fi). Nas outras rotas, 2xx que não é JSON
  também. E nenhuma espera os ~60 s do iOS: sem resposta em 8 s na sessão
  (`SESSION_TIMEOUT_MS`) ou 15 s no resto (`AUTH_TIMEOUT_MS`: login, cadastro, e-mail,
  duas etapas, `/app-session/redeem`), o mesmo erro de rede. Nas telas de conta,
  `settleAuth` o devolve com `status: 0` (frase de sem conexão, "Tentar de novo"); nada
  é repetido sozinho, porque login, cadastro e envio de e-mail não são idempotentes.
  Chamada do `authClient` fora de `settleAuth` lança sem rede: trate (`.catch` ou
  `settleAuth`), como `refreshSession` e as Configurações.
- **App Attest no lugar do Turnstile (iPhone):** com o módulo `@expo/app-integrity` (build
  de verdade, não Expo Go nem simulador), o app não mostra o Turnstile: registra uma chave
  do Secure Enclave atestada pela Apple em `/api/auth/app-attest/register` (tabela
  `app_attest_key`) e manda uma asserção dela em cada envio protegido (cabeçalhos
  `x-app-attest-*`). O servidor (`packages/auth/src/app-attest.ts`, equipe `7FC8UR5N86`,
  `sh.onside.app`) aceita a asserção no lugar do token; contador que não sobe é recusado.
  Atestação de desenvolvimento (build do Xcode) só fora de `NODE_ENV=production`. Registro
  que falha, ou asserção recusada, devolve a tela ao Turnstile (`useTurnstile`). Android
  segue no Turnstile até o Play Integrity.
- **Turnstile no app:** o servidor exige o desafio em `sign-in`, `sign-up` e nos envios de
  e-mail sempre que tem `TURNSTILE_SECRET_KEY` (o `.env` local tem). O app resolve numa WebView
  (`apps/mobile/components/turnstile.tsx`, mesmo contrato do `useTurnstile` do web) com a
  chave pública em `EXPO_PUBLIC_TURNSTILE_SITE_KEY`. A WebView se apresenta com o host de
  `EXPO_PUBLIC_SERVER_URL`, que precisa estar liberado na chave. **A chave de verdade recusa
  `localhost` e IP de rede local** (Turnstile `110200`, e o servidor responde
  `MISSING_RESPONSE`): em desenvolvimento, suba o web com o par de teste da Cloudflare, que
  passa sempre (`TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA` e
  `VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA` antes de `vite dev`), e o Metro com
  `EXPO_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA`. Variável de ambiente ganha do
  `.env`, então nenhum arquivo muda.
- **Login por e-mail sem `callbackURL`:** com ele o servidor responde `redirect: true` e o
  plugin do Expo abre a janela de login social do iOS ("deseja usar … para iniciar sessão").
- **Patch do expo-router** (`patches/expo-router@57.0.26.patch`, WEB-496): o
  `NavigationContainer` do 57 cria a promessa do link inicial na renderização e chamava o
  `setState` mesmo com a renderização descartada ("state update on a component that hasn't
  mounted yet"); o patch guarda o link até a montagem. (O `prominentScreenKey` que ele também
  põe na `NativeTabs` ficou sem uso: a barra é nossa.) Vale só para essa versão exata:
  ao subir o expo-router, refaça com `bunx bun@1.3.1 patch expo-router` ou apague (o 58
  já lê o estado inicial sem promessa).
- **Patch do Reanimated** (`patches/react-native-reanimated@4.5.1.patch`): traz da 4.6 a
  correção do último quadro perdido nas animações de layout (software-mansion #10171). Sem
  ela, girar o iPad com a thread principal ocupada deixava o mapa e a lista do Explorar no
  tamanho antigo, com metade da tela vazia. A 4.6 pede worklets 0.12, que o SDK 57 não
  aceita: apague o patch quando o SDK trouxer a 4.6. Mudou, precisa de build nativo. O
  `bun@1.3.1 patch` refaz o `node_modules` inteiro no formato isolado e quebra o build do
  iOS: escreva o patch por `git diff --no-index` e rode `bun install`.
- **React próprio:** o app usa o React que o Expo exige (19.2.3), separado do web. Não suba a
  versão à mão: `bunx expo install --check` diz o que o SDK aceita.
- `EXPO_PUBLIC_*` vai embutida no bundle: nunca é lugar de segredo.
- Tokens da Onside em `apps/mobile/global.css` (`bg-ink`, `text-paper`, `bg-acid`...).
- **Ícone do app** (dono, 28/12/2026): anel de tinta e bola vermelha sobre o limão; no
  escuro do iOS, tinta com o anel limão. No iPhone é o documento do Icon Composer
  `assets/images/onside.icon` (`ios.icon`, vidro do iOS 26; o Xcode tira dele os ícones dos
  iOS anteriores). No Android, camadas com a luz pintada (`android-icon-*`, sem ícone
  escuro) e `icon.png` para o legado. Tudo, inclusive favicons, `apple-touch-icon` e PWA do
  site, sai de `bun apps/mobile/scripts/icon/generate.ts`: não edite os PNG à mão.
- **Splash:** `apps/mobile/components/splash.tsx`, "bola em jogo" (dono, 29/12/2026). Começa
  igual ao ícone: a splash nativa (`app.json`) é o anel e a bola numa caixa de 120 pt, sobre o
  acid no claro e a tinta no escuro (`icon.png`, `icon-dark.png`), e a animada assume no mesmo
  quadro e a tira (`hideAsync` no `onLayout`). Na primeira abertura do dia (de Brasília,
  `onside.splash-dia` no aparelho), a completa (2,3 s): a bola quica duas vezes para fora do
  anel, o anel sobe e vira a assinatura (ONSIDE letra por letra e o quadrado vermelho), e a
  bola mergulha no centro do anel, que abre como janela para a primeira tela. Nas outras, a
  curta (0,9 s): só o mergulho e a janela. Com menos movimento, o ícone só esmaece. A janela
  espera a abertura (`app/index.tsx`) levar a pessoa para a primeira tela (o caminho sair de
  `/`), até 2,5 s: a completa espera na assinatura, a curta no ícone. A coreografia são trilhas
  de quadros no tempo, lidas no thread de UI (`lib/splash-timeline.ts`, com teste), e a
  primeira tela assenta de 1,04 para 1 enquanto a janela abre (`appScale` no `_layout`). As
  imagens saem de `bun apps/mobile/scripts/splash/generate.ts` (o ícone e o telão de LED do 404
  e da manutenção); a splash nativa só muda com `prebuild`. No navegador DEV, "B1" e "B2"
  recarregam o app com a completa e a curta.
- **Jogos de hoje:** `pubs.todayGames` (pública: bares no ar, dia de Brasília, o mesmo jogo em
  vários bares conta uma vez; `live` pelo relógio do jogo), na manutenção e na marca das telas
  de conta fora do celular. A splash das versões até a 0.7 também a lê.
- **Abertura sem conta (rodada 1 do redesign):** ver sem conta, agir com conta, como no web
  do torcedor. Sem sessão, `app/index.tsx` manda à "O jogo de hoje" (`app/hoje.tsx`) na
  primeira abertura e ao Explorar depois (`lib/first-open.ts`, guardado no aparelho). A tela
  lista os jogos de hoje na cidade por `pubs.gameBoard`, cada um com quantos bares; a
  localização só é pedida no "Ver bares perto de mim", e "escolher a cidade" sem conta fica
  no aparelho (`localCity` em `explore-state`). As leituras do Explorar e do bar
  (`pubs.search`, `getById`, `nearbyWithoutGames`, `gameDays`, `getSports`, `getTeamsBySport`,
  `searchCities`, `countTodayNear`) são abertas; `getById` trata o visitante como torcedor sem
  presença. O que é só do torcedor espera `useFan()`, e o que grava passa por
  `useWithAccount()` (`lib/account.ts`). As quatro páginas da apresentação antiga saíram.
  Fora do celular, `hoje` usa a moldura das telas de entrar (`Screen brand`, a08): a
  pergunta sobre a foto e os jogos ao lado, ou embaixo no tablet em pé.
- **Folha de entrar (rodada 2):** sem conta, `useWithAccount(acao, contexto)` guarda a ação
  (`lib/pending-action.ts`, no SecureStore: vou, fav, checkin, conta) e abre `app/entrar.tsx`,
  uma `formSheet` por cima de onde a pessoa estava, com o bar e o jogo no topo e o título da
  ação. Entrar, criar conta (sempre torcedor; termos aceitos pelo texto), confirmar e-mail e
  duas etapas trocam na mesma folha. Entrou, a folha sai da pilha (`RESET` sem ela), não a
  tela do topo: um link aberto enquanto o login terminava fica. As telas por cima dela nascem
  de novo, porque tirar um modal de baixo de outra tela derruba o app no iOS. Com a sessão, `finishPending` faz a ação e o cartão
  `ActionDone` (layout raiz) diz o que foi feito; conta nova sem preferências ganha o convite
  para "Do que você gosta?" (`app/gostos.tsx`, `onboarding.completeFan`, que aceita vazio).
  Pelo link do e-mail, `/verified` fecha a folha, conclui a ação e volta ao bar sem o
  onboarding na frente. Fechar a folha sem conta descarta a ação. A aba Você sem conta mostra
  "Sua conta guarda tudo" e os itens "com conta"; cidade, raio e termos são livres. "Entrar com
  a Apple" espera a conta de desenvolvedor paga.
- **Conta ("04 Conta"):** `profile` (torcedor ou bar, vira `role` no cadastro), `sign-up`,
  `verify-email`, `sign-in`, `forgot-password`, `reset-sent`, `two-factor`;
  peças em `components/ui.tsx`. Fora do celular, `AuthShell` cai na mesma moldura (`Screen
  brand`) e as telas de dentro da Conta (`AccountPage`) viram folha no meio (`Screen
  sheet`). O link de confirmação abre no navegador; o servidor confirma
  e redireciona para o app (`verifiedCallbackURL`, `lib/verify-link.ts`: `onside://verified`
  ou `exp://…/--/verified` com `?c=<desafio>`). **A sessão nunca vai na URL**, porque
  qualquer app pode registrar `onside://`. É um PKCE: o cadastro e o reenvio guardam um
  verificador secreto no SecureStore (1 h, o `expiresIn` da confirmação) e mandam só o
  SHA-256 dele. No servidor, o plugin `appSessionHandoff`
  (`packages/auth/src/app-session-handoff.ts`, logo depois do `expo()`) tira o `?cookie=` que
  o `expo()` acrescenta (em toda rota em que ele o faz: `/verify-email`, `/callback*`,
  `/oauth2/callback*`, `/magic-link/verify`; `carriesAppCookie`) e põe um `?code=` de uso único (60 s, tabela `verification`), preso ao
  desafio. `app/verified.tsx` (portão puro em `lib/verified-gate.ts`) troca código +
  verificador pela sessão em `POST /api/auth/app-session/redeem` e a guarda
  (`adoptSessionCookie`). Código errado, vencido ou reusado é recusado (e gasto na primeira
  tentativa). Sem `?c=` (app antigo) a URL sai sem sessão e o login diz "E-mail confirmado.
  Entre para continuar.". Com uma conta já aberta, a troca pede confirmação. **A senha nova é
  escolhida no site**: o app manda `redirectTo: '/reset-password'` (a página do web). No
  servidor, `resetRedirectTarget` (`packages/auth/src/trusted-origins.ts`) troca destino no
  esquema do app pela página do site (build antigo do app e e-mails de antes da regra) e
  recusa (400, `RESET_REDIRECT_NOT_ALLOWED`) o que não é do site, porque outro app pode
  registrar `onside://` e receber o token. Com
  universal link (conta Apple paga) o reset pode voltar ao app. Em dev o link do e-mail sai
  com `PUBLIC_APP_URL` (senão `BETTER_AUTH_URL`, `localhost`), que não abre no celular: para
  testar no aparelho, suba o web com `PUBLIC_APP_URL=http://<ip-do-mac>:3001`.
- **Onboarding do torcedor ("05", 4i–4n; rodada 2 do redesign, proposta B):**
  `app/onboarding/*`, escolhas num contexto (`components/onboarding.tsx`) e um envio só no
  fim (`onboarding.completeFan`), como no web. A carteirinha (`components/fan-card.tsx`)
  fica no topo de cada passo e se preenche; o campo do passo acende. Ordem: boas-vindas,
  esportes, times (a F1 em GPs com o traçado), onde (a localização antes do raio; sem ela,
  a cidade), raio, e "Confere e valida" (cada linha com "Trocar", que volta ao passo com
  `?volta=1`), com o botão de segurar (1,2 s linear; com menos movimento, toque). Depois,
  `onboarding/pronto`: o selo carimbado e os jogos de hoje dos times. "Torce para" é só de
  times; o GP vale para o aviso.
  A tela inicial manda para lá o torcedor com `onboardingCompleted` falso. Cidade por
  `pubs.searchCities` e a contagem "N bares com jogo hoje" por `pubs.countTodayNear`.
  Depois de salvar, `refreshSession` (`lib/auth-client.ts`) expira o cache da sessão (com
  corpo `{}`, senão 415) e relê com `disableCookieCache`. O banco local nasce sem times:
  `NODE_ENV=development bun run db:catalog:sync` (o resolver fixa o Postgres local).
- **Cadastro do bar no app (rodada 10):** `app/cadastro-bar.tsx`, cinco passos: boas-vindas,
  estabelecimento, características, **Horário** (opcional, 4 de 5) e revisão, com a placa
  do bar se preenchendo. O horário é `components/opening-hours.tsx`: os sete dias em lista
  (abre, fecha e o interruptor), atalhos da semana e a folha do dia (duas rodas de meia em
  meia hora, sem dependência nova, e "usar também em"). Só "Continuar" no passo manda
  `openingHours` no `completePub`; "Pular e preencher depois" não manda nada e a revisão
  diz "Não informado". Depois do primeiro jogo, `app/completar-perfil.tsx` (capa,
  descrição, horário e oferta) só pede o horário a quem ainda não tem; sem ele e fora do
  Elite, são dois passos.
- **Plano do bar e Superwall (17/12/2026):** o app só vende quando o teste acaba. Durante
  o teste, `app/(bar)/(menu)/plano.tsx` (`Trial`) é nativa: o bar desenhado (`components/bar-front.tsx`),
  quantos dias faltam e o que vem depois. O aviso de que o site vende (`SELLS_ON_SITE`) só
  aparece em desenvolvimento até a Apple conceder o direito de compra externa do Brasil. No
  fim do teste a tela é o paywall `superwall/paywalls/fim-do-teste`, em React, fora do
  workspace do bun (`cd superwall && bun install`): `bun run dev` mostra, `bun run push` sobe
  uma versão sem pôr no ar, `promote` põe. Leia `superwall/DESIGN.md` antes. Produtos e
  preços: os mesmos ids do Stripe, com `<plano>_founder_monthly` à parte. A tela de plano o
  abre sozinha por cima do `Ended` nativo (mesma cara), uma vez por entrada, pelo gatilho
  `plan_ended` (`lib/app-store.ts`, `expo-superwall`): fechar sem comprar volta para a tela
  de antes, e comprar troca para `Confirming`, que relê `getMySubscription` até o webhook
  chegar. O SDK só sobe ali (torcedor nunca fala com o Superwall), só no iPhone e só em
  build; no Expo Go, no Android e sem rede fica o `Ended`
  (`components/plan-offer.tsx`, também em `plano-do-teste`). **Convite de plano nas
  telas do dono:** o recurso trancado aparece no lugar dele, com exemplo, e o convite é
  `PlanNudge` (cartão com X, volta em 3 dias) ou `PlanCta` (botão), de
  `components/bar-owner.tsx`. Um aviso por vez: o convite ganha do alerta de perfil, e
  `useProfileAlert({ enabled })` só lê quando pode mostrar. Cobrança pendente não tem oferta.
- **Avulsas ("06"):** `app/+not-found.tsx` (404) e `app/legal.tsx` (Termos e Privacidade).
  O texto legal vem de `packages/legal`, o mesmo do site.
- **Manutenção (26d, 26e, WEB-466):** o Houdini liga no card "Manutenção do app" dos
  Feitiços (chave `app.maintenance`, com a previsão de volta; confirmação e Grimório). Só o
  app muda: o servidor não recusa nada, então painel do bar, Houdini e login seguem no ar.
  O app lê `GET /api/app/status` (sem sessão, 503 se o banco não responde) ao abrir, a cada
  minuto e ao voltar ao primeiro plano, e guarda a última resposta boa: manutenção é o que
  o servidor anunciou, falha sem anúncio continua no erro de sempre. A tela
  (`components/maintenance.tsx`) cobre o app; "Ver meu código de hoje" abre o código
  guardado no aparelho (`lib/maintenance.ts`, gravado a cada `attendance.mine`, apagado ao
  sair da conta), que a tela do código também usa sem resposta do servidor. No navegador
  DEV, seção "26" (`app/manutencao.tsx`).
- **Explorar ("07"):** `app/explore.tsx`, onde o torcedor com onboarding feito começa, e
  `app/bar/[id].tsx` (página do bar); peças em `components/explore.tsx`, contas puras em
  `lib/explore.ts`. O mapa é o nativo, pelo `react-native-maps` (decisão do dono em
  15/10/2026): Apple Maps na versão apagada (`mutedStandard`, sem pontos de interesse) no
  iOS, Google Maps com `customMapStyle` nas cores da Onside (`lib/map-style.ts`) no Android.
  Roda no Expo Go. Os pinos, o raio e os cards são nossos. **A busca começa pelo jogo**
  (rodada 1 do redesign): a régua do dia, `pubs.gameBoard` (a mesma do web do torcedor),
  traz os jogos perto e os bares de cada um; a fileira de dias e a de jogos ficam no topo, a
  folha mostra o jogo escolhido em Anton, os filtros depois do resultado e o cartão
  compacto (`components/explore-board.tsx`, contas em `lib/explore-board.ts`). "Ao vivo" é
  um cartão escuro por jogo; o bar tocado no mapa vira um cartão flutuante no lugar da
  folha (3b), com os outros pinos a 45%; grupo com Elite dentro vai em acid. A folha de
  filtros conta pela mesma régua. A régua parte
  do aparelho, senão da cidade do perfil (`pubs.getMyCity`; sem conta, a escolhida no
  aparelho), senão São Paulo; o fim do jogo
  ("ao vivo") vem de `@findsports_oficial/db/event-window`, a mesma fonte do servidor. A
  página do bar registra `profile_view` em `/api/bar/commercial-event`, como o web. No
  celular, a página é a 2g da rodada 1 do redesign (`components/bar-page.tsx`): foto com o
  nome, "aberto agora · até" (`openingTurn`) e a nota verificada; o jogo de hoje num cartão
  de tinta com telão, som, a oferta e quantos vão; o rodapé fixo com "Vou assistir aqui";
  círculos sólidos sobre a foto e a faixa com o nome ao passar dela. Sem conta, "Vou
  assistir", "Estou aqui" e o coração levam ao "Entrar". A página do bar segue
  o design até "O que dizem", menos "Ver todas": entram a média das estrelas e os três
  comentários mais recentes aprovados (WEB-451, `readRatingList` em
  `packages/api/src/lib/rating-list.ts`), só das avaliações verificadas. No dia do jogo,
  "Estou aqui" (`components/check-in.tsx`, `attendance.checkIn`) faz o check-in. "Horário" (WEB-397) só com horário informado: o dono grava em
  `/admin` (`pub.updateOpeningHours`), sete faixas em `bar.opening_hours` (0 = domingo, fechar
  antes de abrir vira a meia-noite) e `pubs.getById` devolve `openNow` no relógio de Brasília;
  a regra e o agrupamento ("Seg a qui") são de `packages/api/src/lib/opening-hours.ts`, que o
  web também usa. "Em dia de clássico" não entra. Em "Próximos jogos aqui" vai uma etiqueta
  por jogo: "Vou", senão "Telão", senão "Som ligado" (WEB-399: `event.on_big_screen` e
  `with_sound`, nulos herdam das características, `lib/event-screen.ts`; o dono desmarca no
  "Novo evento"). Abaixo da nota, o resumo de "O que pesou?" (WEB-398, `ratingReasons`):
  até três etiquetas de quem voltaria e de quem não voltaria, sem nome, pelo piso da nota. "Ampliar", no fim da
  lista, dobra o raio só na visita. Com menos de cinco bares com jogo (e fora do "Ao
  vivo"), a lista se completa com os bares perto sem jogo marcado, sob "Sem jogo
  marcado" (`pubs.barsWithoutGame`; decisão do dono e sócios em 21/10/2026). No
  mapa eles são um ponto oco pequeno (`QuietDot`), abaixo das gotas e fora de grupos e
  rótulos, para os com jogo continuarem na frente; tocado, vira a gota grande como os
  outros. **Não existe reserva de mesa** (decisão do
  dono em 16/10/2026, card da seção 08; ADR 0003 revista): "Vou assistir aqui"
  marca presença e, no bar Elite, o servidor já emite o código do balcão
  (`packages/api/src/lib/attendance-ticket.ts`; quem emite é `issuesCounterCode`, em
  `lib/current-plan.ts`, a mesma regra da oferta, de quem vai e da validação). **"reservation"
  é o código de quem vai** (WEB-401): o código mora nas tabelas `reservation` (uma linha
  `confirmed`, ou `cancelled` ao desmarcar) e `reservation_code` (um uso), e os nomes
  ficaram, como os do roteador `barReservations`/`reservationValidation` e dos
  componentes, para não mudar o contrato do app publicado. Pessoas, observação, teto
  por jogo e os estados `pending`/`declined` saíram; os dois valores seguem no enum
  `reservation_status` sem uso. Toda marcação passa por `setAttendance`
  (`packages/api/src/lib/attendance.ts`): `attendance.set`, `ai.confirm` e o "Vou também".
  O Elite desliga a lista de quem vai jogo a jogo no formulário do painel (WEB-437,
  `event.attendance_enabled`): o botão some para quem não marcou, marcação nova e
  chamado de amigo são recusados e Quem vai do painel deixa o jogo de fora; quem já
  marcou fica, com o código valendo. Bar que perdeu o Elite com código em aberto
  (WEB-341) vê em Quem vai só quem tem código a honrar, não a lista inteira.
- **Vou assistir ("08"):** o botão da página do bar abre a folha `app/vou/[barId].tsx`
  (`formSheet` nativo com o vidro do iOS 26: fundo transparente em `contentStyle` e na
  tela; o `ScrollView` é filho direto da tela, com `flex: 1`, senão o
  `react-native-screens` o mede pelo caminho antigo e o conteúdo sai do lugar ou some), que marca a presença; no bar Elite (`pubs.getById` → `issuesCode`) ela dá lugar
  ao código no balcão, `app/codigo/[eventId].tsx` (tela cheia no escuro, brilho no máximo
  pelo `expo-brightness`, QR do `react-qr-code`). O QR leva a
  `/admin/validate?code=`, que no web já abre buscando o código. `app/(fan)/agenda.tsx`
  (a aba Minha agenda e o item do menu "Você"; na aba "Você", tocar "Você" numa tela da pilha abre o menu
  por cima dela, com `disablePopToTop` na aba, e fechar deixa a pessoa onde estava) lista os próximos e os anteriores, e o botão de calendário põe o jogo na agenda
  do celular pelo formulário de evento do iOS (`expo-calendar/legacy`, sem pedir permissão); "Avaliar" abre o pós-jogo
  `app/pos-jogo/[eventId].tsx`: "Você foi?" e "Voltaria?" são um item da fila
  `postGame.pending` e vão juntos em `postGame.answer`, numa transação
  (`packages/api/src/lib/post-game.ts`; web e app leem a mesma fila; `attendance.report`,
  `ratings.submit` e os vizinhos ficam como adaptadores do web publicado antes). Marcar
  "Vou assistir aqui" libera a avaliação, e "Não fui" a recusa. "O que pesou?" são as
  seis etiquetas de `RATING_REASONS` (`packages/api/src/lib/rating-reasons.ts`, id nunca
  reusado), opcionais, gravadas com o "voltaria" em `bar_rating.reasons`; o card de
  avaliação do dashboard web usa as mesmas. A avaliação tem ainda estrelas (1 a 5,
  obrigatórias no app novo), comentário opcional e "Mostrar meu nome" (WEB-451): o
  comentário só aparece depois da revisão da Onside (`/houdini/revisao`,
  `adminReview.decideComment`; recusado não aparece em lugar nenhum e o torcedor não é
  avisado), e o nome só de quem ligou o interruptor. **Só a avaliação verificada entra
  na nota** (WEB-408): código validado no balcão ou check-in "Estou aqui" (até 150 m do
  bar, na janela do código, um por jogo, `packages/api/src/lib/check-in.ts`).
  `bar_rating.verified` é do banco (triggers da migration 0083, a mesma regra da
  visita); os contadores do bar (`rating_count`, `rating_positive`, `rating_stars_*`)
  contam só as verificadas, e o resumo de etiquetas e "O que dizem" também. A não
  verificada é gravada e aparece para o dono (selo "Não verificada") e na revisão.
  Quem pode responder não mudou: intenção de ir, "Vou assistir aqui" ou check-in. O rodapé de Meus jogos abre o ranking do mês (WEB-409). "34
  pessoas vão, entre elas Marina e Rafael" (WEB-404) sai de `readGoing(eventIds,
  viewerId)` (`packages/api/src/lib/attendance.ts`): só nomeia amigo aceito com
  `activity_visibility` "todos" ou "amigos", mesmo abaixo do piso (aí sem contagem); quem
  não é amigo nunca é nomeado. Frase e pilha em `goingSummary` (`lib/explore.ts`). "Desmarcado" nos anteriores não entra (decisão
  do dono em 21/10/2026): desmarcar apaga a presença e não fica registro. O que o
  design mostra e não existe avisa "chega em breve" (`components/soon.tsx`).
- **Conquistas ("09", WEB-403):** `app/(fan)/voce/conquistas.tsx` (estante, 2i, no menu
  "Você") e `app/conquista/[id].tsx` (a medalha, 2j; com `?nova=1`, a conquista
  desbloqueada, 2k). O design só desenha o escuro; no claro, tinta e papel trocam, o
  vermelho entra no lugar do acid em texto e a bloqueada sai em cinza-pedra
  (`useMedalPalette` em `components/medal.tsx`, `LOCKED_LIGHT` em `lib/medals.ts`). As regras são do
  servidor (`packages/api/src/lib/achievements.ts`, `achievements.mine`): nada é gravado,
  tudo sai das visitas e das avaliações. **Visita** é uma fonte só,
  `packages/api/src/lib/visits.ts` (uma linha por torcedor e jogo; hoje o código validado
  no balcão e não desfeito, e o check-in "Estou aqui" do WEB-408): conquistas, "Já
  fui", amigos e recomendações a leem. "Quem vai", o alerta interno e a
  análise comercial leem o código de propósito (é o registro do bar, não a visita). A 2k abre sozinha quando sai medalha nova
  (`components/achievement-watcher.tsx`; a tela do código pergunta a cada 5 s até o
  balcão validar). **A medalha 3D é uma WebView**, não `expo-gl`: o three roda no WebGL
  do Safari (`assets/medal/viewer.html`), porque o `expo-gl` congelava a tela quando uma
  textura subia depois do primeiro quadro e não mostrava nada num segundo contexto. Estante,
  perfil e listas usam a miniatura pronta (`assets/images/medals/*.webp`). Visualizador e
  miniaturas saem do desenho do design (`o3d.js`) por `bun apps/mobile/scripts/medals/generate.ts`;
  medalha nova é uma linha em `ACHIEVEMENTS` e outra em `lib/medals.ts`, e o gerador de
  novo. Para ver com dados: `apps/mobile/scripts/conquistas.sql` (`-v fan=<e-mail>`).
- **Perfil (10, tela 2l):** `app/(fan)/voce/perfil.tsx`, aberto pelo menu "Você". Só lê
  o que já existe (`achievements.mine`, `attendance.visits` e `mine`, `pubs.getFavorites`,
  `getMyPreferences`, `getMyCity`, `postGame.pending`); as contas ficam em `lib/profile.ts`.
  "Suas comunidades" do design não entrou (comunidades não existem), "Tenho um bar"
  saiu a pedido do dono; a engrenagem, "Raio de busca" e "Esportes" abrem as
  Configurações.
- **Configurações (11f–11i, escolhidas pelo dono em 20/10/2026):** `app/configuracoes.tsx`, aberta
  na aba "Você" por `app/(fan)/voce/configuracoes.tsx`, com a barra (na raiz, para os links)
  (`?aba=preferencias|avisos|conta|privacidade`), pela engrenagem do menu "Você" e do
  Perfil, por "Preferências" no menu e pelo sino de Avisos. Contas puras em
  `lib/settings.ts`. No lado a lado a seção abre ao lado do menu "Você"; o dono do bar, que
  não o tem, fica na tela em coluna, só com Conta (sem `@usuário` e cidade) e Privacidade (só
  "Baixar meus dados"): o resto são leituras do torcedor, que o servidor recusa ao bar.
  Preferências: a frase do perfil, "Recomeçar sugestões"
  (`recommendations.reset`), esportes e times ("Editar" abre `onboarding/sports` e
  `teams` com `?edit=1`, que começam do que a pessoa tem e salvam no fim por
  `updateMyPreferences` e `updateMyTeams`) e o raio (`updateUser({ searchRadiusKm })`). Conta:
  nome (`updateUser`), cidade (`app/cidade.tsx`, `updateMyCity`), senha
  (`app/senha.tsx`, `changePassword`, derruba os outros aparelhos), sessões
  (`listSessions`, revogar por `/revoke-session-by-id`; a lista pede login de menos de
  um dia, `freshAge`, senão pede para entrar de novo), sair e excluir (`deleteUser` com
  a senha). Foto (WEB-419, `lib/avatar.ts`): seletor ou câmera do sistema com recorte
  quadrado, 512 px em JPEG e o mesmo `POST /api/user/avatar` do web (URL assinada do R2,
  depois `updateUser({ image })`); sem as chaves do R2 o servidor responde 503 e o app
  mostra a frase dele ("Upload de foto indisponível no momento."). Para testar o
  upload, suba o web com `R2_MEDIA_*`, `CF_ACCOUNT_ID` e `MEDIA_PUBLIC_ORIGIN` (o
  bucket é o de produção, `onside-media`, na chave `users/<id>/avatar`); para ver o
  503, suba com essas variáveis vazias. A foto aparece no menu Você, no Perfil, na Conta
  e no quadrinho dos amigos (`Avatar` com `image`). Duas etapas: `app/duas-etapas.tsx`
  (senha, "Abrir no app autenticador" com o `otpauth://`, QR e chave, código de 6
  dígitos em `components/code-boxes.tsx`, códigos de recuperação; ligada, desliga com a
  senha). Ligar troca a sessão: a lista de aparelhos é relida. O `@usuário`
  dos amigos se troca na Conta. Avisos segue o desenho com os controles desligados e o
  aviso de "em breve" (o push existe, mas sem preferência por tipo: ver "Push"); em Privacidade, "Onde você foi" funciona
  (quem vê os bares e jogos, quem pode te adicionar, "Me encontrar pelo e-mail"), "Aparecer no ranking global" grava
  `user.ranking_global` (WEB-465), comunidades seguem "em breve", e "Baixar meus dados" pede o arquivo (`account.requestExport`, WEB-418): o
  servidor monta o JSON (perfil, preferências, favoritos, jogos, avaliações, amigos e
  conquistas; de outra pessoa, só nome e `@` de amigo; para bar, `barData`) e o manda de
  anexo para o e-mail da sessão, um pedido a cada 24 h por conta (`rate_limit`, chave
  `data-export:user:<id>`; o segundo volta `TOO_MANY_REQUESTS` com a frase para a tela, e
  envio que falha devolve o pedido). A política de privacidade (seção 13) cita o caminho. "Reservas" do 11g virou "Vou assistir", porque
  não existe reserva de mesa.
- **Amigos (S1 do design, 11a–11d, decisões do dono em 21/10/2026):** só na API e no
  app; o web não tem tela (por isso o branch só vai para master com o app pronto). Banco:
  `friendship` (`packages/db/src/schema/social.ts`, uma linha por dupla em qualquer
  direção, pendente até aceitar; recusar ou desfazer apaga) e, em `user`, `username`,
  `friend_code` ("GB-4821", o do QR), `activity_visibility` e `friend_requests_from`
  (Privacidade, 11i). `@` e código nascem no primeiro uso (`ensureSocialIdentity`). Regras
  em `packages/api/src/lib/friends.ts`, roteador `friends`. Telas: `app/(fan)/voce/amigos`
  (11a, item "Amigos" do menu "Você"; no design abre pelo Ranking), `amigos-busca` (11b,
  "Perto de você" é a mesma cidade), `meu-codigo` (11c, QR do link de convite e leitor
  pelo `expo-camera`), `amigo/[id]` (11d: nível, o mês lado a lado, o jogo marcado com
  "Vou também", bares em comum, tudo pela privacidade da pessoa), `contatos` (a conta não
  tem telefone: o app manda o SHA-256 dos e-mails da agenda, pelo `expo-contacts/legacy`,
  e só aparece quem deixou "Me encontrar pelo e-mail" ligado, `user.findable_by_email`,
  padrão ligado, interruptor em Privacidade, dono em 16/11/2026, e aceita pedido de
  todos; teto de 500 hashes por dia por conta, os primeiros 500 de cada chamada, e
  recusa em conta com menos de um dia, dono em 20/11/2026).
  Sugestões só de amigos de amigos. A cidade de outra pessoa só sai na lista de amigos
  aceitos (`overview`); busca, código, pedidos, sugestões, perfil e contatos a devolvem
  nula, e a busca por nome não lista quem escolheu "Ninguém" para quem não tem nada com
  ela. `byCode` e `joinByInvite` dividem 10 tentativas por hora. O link de
  convite é `/convite/<código>` no web (página `noindex` que abre `onside://convite/…`):
  o convite manda um pedido a quem convidou, como pelo código (sem aceite direto: o
  código é permanente e curto; aceite direto só com um convite de uso único, ainda por
  fazer), pela regra de "Quem pode te adicionar"; sem conta, o app guarda o código
  (`savePendingInvite`) só no toque de "Criar conta e pedir amizade" ou "Entrar e
  pedir" (abrir o link não guarda, "Fechar" apaga), por 1 h e preso à conta que
  tocou, e as abas do torcedor mandam o pedido depois, já com sessão (`usePendingInvite`).
  "Convidar" (comunidades) avisa "em breve". Pedido respondido e
  sugestão adicionada ficam na tela com o botão trocado até ela abrir de novo
  (`useKept`): tirar a linha fazia o card pular, e `LinearTransition` não anima a
  altura do `Card`. Dados de teste: `apps/mobile/scripts/amigos.sql`.
- **Ranking do mês (13 do design, 10d e 11e; WEB-409):** `app/(fan)/voce/ranking.tsx`, pelo
  item "Ranking" do menu "Você" e pelo rodapé de Meus jogos. Nada é gravado: `ranking.friends`
  (`packages/api/src/lib/ranking.ts` e `ranking-read.ts`) conta das visitas (`visits.ts`) você
  e os amigos aceitos que deixam os amigos ver a atividade (`canSeeActivity`, como o perfil de
  amigo; "Ninguém" não entra). Métricas do design: bares diferentes (padrão), jogos, bairros e
  conquistas desbloqueadas no mês. O mês é o de Brasília pela data do jogo e vira à 0h do dia
  1º; empate vai para quem chegou primeiro ao número, e com zero pelo nome. As setas comparam
  com a posição de uma semana atrás (no começo do mês, sem setas). A aba Comunidades avisa
  "em breve". Sozinho (sem amigo visível), a tela é o 11e. Dados de teste:
  `apps/mobile/scripts/ranking.sql`, depois de `conquistas.sql`.
- **Ranking da cidade (Rodada 27, 27a–27c; WEB-465):** aba Global e
  `app/(fan)/voce/ranking-cidade.tsx` (pelo "Ver todos"), peças em
  `components/city-ranking.tsx`. `ranking.city` (`readCityBoard`) pagina por posição
  (`row_number` no banco): `cursor` 0 traz o top 8, os seguintes 30, e toda página traz a sua
  vizinhança (você e 2 de cada lado), fixa abaixo do corte "N TORCEDORES"; tocar no corte
  traz a próxima página até o topo encostar em você (`cityLayout`, `lib/ranking.ts`). Só
  "Bares no mês" e "Jogos". Entra na lista quem ligou `user.ranking_global` (nasce desligado;
  Configurações › Privacidade ou o interruptor do 27c) e não tem "Ninguém" em
  `activity_visibility` (`listedInCity`). Aparecem nome, `@` e número, sem foto. Quem está
  fora não aparece para ninguém e também não vê a própria posição (o 27c no lugar da aba).
  Filtro de bairro, setas e a medalha Cidade ficaram para depois. Dados de teste:
  `apps/mobile/scripts/ranking-cidade.sql`, depois de `ranking.sql`.
- **Chamado de amigo ("Chamar Marina", Rodada 24):** tabela `friend_call` (um por de, para e
  jogo; pending, going, not_now). Quem cria é `createFriendCall`
  (`packages/api/src/lib/friend-calls.ts`; só amigo aceito, jogo começado recusa pela mesma
  precondição de marcar presença, `attendableGame`, bar fora do ar é `NOT_FOUND`, repetido devolve `duplicate`), chamado
  pelo `ai.confirm`. `friends.respondCall` só pelo destinatário e uma vez (o `update` só
  pega linha `pending`, na mesma transação da presença: se ela falhar, nada muda): "Vou
  também" passa por `setAttendance` (código no Elite), "Agora não" não avisa quem chamou. Desfazer ou
  recusar amizade apaga os chamados da dupla. Em Avisos (`CallCard` em `app/avisos.tsx`),
  aba Amigos e Tudo: `calls` (pendente some quando o jogo começa) e `callsAccepted` ("Marina
  vai também"); o "Vou também" sai dos dois lados se a presença for desmarcada. A frase do design ("o Gabriel foi avisado") vai sem gênero. A 24g é push
  (WEB-429, ver "Push"): o chamado vai a quem foi chamado e o "Vou também" a quem chamou.
- **Bares pra você (08 Sugestões, Rodadas 22 e 23, WEB-425):** `app/bares-pra-voce.tsx`
  (tela cheia, pelo item do menu "Você" com o selo "N novos"), `app/por-que.tsx` (22c, folha),
  baralho e card em `components/suggestions.tsx`, frases em `lib/suggestions.ts`. **Uma rodada de
  até cinco bares por dia** (dono, 21/10/2026), gravada em `recommendation_round` na primeira
  leitura do dia com localização (`recommendations.today`); vira às 10:00 de Brasília
  (`lib/recommendations/round.ts`) e não muda no dia. O ranking tem 5 posições (`count`; o perfil
  do web segue com 3). Curti = favorito + `high_intent`; Passo = `dismiss`, 30 dias; Voltar =
  `recommendations.undo` (sem resfriamento). Avisar (`bar_game_alert`, bar + esporte ou time) e
  Lembrar (`game_reminder`) viram avisos em Avisos por `recommendations.notices`; sem push
  ainda (só o "3 h antes" da busca com IA sai por push, ver "Push").
  "Vou assistir" do card manda `runId` para `attendance.set` (atribuição `attend`). O card é escuro
  nos dois temas, como no design. As frases só usam números do servidor (`facts`); a nota pública
  respeita o piso e o `app_config`. Os nomes dos amigos no "Combinou" (23d) ainda não existem
  (WEB-404): hoje vai a contagem de `readGoing`, com o ponto de encaixe comentado. Dados de teste:
  `apps/mobile/scripts/bares-pra-voce.sql`; estados de fim e vazio no DEV (`?estado=`).
- **Busca, avisos e filtros (seção 08 nova, Rodada 18 do design, telas 19a–19i):**
  - **Filtros (19d):** `app/filtros.tsx`, folha nativa aberta pelo botão redondo da fileira
    do Explorar. Mexe num rascunho e aplica no "Ver N bares" (a contagem é uma
    `pubs.search` com o rascunho, montada por `searchInput` de `lib/filters.ts`, a mesma do
    mapa: mesmo raio e o mesmo limite de 30, então o botão diz "Ver 30+"). "Quando" conta jogos por dia com `pubs.gameDays`. "Só
    bares com jogo publicado" (`gamesOnly`) esconde os bares sem jogo da lista e do mapa;
    nasce desligado, ao contrário do design. Abaixo de "No bar", chips por grupo
    (`CHIP_GROUPS`, WEB-455): Pagamento (Pix, Cartão, Vale-refeição, Couvert = "cobra
    couvert") e os itens novos do catálogo que a folha do design não desenha (Drinks,
    Opção vegetariana, Perto do metrô, Bicicletário); todos podem virar atalho. O antigo
    "Pix e cartão" (id 14) está em `HIDDEN_AMENITY_IDS` (`packages/api/src/lib/amenities.ts`):
    os bares o mantêm gravado, a busca e a escrita o aceitam, nenhuma tela o mostra; a
    migration 0075 deu Pix e Cartão a quem o tinha.
  - **Atalhos (19e):** `app/atalhos.tsx`. Até cinco filtros fixados no topo do mapa, mais o
    "Ao vivo", que é fixo e só aparece com jogo rolando. Guardados no aparelho (SecureStore);
    sem nada salvo, a fileira é Hoje, Telão, Área externa e o esporte principal. Contas em
    `lib/filters.ts`; o estado (`filters`, `shortcuts`, `focus`) mora em
    `components/explore-state.tsx`, montado em `app/_layout.tsx` para a folha alcançar.
    "Fim de semana" não entrou: a busca filtra um dia só.
  - **Busca (19a, 19b):** `app/busca.tsx`, pela lupa do Explorar. Contas em `lib/search.ts`
    sobre os bares num raio de 10 km; time e campeonato vão também ao servidor
    (`pubs.search` com `championship`). Recentes no aparelho. "Ver no mapa" põe `focus` no
    estado e o Explorar leva o mapa até o bairro. "Pedido mais específico?" abre a busca com
    IA (2h).
  - **Avisos (19c):** `app/avisos.tsx`, pelo sino. Montados do que já existe
    (`lib/notices.ts`): oferta liberada (código validado com oferta), jogo dos seus times
    perto (`pubs.search` com `teamIds`), conquista desbloqueada e, dos amigos
    (`friends.notices`), pedido recebido (Aceitar e Recusar no cartão), pedido aceito
    (30 dias) e o chamado de amigo (Rodada 24). No topo, "Seu jogo de hoje" com os amigos que vão (`todayGoing`). As abas
    são as do design, Tudo, Jogos e Amigos; conquista só em Tudo. Ranking e comunidades
    ainda não existem. "Lido" fica no aparelho. Por push, só o chamado de amigo e o
    lembrete "3 h antes" (ver "Push").
- **Push (WEB-416, WEB-429):** servidor em `packages/api/src/lib/push.ts`, pelo serviço da
  Expo (`exp.host/--/api/v2/push/send`, sem SDK). O app registra o token em `push.register`
  (tabela `push_token`, chave o token, **presa à sessão**: sair da conta, revogar o aparelho
  em Sessões ou trocar a sessão no 2FA apaga a linha em cascata, e o app registra de novo
  quando a sessão muda; permissão negada nos ajustes do celular chama `push.unregister`). Token
  de outra conta com a sessão dela viva não muda de dono (resposta normal, só
  `push_token_rebind_refused` no log); com ela vencida, passa para quem registrou. Token
  que a Expo dá como `DeviceNotRegistered` sai no envio; os recibos não são lidos. Gatilhos
  hoje: o chamado de amigo (24g, em `createFriendCall`, com a categoria `friend_call`), "Marina
  vai também" (`friends.respondCall` com "Vou também", depois do commit; "Agora não" não avisa
  ninguém) e o "Me lembrar 3 h antes" (`pushDueReminders`, cron `*/15 * * * *` do Worker,
  `PUSH_CRON`; o diário não serve, o lembrete é 3 h antes; uma vez por lembrete,
  `game_reminder.pushed_at`; pedido já dentro da janela não sai). **O cron só consulta o
  banco com `PUSH_ENABLED=1`**: desligada (padrão em produção e no preview) ele volta na hora,
  sem acordar o Neon a cada 15 min. Ligue (nas `vars` do `wrangler.jsonc`) junto com o EAS e o
  Firebase, quando houver aparelho com token. Tudo sai depois da resposta (`runInBackground`) e falha só vai ao log (`push_failed`).
  **Ainda só em Avisos, sem push:** "Lembrar" de Bares pra você (dia do jogo, falta decidir a
  hora), "Avisar" (`bar_game_alert`, quando o bar publica), oferta liberada, jogo dos seus times
  perto, conquista nova e pedido de amizade. Não há preferência de avisos no servidor: os
  controles da aba Avisos das Configurações seguem desligados e todo push sai para quem deu a
  permissão. No preview, `PUSH_DELIVERY=console` (o banco é cópia de produção) põe a mensagem
  no log; `EXPO_ACCESS_TOKEN` só se o projeto da Expo ligar o envio protegido. Testes:
  `push.integration.test.ts` dubla a Expo pelo `fetch`.
  No app, `lib/push.ts`: no Expo Go não carrega nada (o módulo lança no Android e avisa no
  iOS). A permissão é pedida uma vez, logo depois de uma ação que gera aviso (lembrar, avisar,
  pedir ou aceitar amizade, o "Confirmar" da IA), nunca na abertura. `PushResponder` (layout
  raiz) registra o aparelho a cada sessão e abre `data.url` da notificação tocada (Avisos para o
  chamado, a página do bar para o lembrete). Os botões da 24g: "Vou também" e "Agora não"
  respondem sem abrir o app (`friends.respondCall`; já respondido conta como feito, outra
  recusa vira notificação local com a frase do servidor), "Ver o bar" abre a página. Com o app
  fechado, só o Android roda o botão, pela tarefa do `expo-task-manager`, definida em
  `apps/mobile/index.ts` (a entrada do app, que importa `lib/push` antes do expo-router).
  **O que falta do dono:** (1) `eas init` e `extra.eas.projectId` no `app.json` (sem ele o app
  não pede token); (2) Android: projeto no Firebase com o app `sh.onside.app`, o
  `google-services.json` em `apps/mobile/` (fora do git; ou `GOOGLE_SERVICES_JSON` com o
  caminho) e a chave da conta de serviço do FCM V1 subida no projeto da Expo (`eas
  credentials`), depois `bunx expo run:android`; (3) iOS: conta paga da Apple para a chave
  APNs. Até lá, `app.config.ts` tira o `aps-environment` que o `expo-notifications` liga,
  senão a equipe pessoal não assina o build no aparelho; com a conta, build com `IOS_PUSH=1`.
  Expo Go não recebe push remoto: só build de desenvolvimento.
- **Pins do mapa (Rodada 21, família Gota, 21a, escolhida pelo dono em 20/10/2026):**
  gota com a ponta reta da marca (`MapDrop` em `components/explore.tsx`): tinta com copo,
  vermelha com telão e halo na ponta se ao vivo, acid com estrela se Elite. Só o ao vivo
  ganha a pílula com o nome à direita; o bar tocado vira a gota maior com o balão de nome e
  "HOJE 21:30" e os outros não apagam. Grupo é um círculo com selo. No Apple Maps o `anchor` é
  ignorado: a ponta cai no bar pelo `centerOffset` que `dropBox` calcula (o `anchor` fica
  para o Android). Cada tipo de marcador (gota, gota com pílula, tocado) tem chave própria
  e nasce de novo ao trocar: mudar tamanho e `centerOffset` de um marcador vivo o deixava
  fora do lugar, e o `zIndex` só vale na criação. O halo do ao vivo passa da caixa por
  baixo para não roubar o toque da gota vizinha. As mesmas gotas valem nos recortes de mapa da busca e no mapa da
  página do bar (a gota grande com o balão, como a do bar tocado), e
  o raio de busca aparece como círculo tracejado no Explorar (`RadiusCircle`, também nos
  filtros e na busca, com miolo mais forte).
- **Mapa sem amontoado (Rodada 20, 20a–20d):** cada bar vira grupo (colados a menos de
  60 pt na tela, com selo de quantos ao vivo; tocar aproxima), ponto (o padrão: tinta,
  vermelho se ao vivo, acid se Elite) ou rótulo (só ao vivo e Elite, por prioridade, que
  caibam sem encostar e fora do cabeçalho e da folha). Zoom de bairro (mais de 4 km na
  tela): grupos, pontos e nomes de bairro, sem rótulo; de rua: sem grupo, até 3 rótulos;
  mais perto que 1,5 km: rótulo em todos que couberem. Tocar num bar o seleciona: os outros apagam para 45% e a folha
  troca para o card dele; tocar no mapa solta. Grupos pela `supercluster` (tocar abre no zoom em que o
  grupo se separa; o índice só é refeito quando os bares mudam, `indexCache`) e o resto em `lib/map-layers.ts`, sobre os cantos reais da tela
  (`getMapBoundaries`); debaixo do cabeçalho não sai rótulo. A camada nativa do MapLibre
  faria isso sozinha, mas sai do Expo Go: WEB-417, sem compromisso. A câmera abre no raio da pessoa, com a
  região da tela toda e o centro deslocado para a faixa livre: `mapPadding` e
  `edgePadding` no iOS abriam três vezes mais longe. A folha abre mais baixa (título e
  um card, com o seguinte sumindo num degradê antes da barra de abas, para dizer que a
  lista continua; com um bar só, sem degradê) e o botão de alfinete acima dela volta ao raio.
- **Abas do torcedor:** a barra é nossa, no desenho do Visor (dono, 28/12/2026):
  `SideNav` (`components/side-nav.tsx`), a mesma do celular, do iPad e do dobrável, sem a
  `NativeTabs`. Cápsula de vidro (`expo-glass-effect`) de 62 pt e o círculo da IA ao lado; a
  pílula tem a largura exata da aba. O vidro é `interactive` com o conteúdo dentro dele (irmão
  por cima não recebe a luz do toque), e a sombra também: por fora ela não crescia com o vidro
  e, segurando, desenhava uma segunda barra. **Não vibra**, como a do sistema (dono,
  01/01/2027). A barra do sistema não serviu: no iOS 27 a pílula dela é mais larga que a aba e
  invade o ícone do lado, e nenhuma API muda isso.
  **No iPhone com iOS 26 a pílula é a lente do sistema**, por `modules/liquid-tabs` (módulo
  local do Expo, só em build): um `UISegmentedControl`, que usa a mesma lente da barra de
  abas. Ela vai ao dedo no toque, estica com a velocidade e assenta; o módulo acende e cresce
  15% o ícone debaixo dela, como a barra do sistema. A lente anda na thread principal:
  trabalho pesado na troca de aba vira tranco nela. No Android, no iOS anterior, no Expo Go e
  com movimento reduzido fica a nossa (`TouchTabs`), que esmaece de uma aba para a outra e,
  arrastada, segue o dedo.
  Tocar de novo na aba aberta não volta ao topo da lista (a nativa fazia).
  **As telas ficam em `TabScreens`** (`components/tab-screens.tsx`), um navegador pequeno que
  mantém as quatro montadas na mesma ordem e tira da janela as que não estão à vista. Não
  troque por `NativeTabs` escondida nem por `Tabs`: em trocas rápidas uma perde a seleção e a
  outra abre a pilha em branco ou derruba o app (o porquê está no arquivo).
  Como as telas não remontam, trocar de aba relê o que venceu (`refetchQueries` com `stale`
  em `TabScreens`): sem isso, a mutation feita em outra tela não chegava à Minha agenda. Aba
  só da conta usa `enabled: fan`, porque o visitante também a tem montada. A folga das telas
  sai de `useNavInsets` (`left` e `right` no Duo e no Galaxy Tab), pela mesma barra que está
  na tela (`useNavKind`).
  Ícones em PNG gerados dos nossos (`assets/images/tabs/`, tabela em
  `components/tab-icons.ts`, claro e escuro), por `bun apps/mobile/scripts/tabs/generate.ts`
  (o Jules não); o meio-tom sai opaco, senão o ícone escurece quando a lente o copia. **Só ícone, sem nome** (dono, 28/12/2026): o nome vai no
  `accessibilityLabel`; a escolhida troca para `*-on`, do mesmo tamanho, com o acento.
  **São quatro abas**: Explorar, Bares, Minha agenda e Você (dono do bar: Hoje, Jogos,
  Desempenho e Bar). A aba do menu tem setinhas ▲▼ e mostra o ícone da tela aberta nela
  (`MENU_SCREENS`). Bares (a antiga Favoritos) é "Seus bares"
  (17b, 17d e 17e da Rodada 17), `app/(fan)/favoritos.tsx`: "Já fui" (calendário e visitas
  por mês, `attendance.visits`, os códigos validados), "Salvos" (a semana dos jogos dos
  salvos) e "Bares" (só os salvos, por bairro, perto ou A–Z, com quantas vezes foi a cada um).
  A barra tem Bares onde o design tem Ranking (o dono trocou em 16/10/2026); o Ranking fica
  no menu "Você". "Você" é aba de verdade (a barra a mantém marcada): mostra a aba de onde se
  veio (Explorar, Seus bares ou Minha agenda) com o menu por cima, e fechar volta para ela. O
  menu não é outra peça: a cápsula cresce para cima e vira ele (`useMenuGrow` em
  `components/tab-bar.tsx`, mola interrompível, fechar mais rápido que abrir; com movimento reduzido só esmaece).
  O conteúdo é preso ao topo do vidro e sobe com ele. Anima a
  folha de vidro vazia, e o conteúdo aparece por cima, porque o `GlassView` não desenha com
  opacidade a meio caminho. O item de agora é acid com texto em tinta. O estado que as abas
  dividem (filtros, folha, localização) fica em `components/explore-state.tsx`. Por baixo do
  menu fica a própria aba, viva: `TabScreens` a mantém na janela e a pilha do menu tem o fundo
  transparente. Uma segunda cópia montava outro mapa, e uma foto dela travava a lente da barra
  a cada troca. Ao sair da aba "Você", a pilha dela volta ao menu
  (`voce/_layout.tsx`). **Dono do bar:** o mesmo em `app/(bar)/_layout.tsx`, com Validar no
  círculo; a aba "Bar" é a pilha `app/(bar)/(menu)/` (Quem vai, Meu espaço, Fotos, Plano e
  Configurações, com a barra à vista). Validar, Novo jogo e o cadastro cobrem a barra, e
  saem para uma tela da pilha por `dismissTo`. Borda tracejada de um
  lado só não aparece no iOS: o picote do card é `react-native-svg`. O banco local nasce sem jogos: crie
  eventos para hoje nos bares de teste para ver os pinos, ou rode
  `apps/mobile/scripts/jogos-hoje.sql` (oito jogos de hoje nos bares de teste; o simulador
  precisa da localização na Vila Madalena) ou
  `apps/mobile/scripts/bar-do-ze.sql`, que monta o "Bar do Zé" completo da tela 2g (jogo ao
  vivo, próximos jogos, oferta, nota, 34 presenças, todas as características). Publicar no Android vai pedir
  chave do Maps SDK for Android em `app.json`.
- **Tema escuro:** o design só desenha conta, onboarding e avulsas no claro; no escuro valem
  as mesmas formas com tinta e papel trocados e o acid no lugar do vermelho. **Uma tabela de
  cores só**, `PALETTE` em `components/theme.tsx` (claro e escuro), lida de dois jeitos:
  `usePalette()`, que lê o `PaletteProvider` montado em `app/_layout` (cor calculada em JS:
  `palette.dark ? … : …`, `interpolateColor`, gradiente, tom do `Glass`), e as constantes de
  `components/ui.tsx` (`FG`, `BG`, `SUB`, `HOT`, `CARD`, `LINE`, `DROP`, `EDGE`, `SPARK`…),
  que saem da mesma tabela como `DynamicColorIOS`: trocam
  sozinhas e servem no `StyleSheet` de módulo e no SVG, sem hook. Cor nova que mais de uma
  peça usa entra na tabela; `themed(claro, escuro)` fica para um valor avulso de um lugar
  só. Peça não recebe a paleta por prop: chama `usePalette()`. Trocar uma cor de uma peça
  é prop dela (`Card fill`, `shadow`); um trecho com outra paleta (o ingresso claro sobre a
  tela escura) vai dentro de `<PaletteProvider value={…}>`, que vale para tudo dentro dele.
  A IA (`components/ai/theme.ts`) e a medalha (`useMedalPalette`) estendem a tabela com as
  cores só delas. Texto sem `color` sai preto: passe `FG`. `INK`/`PAPER` são as cores
  fixas (texto e ícone sobre acid ficam `INK`, com `accent={LIVE}`). **No Android o tema é
  o de quando o app abriu** (`DARK_AT_OPEN`), nas constantes e na paleta, até ele abrir de
  novo: lá não há cor dinâmica. Tema em JS é `useDark()`, nunca o `useColorScheme` do
  react-native, que misturaria os dois.
- **Fonte grande do iOS:** o `Text` de `components/ui.tsx` acompanha o "Texto maior" até
  `MAX_FONT_SCALE` (1,35×, o maior tamanho fora dos de acessibilidade); acima disso,
  chips, botões e cards de altura fixa cortavam o rótulo (nos de acessibilidade a letra
  chega a 3,1×). Já usam: filtros, página do bar e as peças de `ui`, `card` e `explore`;
  o resto ainda importa o `Text` do `react-native`. Um `maxFontSizeMultiplier` próprio vence.
- **Barra de status:** `useStatusBar` (`components/ui.tsx`), no foco e no `transitionEnd`.
  Não use `<StatusBar>` (com telas empilhadas, a de baixo ganha) nem a opção
  `statusBarStyle` da pilha (o Expo Go não liga `UIViewControllerBasedStatusBarAppearance`
  e mostra erro). Toda `WebView` leva `autoManageStatusBarEnabled={false}`: ligada (o
  padrão), ela guarda a cor da barra de quando nasceu e a devolve a cada janela que o iOS
  mostra ou esconde (teclado, a foto da tela que o "Salvar Senha?" tira). A do Turnstile
  nasce no login, de barra clara, e o relógio ficava branco no Explorar claro depois de
  entrar.
- **Movimento das telas de conta:** `components/motion.tsx` (entrada em sequência pelo
  `Screen`, pressão dos botões, erro que treme, háptico do `expo-haptics`). Animação de
  entrada (`entering`) é **constante de módulo** (`POP`, `SWAP`...): o Reanimated 4
  recomeça a entrada quando o objeto muda, e um `ZoomIn.delay(...)` escrito no JSX é um
  objeto novo a cada renderização. Nada de transparência animada em cima de vidro.
- **Navegador de telas (só em desenvolvimento):** a aba "DEV" na borda direita
  (`components/dev-tab.tsx`) abre `app/dev.tsx` (a tela fica em `dev/navegador.tsx`, que a
  rota só carrega com `__DEV__`, para ficar fora do bundle de produção), a lista das telas pelo código do design
  (4b…4n, 2p, 11p…11x, 2d/2e; B1 e B2 recarregam o app para ver a splash). Tocar num item abre a
  tela montada de novo; "Recarregar esta tela", ou segurar a aba, monta a atual outra vez
  (a entrada toca de novo). Tela nova entra na lista de `SECTIONS`
  (`dev/navegador.tsx`). O dublê da IA (`lib/ai-dubla.ts`) também só entra por `require`
  dentro do `__DEV__`.
- **Tocar e digitar no simulador:** `idb` (`brew install facebook/fb/idb-companion` e
  `pip install fb-idb`; `idb connect <udid>`, `idb ui tap --udid <udid> x y` em pontos,
  `idb ui text`). Com `recordVideo` dá para conferir a microinteração quadro a quadro.
  O simulador do Xcode 27 não tem menu de girar: `idb ui rotate --udid <udid> LANDSCAPE_LEFT`
  (e `PORTRAIT`) gira o iPad. Em alguns aparelhos `simctl io screenshot` falha
  ("Invalid argument"); `idb screenshot --udid <udid> <arquivo>` funciona.
- **Tablet e dobrável (WEB-483, base no WEB-486):** o app abre em tela cheia no iPad
  (`supportsTablet`) e gira; celular e capa de dobrável ficam em retrato. No iPhone é o
  `UISupportedInterfaceOrientations` do `app.json`, nunca o `lockAsync`: travado em tempo
  de execução, o Duo seguia preso em retrato depois de aberto, e o app aberto com o celular
  deitado mostrava a splash de lado. No Android é `usePortraitLock` (menor medida da janela
  abaixo de 600). O layout vem de
  `useLayout()` (`components/layout.tsx`, contas em `lib/layout.ts`), pela largura da janela e
  pelo sistema, nunca pelo modelo: `phone`, `duoClosed` (iPhone com mais de 460 pt),
  `split` (lista e detalhe lado a lado: tablet deitado e dobrável aberto; `split` é a largura
  da lista, ou a metade no dobrável) e `stack` (tablet em pé); `wide` marca a terceira coluna
  (13″ e Tab S11 Ultra deitados). A navegação também: `tabs` (a barra no pé do
  celular), `float` (barra flutuante embaixo: iPad e dobrável aberto; com a tela dividida, no
  meio do lado direito nas quatro abas, para não pular de lugar na troca; nas páginas de uma
  coluna só do Você, como Conquistas, ela desliza até o meio da tela),
  `duoRail` (faixa da direita do Duo) e `rail` (Galaxy Tab, com a IA no topo e os atalhos),
  em `components/side-nav.tsx`. Em todos, a barra é a do celular (o dono pediu, o design tinha a
  antiga); em pé (Duo, rail) a cápsula fica de pé. As telas moram em `TabScreens`, fora da
  barra, para abrir o dobrável não as remontar. Telas das abas descontam a navegação por
  `useNavInsets()` (`useTabBarSpace` é o `bottom` dele); o primeiro acesso (4o) cerca o botão
  da IA por `useAiButtonCenter`. Há ainda `table` (meio dobrado na mesa: Duo em laptop, Flex
  Mode; `split` é a altura da metade de cima) e `cover` (tela de fora do Z Flip 8, 360 x 400 dp,
  nav `none`); `gap` é a largura da dobra, e o painel da direita começa em `split + gap`. A
  postura vem de `modules/fold-posture` (outro módulo local do Expo: `UIHingeInteraction` no iOS
  27.1, Jetpack WindowManager no Android), que só existe no build de desenvolvimento; no Expo
  Go o dobrável aberto é reconhecido pela proporção e `table` não aparece. O navegador DEV
  mostra a classe e a postura no topo. **Build de desenvolvimento:** iOS com
  `bunx expo run:ios --device <udid>` (o iOS 27 exige o ciclo de cenas, ligado por
  `ios.enableSceneSupport` do `expo-build-properties`; sai no SDK 58); depois de criar ou
  mudar módulo local, `pod install` em `ios/`. Android com `bunx expo run:android`, usando o
  JDK do Android Studio (25) com `JAVA_TOOL_OPTIONS=--enable-native-access=ALL-UNNAMED`, senão
  o CMake falha em "A restricted method in java.lang.System has been called"; o build Android
  ainda fecha no mapa sem a chave do Maps SDK (`com.google.android.geo.API_KEY`), então abra
  `onside://dev` para conferir postura. **Dobrar no simulador:** o iPhone Duo dobra pelos três
  botões da barra de baixo da janela dele no DeviceHub (fechado, livro, aberto) e gira pelo
  "Rotate Right" da mesma barra; a tela aberta é o display `primary-1` do `simctl io screenshot`. O AVD do
  Fold dobra por `adb emu posture 2` (meio) e `3` (aberto) e gira por `adb emu rotate`; a
  tela de fora do Flip se imita com `adb shell wm size 720x800` e `wm density 320`. iPad e
  Android também rodam no Expo Go em tela cheia. No Android: `adb reverse tcp:8081 tcp:8081` e
  `tcp:3001`, e `adb shell am start -a android.intent.action.VIEW -d exp://localhost:8081`.
  O web do `vite dev` escuta só em `::1`: para o simulador alcançar, suba com
  `bun run dev -- --host 127.0.0.1`.
- **Tela de uma coluna no tablet e no dobrável:** nunca esticada. `useColumn()`
  (`components/layout.tsx`) devolve `column(margem)`, que vai no `contentContainerStyle` e em
  tudo que é preso por cima (cabeçalho, rodapé, folha), **sem `left` nem `right`**; ela já tira
  a faixa do relógio no Duo fechado. Mede onde a tela está, não a janela: aberta por cima de
  um modal, a tela vira folha de ~700 no iPad. Tela com a barra à vista usa
  `useColumnInsets()`; aviso, cartão flutuante e comemoração, `useColumn(460)`. Em tela curta,
  `<Push />` no lugar de `flex: 1` e `useRoomy()` deixam o botão junto do conteúdo no tablet,
  sem meia tela vazia no meio; o passo a passo (cadastro do bar, completar perfil, rotina,
  onboarding) mantém o botão no rodapé. Desenho com peças à esquerda e à direita (os círculos do
  "Combinou!", o convite rasgado) tem a largura fixa do design (358). Confira em pé, deitado e
  nos dois dobráveis antes do "pronto".
- **Girar e dobrar com a tela aberta:** `Svg` com medida em % é `FluidSvg`, e o fundo de tela
  inteira, `BackdropSvg`: no iOS o react-native-svg guarda o traçado do primeiro tamanho. Cada
  `fullScreenModal` mede a própria área segura (`OwnFrame`, no `screenLayout` da raiz), porque
  ele tira a raiz do app da janela. No Duo, o mapa do Explorar é outro em cada tela (o "pronto"
  é de cada um) e a parada da folha só vale na altura em que foi medida. Dentro de um `Modal`
  do RN, nada de `entering` em peça que depende do tamanho dele, que o RN supõe antes de medir:
  anime `transform`, como a folha do dia em `opening-hours.tsx`.
- **Tela aberta por cima de um modal:** no iOS o cartão vira folha, menor que a janela no iPad
  e no Duo aberto ("Esqueci a senha" em "Trocar a senha", o bar na busca). Ali `useLayout()` é
  `stack` com `sheet: true`, na medida da folha (`SheetLayout`, também pelo `OwnFrame`), e as
  telas de entrar vão sem a foto. Tela que pode abrir assim lê a largura de `useLayout()`, não
  da janela. A apresentação de fato só existe no `ScreenPresentationContext`, importado de
  dentro do expo-router: confira o caminho ao subir a versão.
- **De uma tela por cima das abas para uma aba:** `router.dismissTo`. `navigate`, `replace` e
  `<Redirect>` abrem outra cópia das abas dentro da folha.
- **Liquid glass:** o que o design faz em vidro (botão "Pular", card sobre mapa ou foto) usa
  `Glass` (`components/glass.tsx`), que é o `GlassView` do `expo-glass-effect` no iOS 26 e
  cor translúcida mais opaca onde o vidro do sistema não existe (Android, iOS anterior).
- **Busca com IA (Rodada 24, 24a–24e; WEB-400):** `app/busca-ia.tsx`, folha alta
  (`formSheet`, detent 1) aberta pela aba IA, por "Pedido mais específico?" da busca e pelo
  coach. Fala com `ai.converse` em eventos (passos, ferramentas, `bars` antes do `text`,
  proposta, `done`) e `ai.confirm`; a fonte está em `lib/ai-stream.ts`, os tipos em
  `lib/ai-events.ts` (`import type` dos de `packages/api/src/lib/ai/events.ts` e do router) e as contas puras em `lib/ai-chat.ts` (eventos → resposta,
  citações `[[n]]` em pedaços, versões do "refazer", recentes, chips). As peças são de
  `components/ai/` (uma por arquivo, nomes do AI Elements da 24f) e o quadro delas (t24c) é a
  tela DEV `app/ai-pecas.tsx` (corpo em `dev/ai-pecas.tsx`). O raciocínio fica aberto enquanto pensa e fecha no primeiro
  texto ou proposta; ferramenta pronta entra nele, a que espera "Confirmar" fica à vista.
  Citação tocada rola até o card e o faz piscar. Tirar um chip de "Entendi assim" refaz a
  busca sem IA: a `key` do chip é `<argumento de pubs.search>:<valor>` (mais
  `neighborhood:` e `origin:`), e `chipSearch` monta a busca com os que sobram. "Ver no
  mapa" enquadra no Explorar os bares da resposta e o ponto da busca (`mapFocus`, WEB-432;
  o `ChatBar` traz `latitude` e `longitude`), na faixa livre entre os chips e a folha
  (`frameRegion`, a mesma conta do raio), e os desenha como gotas junto com os da busca
  do Explorar (`answer` em `explore-state`, `answerPins`), sem repetir os que ela já tem;
  tocar numa delas abre a página do bar. Ficam até a pessoa mexer na busca (filtros,
  atalhos, "Ao vivo", "Ampliar"), pedir outro "Ver no mapa" ou tocar no "voltar ao raio";
  arrastar o mapa ou tocar num bar não os solta. Chips de local
  e dia só no campo do início (24a); "+" troca o contexto depois. Recentes (até 20, com a
  conversa inteira) ficam no aparelho, em `busca-ia-recentes-<conta>.json`
  (`Paths.document`, `lib/ai-recents.ts`), e continuam lá quando a conta sai: o
  servidor não guarda texto. Depois do "Confirmar" (24e) a frase é do app (`confirmText`) e
  o cartão do código abre `app/codigo/[eventId]`. Parar manda `ai.stop` (o servidor
  não chama o modelo de novo e a pergunta não desconta) e deixa de mostrar. Abrir um bar fecha a folha antes e leva `?ai=<run_id>`.
  Limite, IA fora do ar e busca refeita sem bares não estão no design: frase no lugar da
  resposta e "Abrir a busca". O microfone só abre o teclado (ditado do sistema). **Dublê**
  (só em desenvolvimento): `?dubla=1` troca o servidor por `lib/ai-dubla.ts`, e `estado=
  pensando|resposta|confirmar|feito` já manda a pergunta de cada tela (navegador DEV, seção
  "24"); `dubla=pior|limite|fora` para o pior caso, o limite e a IA fora do ar.
- **O Jules, mascote da busca com IA** (nome do dono, 12/11/2026, WEB-542): uma taça
  com olhos, masculino ("o Jules"). Na primeira aparição de uma tela, com o papel:
  "Jules, a IA da Onside". Nome de arquivo e de código continua `mascot`/`taca`.
  `components/ai/mascot.tsx`. O palco
  (`scripts/mascot/stage.ts`, gerado em `assets/mascot/stage.html` por
  `bun apps/mobile/scripts/mascot/generate.ts`) roda numa WebView, como a medalha:
  o `open-bot-avatar` (MIT) dá o volume, o olhar e o piscar, e por cima vão a troca
  de forma (taça, telão, gota, chopp, ingresso, megafone, sino, apito, em
  `scripts/mascot/shapes.json`), os olhos e os enfeites. A tela só diz o estado:
  `mascotState` (`lib/mascot.ts`) o tira da resposta (passo `understood`/`game`/
  `search`/`rank`, texto, proposta, confirmação, limite, fora do ar, sem rede), e o
  palco entra nele a partir do que estiver mostrando, com um mínimo de tempo por
  cena. Fica grande no início da busca e presa acima do campo durante a conversa;
  o ladrilho do cabeçalho é a taça parada em SVG (`mascot-still.ts`, gerado). Desenho
  aprovado no artifact "Taça da IA Onside". No navegador DEV, "Taça (estados)".
  **Onde mais o Jules aparece (projeto Jules no Linear):** a aba da IA é a taça
  parada (`assets/images/tabs/jules-*`, WEB-543); a busca sem resultado o chama
  com o texto digitado (`/busca-ia?pergunta=`, WEB-544); o passeio o apresenta
  (WEB-547); o fim do onboarding convida para ele (WEB-548); confirmar "Vou
  assistir" comemora com ele virando ingresso, e a vibração sai no carimbo
  (mensagem `stamp` do palco, WEB-546). O convite só aparece com a IA disponível
  (`useAiReady`, `components/ai/ready.ts`: `ai.enabled`, que é pública, e
  `ai.status` para o torcedor). **No web** o Jules é `components/jules/jules.tsx`:
  a taça parada como imagem (`public/jules/taca.svg` e `taca-tinta.svg`, gerados com
  o palco; fora do JavaScript de entrada, que a página de erro leva a toda página)
  e, depois do `load`, o mesmo palco num iframe (`public/jules/stage.html`,
  configurado pelo fragmento da URL), com o cursor da página repassado aos
  olhos; com "reduzir movimento", só a taça. Usam: as páginas de erro (WEB-554:
  `components/erro/pagina-erro.tsx`, 404, 403, 500 com código de referência,
  503, 429 e sem rede, na 404 e no `defaultErrorComponent`; vitrine em
  `/erro/<código>` só no `vite dev` e no E2E), o cartão do app (WEB-545) e o
  easter egg do Explorar (buscar "jules", WEB-555). O telão de LED da landing
  o desenha em pontos (`landing/v3/jules-led.ts`, carregado depois da página,
  WEB-556). **Achou o Jules** (WEB-558) é a conquista secreta, a única gravada
  (`secret_achievement`, `achievements.findJules`): tocar no Jules no app ou
  buscar "jules" no web; o visitante a ganha pelo "Me avise" do easter egg
  (`?acao=app.jules`). Bloqueada, chama "Conquista secreta" e não diz como se
  ganha.
- **Passeio guiado (rodada 5, 3b), no lugar do primeiro acesso só da IA (4o):**
  `components/tour.tsx`, montado em `app/(fan)/_layout.tsx` e aberto por `?passeio=1` no
  Explorar: no fim do onboarding ("Ver como funciona · 30 s", em `onboarding/pronto`), em
  Configurações › Preferências › "Rever o passeio" (fora do menu Você, dono) e no convite do topo do Explorar a partir da segunda abertura
  (`TourInvite`, até tocar ou dispensar; visto ou dispensado fica em `onside.passeio`).
  Cinco passos sobre as peças de verdade: o Explorar registra a fileira de jogos, a folha e
  os filtros com `useTourTarget` (mede na janela), em todo layout; a IA vem de
  `useAiButtonCenter` e a aba Você de `useTabCenter`. O cartão tem até 420 e fica no eixo da
  peça (`useCardSpot`, também no passeio do bar); `wide` é a frase do passo onde a lista não
  é folha de puxar. Recorte em máscara SVG que anda
  numa mola de 300 ms sem balanço (com menos movimento, pula); só "Pular" fecha. Sem conta,
  o último passo termina em "Criar conta grátis".
- **Fontes:** `apps/mobile/assets/fonts/*.ttf`, convertidas dos `.woff2` do web (React Native
  não lê woff2). Só existem os pesos em uso; para um novo, gere a instância com `fonttools`
  e **dê nome próprio a ela** (IDs 1, 4 e 6 da tabela `name`): o instanciador mantém o nome
  da fonte variável, e o iOS registra uma só das instâncias com nome repetido (os pesos
  saem todos iguais). Texto em Anton ou Geist Mono não leva `lineHeight` menor que a altura
  natural da fonte (1,505em e 1,3em), senão o iOS corta o topo das letras: use margem
  vertical negativa (ver `Title` em `components/ui.tsx`). Em caixa de altura justa, o Android
  pede também `includeFontPadding: false`.
- **Duas versões de React no repositório:** o Expo traz `react` e `react-dom` 19.2.3 próprios.
  Pacote de `packages/*` que dependa de biblioteca de React **declara `react` e `react-dom`
  na faixa do web** (`^19.2.5`), senão o bun liga a biblioteca à versão do Expo e o web quebra
  com "Incompatible React versions". `@types/react` é um só, pelo catálogo da raiz. Por isso o
  app não tem alvo web (`react-dom` próprio): quem confere é o aparelho.
- Conferir sem aparelho: `cd apps/mobile && bunx expo export --platform ios --output-dir <pasta>`
  empacota com o Metro. Mapa e outros módulos nativos vão exigir build de desenvolvimento
  (`expo run:ios` / `expo run:android`), não Expo Go.
- **TestFlight pelo CI** (`.github/workflows/ios-testflight.yml`): **só por pedido** (dono,
  28/12/2026): merge não gera build. "Lança" é `gh workflow run ios-testflight.yml --ref master`,
  de preferência de manhã, quando há mais Mac no GitHub (actions/runner-images#15291). Gera o
  .ipa de loja no runner `xcode-27` (`eas build --local`, credenciais do EAS) e o entrega pelo
  `altool` (`send-ipa.ts`: corta a tentativa presa em 8 min, com os filhos, e tenta mais uma vez).
  Antes de subir: `scripts/release/check-ipa.ts` (classe do sistema usada sem o texto
  de permissão no Info.plist, o ITMS-90683 da build 1; compliance; `PrivacyInfo.xcprivacy`;
  perfil de App Store; versão), a validação da Apple (`altool --validate-app`) e o app aberto
  no simulador sem cair (`smoke-simulator.sh`, perfil `simulator` do `eas.json`, print no
  artifact). Depois: `wait-processing.ts` espera a Apple processar e deixa o job vermelho se
  ela recusar. **A versão de loja vem da tag `ios/v<versão>`** (`next-version.ts`): `feat` (ou
  `!`) desde a última tag sobe o minor, o resto o patch; a tag nasce quando a build fica VALID,
  e `APP_VERSION` chega ao `app.config.ts`. O `version` do `app.json` só vale para build local.
  A 1.0.0 é o lançamento na loja: só rodando à mão com `major`. O build number segue com o EAS.
  Segredos (`EXPO_TOKEN`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`) no environment
  `testflight`, que só aceita `master`. Classe nova que peça permissão entra em `PURPOSE_KEYS`.
  Tudo que precisa de Mac fica num job só (`ipa`), porque o GitHub às vezes não entrega a
  máquina `xcode-27` e cancela o job em 15 min; a espera da Apple e a tag rodam no Ubuntu.
  Quando falta máquina, `ios-testflight-retry.yml` relança sozinho
  (`rerun-without-runner.ts`, até 12 tentativas); erro de build não é relançado.
- **Ver a tela no simulador** (Xcode 27, `xcode-select` já apontando para ele): o iPhone 16e
  tem 390 x 844, a medida do design. `bunx expo start --ios --port 8082` instala o Expo Go e
  abre o app; `xcrun simctl openurl booted "exp://<ip>:8082/--/intro?page=3"` leva a uma tela
  e `xcrun simctl io booted screenshot <arquivo>.png` tira o print, para comparar lado a lado
  com o design renderizado a 3x. O botão flutuante do Expo Go some com
  `EXDevMenuShowFloatingActionButton = false` no plist de preferências do Expo Go no simulador.
- **Metro com `CI=1` não observa os arquivos:** a edição não chega ao app, nem reabrindo
  ("Metro is running in CI mode, reloads are disabled"). Com o simulador aberto para editar,
  suba o `expo start` sem `CI`.
- **Texto grande do iOS (WEB-410):** `Text` e `TextInput` vêm de `@/components/ui`, nunca do
  `react-native` (`components/text.tsx`). O `Text` para de crescer em 1,35× (`MAX_FONT_SCALE`),
  e em 1,2× (`DISPLAY_FONT_SCALE`) quando a fonte é Anton; um `Text` dentro de outro herda o
  teto de fora. Rótulo de botão em pílula leva `DISPLAY_FONT_SCALE`, uma linha e
  `adjustsFontSizeToFit`. `Animated.Text` não passa pelo `Text`: dê o teto à mão. Confira no
  simulador com `xcrun simctl ui <udid> content_size accessibility-extra-extra-extra-large`.
- `Image` com só `StyleSheet.absoluteFill` sai no tamanho original da imagem neste app: passe
  `width` e `height` explícitos.

### Falha de rede (WEB-460)

Uma regra só para o painel e o app, em `packages/api/src/lib/transient-error.ts`: falha
passageira (sem rede, timeout, 5xx, página de gateway que não é JSON; 429 não, que repetir gasta a cota) tenta de novo
com espera crescente (1 s, 2 s, 4 s); recusa da regra não repete. Mutation só repete
sozinha se estiver em `IDEMPOTENT_MUTATIONS` (mandar duas vezes dá no mesmo; o porquê das
que ficaram de fora está no comentário): mutation nova entra lá só depois de conferir no
servidor. O resto volta ao botão como "Tentar de novo", com o que a pessoa digitou. O botão
conta a fase (`actionPhase`): no painel, `BotaoAcao` (rótulos na mesma célula, largura
fixa); no app, `phaseLabel` com `busy` no `PillButton`. Bloco que não carregou é
`ErroBloco` (painel) ou `ErrorState` (app), nunca some. Releitura que falha com o dado
na mão não o troca pelo erro: o `ErrorState` só entra sem dado (`isError && !data`), e a
faixa de sem conexão avisa da queda. No app (WEB-485), o
`ErrorState` tem três formas: a da tela (padrão, com título), `kind="block"` para a
parte que falhou com o resto funcionando (26c, "Essa parte não carregou" e
"Recarregar") e `kind="signal"` no Explorar (26a/26b, "Sinal caiu", com "Ver meu
código" e a frase dele só quando há código de hoje guardado no aparelho, `readTodayCode`;
os favoritos não ficam guardados). A faixa de "sem conexão" está no
`PainelShell` e no `_layout.tsx` do app: no app é a 14j do design ("Sem internet · mostrando
o que estava salvo", vidro escuro, "Tentar"), por cima de folhas e modais
(`components/offline-banner.tsx`); ao reconectar, a tela é relida. No app, "Simular sem rede" no navegador DEV liga e desliga o `onlineManager`.
**Nada se afirma antes do dado** (app, 02/01/2027): sem a resposta, a tela não mostra
zero, padrão, "nenhum", "sem …", "Escolher" nem convite de plano, que a pessoa lê como verdade;
e não deixa salvar por cima do que não leu (a lista que substitui a do servidor apagaria o que
estava lá). No lugar vão as peças de `components/states.tsx`: `Waiting` (esqueleto, depois o
erro com a nova tentativa) quando a tela toda depende dela, e `LoadFailed` (a forma `block`)
quando é uma parte; na área do dono, `BarState`/`BarPending` (`components/bar-owner.tsx`). O
teste é `!x.data`, ou `isLost(x)` para o erro (falhou, ou sem rede nem saiu): `isError` e
`isSuccess` mudam também na releitura que falha com o dado na mão. Sem rede, o próprio
`Skeleton` vira o aviso, para não dizer "já vem" para sempre.

### Content-Security-Policy

O HTML do SSR sai com CSP de nonce (`apps/web/src/lib/csp.ts`, posta pelo middleware
de `start.ts`; no `vite dev` não): `script-src 'nonce-…' 'strict-dynamic'`, sem
`'unsafe-eval'`. Script inline novo leva `nonce={useRouter().options.ssr?.nonce}`, e
origem nova de `fetch`, iframe ou worker entra na diretiva dela em `csp.ts`, senão o
navegador recusa calado. O E2E roda com a política e falha com violação no console
(`fixtures/test.ts`). Arquivos de `public/` não passam pelo Worker e ficam sem CSP.
Violação cuja diretiva cita `*.challenges.cloudflare.com` ou `cloudflarecaptcha.com`
é da política do iframe do Turnstile, da Cloudflare: mexer em `csp.ts` não muda nada
(WEB-566). O Turnstile só carrega onde há formulário aberto.

### Routing

TanStack Router file-based routing — `routeTree.gen.ts` is auto-generated, never edit manually. Route context carries `trpc` (TRPCOptionsProxy) and `queryClient`.

## Linear

Este repositório é rastreado no Linear (workspace `onside-sh`, time `WEB`), via
`orca linear`. Existe também o time `PRO`, para decisão de produto que não vira commit
aqui. **Antes de criar ou atualizar qualquer ticket, leia `docs/linear.md`** — ele define
em qual time abrir, a taxonomia obrigatória (Type, Area, project), a estrutura da
descrição, e a diferença entre `Done` e `Shipped`.

Regra que vale em toda tarefa, mesmo sem o usuário pedir: ao terminar, rode a varredura
da seção 1 de `docs/linear.md` e **pergunte** sobre cada achado — defeito fora do escopo,
correção sem ticket, bloqueio, ticket existente que ficou desatualizado, decisão de
implementação tomada. Uma pergunta só, no fim, listando os itens. Não crie nem edite
ticket sem resposta do usuário.

## Product context

Brazilian app connecting football fans to bars/pubs showing specific matches. Signup is open to everyone — two roles: `fan` and `pub`.
