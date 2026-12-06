# Houdini › Comercial (o CRM que substitui o Accorise)

A Onside prospectava bares num CRM de fora, o Accorise (app Lovable). Ele sai, e o
comercial passa a morar no Houdini, no grupo novo **Comercial** do trilho
(`HOUDINI_NAV_GROUPS`, `components/houdini/shell.tsx`), no visual calmo do redesign de
03/12 (`components/houdini/houdini.css`, tokens `--hd-*`, claro e escuro).

## Decisões do dono (06/12/2026)

- **Faturamento sai das assinaturas** (Stripe + Pix) dos bares ligados a um lead, pela
  mesma conta do Números (`mrrOf`, `routers/houdini-numbers.ts`). Sem pedido manual,
  sem nota fiscal, sem comissão. O imposto entra só como taxa editável na tela
  Faturamento (PR 9), para ver o líquido.
- **Sem IA** nesta leva: nada de gravar reunião, transcrever, resumir nem assistente de voz.
- **Google Agenda = feed ICS** assinável por um link secreto (só de ida, sem OAuth).
- **Tudo é do time**: metas, tarefas, sessões de chamada e leads não têm dono por
  vendedor. Interação e sessão guardam quem fez (`created_by`), só para mostrar.

## Telas

| Rota | Tela | O que faz |
|---|---|---|
| `/houdini/comercial` | Painel | O "Dashboard" do Accorise (ver abaixo) |
| `/houdini/faturamento` | Faturamento | Caixa por mês, imposto e cobranças |
| `/houdini/clientes` | Clientes | Lista + ficha lado a lado, como Bares |
| `/houdini/tarefas` | Tarefas | Lista de tarefas + scripts |
| `/houdini/agenda` | Agenda | Compromissos, tarefas e vencimentos |
| `/houdini/metas` | Metas | Os números do time |

### Clientes (leads)

- Etapas do funil (`crm_lead_status`): `lead` (Lead), `cold_call` (Cold Call),
  `negotiation` (Em negociação), `follow_up` (Follow-up), `closed` (Fechado),
  `lost` (Perdido). Abas "Todos" + uma por etapa, com a contagem.
- Busca por empresa, contato, e-mail e telefone (sem acento, sem caixa). Ordenar por
  contato, empresa, etapa e última interação. Contagem total.
- Colunas: contato, empresa, e-mail, etapa (selo), última interação ("Há 2 dias").
- Ficha: empresa*, contato (opcional), cargo, e-mail, telefone, etapa, observações, bairro e
  cidade (o Accorise guardava o bairro no nome do contato), e o **bar da Onside**
  ligado (busca por nome; mostra plano e situação da assinatura, link para a ficha do
  bar). Lead ligado a bar com assinatura paga não vira `closed` sozinho: a ficha
  sugere "Marcar como fechado" e o time decide.
- **Contato opcional** (dono, 06/12/2026): os leads do Accorise têm só a empresa
  (o campo de contato guardava o bairro). Sem contato, a lista e a ficha mostram a
  empresa no lugar dele e "Sem contato" apagado; Tarefas e Agenda mostram só a
  empresa.
- **Linha do tempo** (`crm_interaction`): nota, ligação, e-mail, reunião, mais as
  trocas de etapa gravadas sozinhas (`stage`). Adicionar nota com o tipo; quem e quando.
- Ações rápidas na ficha: Ligar (`tel:`), WhatsApp (`https://wa.me/55…`), E-mail
  (`mailto:` com o script de e-mail preenchido).
- Apagar com confirmação (`components/houdini/confirm.tsx`); some com interações e
  tarefas (cascade).
- **Importar planilha** (CSV; XLSX só "salve como CSV" no aviso): mapeia colunas pelo
  cabeçalho (empresa, contato, cargo, e-mail, telefone, etapa, bairro, cidade,
  observações; só a empresa é obrigatória, coluna e valor), prévia com o que entra e
  o que é repetido, e não cadastra de novo quem já existe por **telefone** (só
  dígitos), **e-mail** (minúsculo) ou **empresa + contato** (normalizados; sem
  contato essa chave não vale, `duplicateKeys`). Reusa `components/houdini/csv.ts`.
- Exportar CSV da lista filtrada.

### Tarefas

- `crm_task`: título*, lead*, tipo, prioridade (`low`/`medium`/`high`: Baixa, Média,
  Alta), vencimento, descrição, `done_at`.
- **Só data** (`crm_task.due_all_day`): o interruptor "Sem horário" (ligado na
  tarefa nova) esconde a hora. A tarefa guarda em `due_at` o início do dia de
  Brasília (`brasiliaDayStart`, normalizado no servidor) e só fica atrasada depois
  do fim do dia. Com hora, atrasa na hora; 00:00 é meia-noite de verdade.
- Tipos: padrão Cold Call, Follow-up, Apresentação de lead; o time acrescenta e
  remove tipos ("Personalizar", remover com confirmação, inclusive os padrão; a
  lista não fica vazia), guardados em `app_config` `crm.task_types` (lista de
  strings). Remover um tipo tira o script dele de `crm.scripts` (no servidor, na
  mesma gravação); as tarefas que já têm o tipo continuam mostrando o texto.
- Lista: atrasadas, hoje, próximas, feitas (recolhidas). Concluir com um toque,
  desfazer. Filtro por tipo e por lead.
- Cada tarefa tem os botões **Script** (abre o script do tipo com as variáveis
  preenchidas pelo lead, copiar), **WhatsApp** (`https://wa.me/55<dígitos>?text=`
  com o script preenchido) e **E-mail** (`mailto:` com o script no corpo).
- **Gerenciador de scripts**: um texto por tipo (Cold Call, Follow-up, Apresentação),
  em `app_config` `crm.scripts` (`{ [tipo]: texto }`), salvar e "Restaurar padrão".
  Variáveis: `[NOME]` (contato), `[EMPRESA]`, `[SEU NOME]` (admin da sessão),
  `[SUA EMPRESA]` (Onside). Lead sem contato: `[NOME]` some com a vírgula e o
  espaço da frente ("Oi, [NOME], tudo bem?" vira "Oi, tudo bem?"); as outras
  variáveis sem valor ficam escritas, para se ver. Os textos padrão do Accorise eram genéricos: os padrões
  daqui falam de bar e de jogo (a Onside leva torcedor ao bar que passa o jogo).

### Agenda

- `crm_event`: título*, descrição, local, início*, fim*, categoria, cor, lead opcional.
- Categorias padrão: Reunião, Follow-up, Cold Call, Orçamento, Visita, Outros
  (`app_config` `crm.event_categories`). O time acrescenta e remove (com
  confirmação), menos **Reunião**, que o Painel conta como reunião agendada: a tela
  a mostra sem remover, com a linha do porquê, e o servidor recusa a lista sem ela.
  Compromisso com categoria removida continua com ela. Cores: azul, verde, amarelo, vermelho, roxo,
  cinza (tokens do Houdini, legíveis nos dois temas).
- Visões Mês, Semana (06h–22h), Dia e Lista; anterior/hoje/próximo; busca; filtros de
  cor e de categoria. Tarefas com vencimento entram como item da agenda (outra forma,
  marcável como feita); a só data vai numa faixa "Dia todo" no topo da Semana e do
  Dia, e sem hora na Lista e no Mês.
- Relógio: horários em Brasília (`packages/db/src/event-window.ts` para "que dia é").
  Colunas `timestamp` sem fuso em UTC, como o resto do banco.
- **Feed ICS**: `GET /api/houdini/agenda.ics?token=<segredo>` com compromissos e tarefas
  dos últimos 30 dias em diante. O token fica em `app_config` `crm.ics_token`, gerado no
  Houdini ("Assinar no Google Agenda": copia o link) e trocável (o link antigo para de
  valer). Comparação do token em tempo constante. Sem token válido: 404. Tarefa só
  data vai como dia inteiro (`DTSTART;VALUE=DATE` e `DTEND;VALUE=DATE` do dia
  seguinte); com hora, meia hora a partir do vencimento.

### Metas (do time)

`app_config` `crm.goals`: prospecções por semana (50), ligações por semana (80),
prospecções por mês (200), novos leads por mês (60), reuniões agendadas por mês (20),
negócios fechados por mês (8), faturamento novo por mês (R$). Salvar e cancelar.
Definições, iguais no Painel:

- **Prospecção** = interação registrada (nota, ligação, e-mail, reunião; troca de etapa não).
- **Ligação** = interação `call` + ligações das sessões de chamada.
- **Novo lead** = lead criado no período.
- **Reunião agendada** = compromisso da categoria Reunião criado no período.
- **Negócio fechado** = troca de etapa para `closed` no período.
- **Faturamento novo** = soma de `mrrOf` das assinaturas pagas dos bares ligados a
  leads, que começaram a pagar no período (`subscription.paid_since`, abaixo).

### Painel (`/houdini/comercial`)

- "T4 · SEMANA 49 · DOMINGO, 6 DE DEZ" (Brasília), saudação, seletor de mês e ano.
- Faturamento: MRR atual dos bares ligados a leads, faturamento novo no mês contra a
  meta, conversão da base (fechados ÷ leads), ticket médio (MRR médio dos pagantes
  ligados), assinaturas novas no mês. "Novo no mês" é pelo dia de Brasília de
  `subscription.paid_since`.

### Faturamento (`/houdini/faturamento`)

Pedido do dono: o caixa que deve entrar na empresa em cada mês, com o imposto
descontado. Router `houdiniCrmBilling` (`routers/houdini-crm-billing.ts`), contas
puras em `lib/crm/billing.ts`. O Painel tem "Ver faturamento" no cartão Faturamento.

- **Base: todos os bares que pagam**, cartão e Pix, não só os ligados a leads (é o
  caixa da empresa). A linha mostra "Ver no Comercial" quando o bar está ligado a
  um lead (o mais antigo).
- **Realizado (Stripe e AbacatePay)**: os 12 meses passados e o que já entrou no
  mês atual, lidos na hora dos provedores (`houdiniCrmBilling.received`,
  `lib/crm/received.ts`), sem tabela nova. Ver "De onde vem o realizado" abaixo.
- **Projeção com as assinaturas de hoje**: de hoje até o fim do 11º mês seguinte.
  Bar novo, troca de plano ou cancelamento mudam os números (a tela diz isso).
- **Mês atual sem dupla contagem**: a projeção do mês atual só conta cobranças de
  hoje em diante (`cashByMonth` parte de hoje), e o que caiu antes é o realizado.
  Pago, o webhook já levou o `current_period_end` ao ciclo seguinte, então a
  cobrança paga hoje sai da projeção. Fica a janela entre o pagamento e o webhook,
  em que a mesma cobrança pode aparecer nos dois por alguns segundos.
- **Regime de caixa, dia de Brasília**: a cobrança entra no mês em que cai.
  - A próxima cobrança é o `current_period_end` (fim do ciclo pago, ou do teste).
    Mensal repete todo mês, anual a cada 12 meses no aniversário, sempre no dia do
    ciclo (dia 31 vira o último dia do mês curto).
  - Valor: o que o bar paga de fato, `mrrOf` (com o desconto gravado: fundador R$ 28
    no mensal, R$ 280 no anual) vezes 1 ou 12. Fundador = desconto igual a esses.
  - `cancel_at` agendado: nada no dia do cancelamento nem depois.
  - Teste do cadastro sem cartão não entra. `trialing` com assinatura no provedor
    (cartão guardado) entra a partir do fim do teste, sem cobrança anterior.
  - `past_due` fica fora da projeção e aparece contado à parte ("N cobranças
    atrasadas, R$ X", o valor de uma cobrança de cada).
- MRR atual e bares pagando são os do `isPaying` (o teste com cartão não conta).
- **Imposto**: `app_config` `crm.tax_rate` (%, 0 a 100, até 2 casas, padrão 0),
  validado em `lib/crm/config.ts` e gravado por `houdiniCrm.config.set` (Grimório
  `crm.config_set`, "mudou o imposto do Comercial", "6% → 8,5%"). Imposto do mês =
  bruto do mês × taxa, arredondado em centavos; líquido = bruto − imposto. Com 0%, a
  tela avisa "Imposto em 0%. Defina para ver o líquido.".
- Tela: resumo do mês atual ("já entrou" e "a entrar"), campo do imposto, gráfico
  de barras do líquido nos 24 meses (o `BarChart` do Painel, que escolhe o mês no
  toque: realizado sólido, projeção tracejada, o mês atual com as duas partes,
  `done` no ponto) com a tabela bruto, imposto e líquido em duas partes, e o
  detalhe do mês escolhido. Mês passado: um pagamento por linha (bar ou "Bar não
  encontrado", cartão ou Pix, dia do pagamento, valor, "Ver no Stripe" para a
  fatura no painel). Mês atual: "Já entrou" e "A entrar". Meses seguintes: uma
  cobrança por linha (bar, plano, mensal ou anual, cartão ou Pix, fundador, dia,
  valor, pago desde). No celular cada linha vira um bloco, e o gráfico mostra o
  nome de um mês a cada três.

### De onde vem o realizado

- **Stripe**: `invoices.list` com `status: 'paid'` e `created` desde 45 dias antes
  da janela (fatura cobrada de novo depois de emitida), paginado com
  `autoPagingToArray` (teto de mil). Vale o dia de Brasília de
  `status_transitions.paid_at`, e o valor é `amount_paid` menos
  `post_payment_credit_notes_amount` (nota de crédito depois do pagamento, que é
  como o Stripe registra o reembolso de fatura; reembolso direto na cobrança, sem
  nota, não desconta). O bar sai da assinatura (`parent.subscription_details.
  subscription` contra `subscription.external_subscription_id`) ou, se ela já não é
  a do bar, do cliente (`user.stripe_customer_id`), como o `findBarOf` do
  `stripe-sync.ts`. Fatura sem bar conhecido conta no total como "Bar não
  encontrado". O link é `dashboard.stripe.com/(test/)invoices/<id>`.
- **AbacatePay**: a API não lista as cobranças de uma assinatura, então a fonte é o
  extrato, `GET /v2/bank-statement/list` (`listBankStatement`, com `startDate` e
  `endDate` em dias de Brasília, sem os pendentes). Cada lançamento com
  `checkoutId` vale a entrada (`transaction` com `credit`) menos estorno (`refund`
  ou `reversal` com `debit`), sem a taxa: o caixa bruto, como no Stripe. O estorno
  desconta no dia em que saiu. Saque e taxa sem checkout ficam fora. O bar sai do
  `externalId` do checkout da assinatura (`getSubscriptionCheckout` +
  `parsePixExternalId`, como o `trustedPixRef`), guardado por isolate (o checkout
  não muda de bar).
- **Janela**: do dia 1º de 12 meses atrás até hoje (`receivedWindow`), agrupada por
  mês de Brasília (`receivedByMonth`), com o mesmo imposto da projeção.
- **Cache**: cada leitura fica 5 minutos em memória no isolate, por provedor e
  janela. "Atualizar" manda `fresh: true` e lê de novo.
- **Falhas**: provedor sem chave (`STRIPE_SECRET_KEY`, `ABACATE_PAY_API_KEY`) fica
  de fora e a tela diz qual (`missing`). Provedor configurado que falha derruba a
  leitura inteira (para não mostrar meio caixa como se fosse tudo), vai ao log como
  `crm_received_failed` e a tela troca o realizado pelo bloco de erro com "Tentar de
  novo", com a projeção no lugar. Sem pagamento nenhum: "Nenhum pagamento recebido
  ainda." e só a projeção.

### Quando o bar começou a pagar (`subscription.paid_since`)

`timestamp` sem fuso (UTC), nulo até o primeiro pagamento, gravado uma vez e nunca
trocado (`coalesce` no `onConflictDoUpdate`): cancelar e voltar, evento repetido ou
fora de ordem não mudam a data.

- **Cartão** (`applyStripeSubscription`, `stripe-sync.ts`, `paidSinceOf`): a
  assinatura `active` no Stripe (a primeira fatura paga; antes é `incomplete`, e o
  teste é `trialing`). A data sai da própria assinatura, não da hora do aviso: o
  `trial_end` (dia da primeira cobrança) ou, sem teste, o `start_date`.
- **Pix** (`applyPixSubscription`, `pix-sync.ts`): a assinatura `ACTIVE` na
  AbacatePay (antes do primeiro débito ela é `PENDING`, que não grava nada); vale a
  hora do primeiro aviso pago.
- **Backfill** (migration 0109): as linhas que pagavam no deploy (`isPaying` do
  Números) ganharam a estimativa que o Painel usava antes: o fim do teste de 90 dias
  ou o começo do ciclo atual (fim do período menos um mês ou um ano), o menor.
- Pipeline aberto: leads fora de `closed`/`lost`, por etapa, com a barra e a %.
- Gráfico com duas abas (`components/houdini/charts.tsx`): faturamento novo por mês
  no ano e prospecções por semana no mês.
- **Sessão de chamada**: cronômetro, "Registrar ligação" (+1), zerar e salvar
  (`crm_call_session`: início, duração, ligações, quem). Ligações na semana contra a meta.
  O cronômetro vive no navegador até salvar.
- Maiores assinaturas (bares ligados, por MRR), progresso das metas, próxima tarefa.

## Banco (0108 no PR de base, 0109 no PR 7)

`packages/db/src/schema/crm.ts`, exportado de `schema/index.ts`:

- `crm_lead`: id, company_name, contact_name (nulo desde a 0109), role, email, phone, phone_digits (só
  dígitos, para achar repetido), status (`crm_lead_status`, padrão `lead`), notes,
  neighborhood, city, bar_id (FK `bar`, `on delete set null`), source (`manual`,
  `import`, `accorise`), last_interaction_at, created_by (FK user, set null),
  created_at, updated_at. Índices: status, phone_digits, lower(email), bar_id.
- `crm_interaction`: id, lead_id (cascade), kind (`note`, `call`, `email`, `meeting`,
  `stage`), body, from_status, to_status (só em `stage`), created_by, created_at.
- `crm_task`: id, lead_id (cascade), title, type (texto), priority, due_at,
  due_all_day (0109, padrão falso), description, done_at, created_by, created_at,
  updated_at.
- `crm_event`: id, lead_id (set null), title, description, location, starts_at,
  ends_at, category, color, created_by, created_at, updated_at. Check `ends_at > starts_at`.
- `crm_call_session`: id, started_at, duration_seconds, calls, created_by, created_at.

## Servidor

Um router por parte, todos em `adminProcedure` e montados em `routers/index.ts`:
`houdiniCrm` (leads, interações, ligação ao bar, configuração `crm.*`;
`routers/houdini-crm.ts`), `houdiniCrmTasks`, `houdiniCrmAgenda` e `houdiniCrmPanel`
(metas, sessões e painel), cada um no seu `routers/houdini-crm-<parte>.ts`, com as regras puras em
`packages/api/src/lib/crm/`. Toda escrita grava no Grimório (`admin_action`) com
`kind` `crm.*` (`crm.lead_create`, `crm.lead_update`, `crm.lead_delete`,
`crm.lead_import`, `crm.task_*`, `crm.event_*`, `crm.config_set`) e `targetType` `crm`.
Testes de integração com o banco descartável (`*.integration.test.ts`), unitários para
as regras puras (dedupe, variáveis do script, metas, ICS).

## Stack de PRs

1. Base: este documento, schema, migration, router com leads e interações, nav.
2. Clientes: lista, ficha, linha do tempo, ligação ao bar, exportar.
3. Importar planilha.
4. Tarefas e scripts.
5. Agenda e feed ICS.
6. Metas, sessão de chamada e Painel.
7. Decisões do dono sobre o que os PRs 1–6 deixaram em aberto (migration 0109, só
   expand): `subscription.paid_since`, tarefa só data, WhatsApp com o script, tipos e
   categorias removíveis, contato opcional.
8. Trazer os clientes do Accorise (exportados pelo navegador, entram pelo importador
   com `source = 'accorise'`), só com o ok do dono.
9. Faturamento: caixa por mês de todos os bares pagantes, imposto editável
   (`crm.tax_rate`) e as cobranças de cada mês.
10. Faturamento realizado: os 12 meses passados lidos do Stripe (faturas pagas) e da
    AbacatePay (extrato), o mês atual dividido em "já entrou" e "a entrar", e os
    pagamentos de cada mês.
