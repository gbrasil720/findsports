# Houdini › Comercial (o CRM que substitui o Accorise)

A Onside prospectava bares num CRM de fora, o Accorise (app Lovable). Ele sai, e o
comercial passa a morar no Houdini, no grupo novo **Comercial** do trilho
(`HOUDINI_NAV_GROUPS`, `components/houdini/shell.tsx`), no visual calmo do redesign de
03/12 (`components/houdini/houdini.css`, tokens `--hd-*`, claro e escuro).

## Decisões do dono (06/12/2026)

- **Faturamento sai das assinaturas** (Stripe + Pix) dos bares ligados a um lead, pela
  mesma conta do Números (`mrrOf`, `routers/houdini-numbers.ts`). Sem pedido manual,
  sem nota fiscal, sem comissão, sem imposto.
- **Sem IA** nesta leva: nada de gravar reunião, transcrever, resumir nem assistente de voz.
- **Google Agenda = feed ICS** assinável por um link secreto (só de ida, sem OAuth).
- **Tudo é do time**: metas, tarefas, sessões de chamada e leads não têm dono por
  vendedor. Interação e sessão guardam quem fez (`created_by`), só para mostrar.

## Telas

| Rota | Tela | O que faz |
|---|---|---|
| `/houdini/comercial` | Painel | O "Dashboard" do Accorise (ver abaixo) |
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
- Ficha: empresa*, contato*, cargo, e-mail, telefone, etapa, observações, bairro e
  cidade (o Accorise guardava o bairro no nome do contato), e o **bar da Onside**
  ligado (busca por nome; mostra plano e situação da assinatura, link para a ficha do
  bar). Lead ligado a bar com assinatura paga não vira `closed` sozinho: a ficha
  sugere "Marcar como fechado" e o time decide.
- **Linha do tempo** (`crm_interaction`): nota, ligação, e-mail, reunião, mais as
  trocas de etapa gravadas sozinhas (`stage`). Adicionar nota com o tipo; quem e quando.
- Ações rápidas na ficha: Ligar (`tel:`), WhatsApp (`https://wa.me/55…`), E-mail
  (`mailto:` com o script de e-mail preenchido).
- Apagar com confirmação (`components/houdini/confirm.tsx`); some com interações e
  tarefas (cascade).
- **Importar planilha** (CSV; XLSX só "salve como CSV" no aviso): mapeia colunas pelo
  cabeçalho (empresa, contato, cargo, e-mail, telefone, etapa, bairro, cidade,
  observações), prévia com o que entra e o que é repetido, e não cadastra de novo quem
  já existe por **telefone** (só dígitos), **e-mail** (minúsculo) ou **empresa +
  contato** (normalizados). Reusa `components/houdini/csv.ts`.
- Exportar CSV da lista filtrada.

### Tarefas

- `crm_task`: título*, lead*, tipo, prioridade (`low`/`medium`/`high`: Baixa, Média,
  Alta), vencimento (data e hora opcional), descrição, `done_at`.
- Tipos: padrão Cold Call, Follow-up, Apresentação de lead; o time acrescenta tipos
  ("Personalizar"), guardados em `app_config` `crm.task_types` (lista de strings).
- Lista: atrasadas, hoje, próximas, feitas (recolhidas). Concluir com um toque,
  desfazer. Filtro por tipo e por lead.
- Cada tarefa tem os botões **Script** (abre o script do tipo com as variáveis
  preenchidas pelo lead, copiar) e **E-mail** (`mailto:`).
- **Gerenciador de scripts**: um texto por tipo (Cold Call, Follow-up, Apresentação),
  em `app_config` `crm.scripts` (`{ [tipo]: texto }`), salvar e "Restaurar padrão".
  Variáveis: `[NOME]` (contato), `[EMPRESA]`, `[SEU NOME]` (admin da sessão),
  `[SUA EMPRESA]` (Onside). Os textos padrão do Accorise eram genéricos: os padrões
  daqui falam de bar e de jogo (a Onside leva torcedor ao bar que passa o jogo).

### Agenda

- `crm_event`: título*, descrição, local, início*, fim*, categoria, cor, lead opcional.
- Categorias padrão: Reunião, Follow-up, Cold Call, Orçamento, Visita, Outros
  (`app_config` `crm.event_categories`). Cores: azul, verde, amarelo, vermelho, roxo,
  cinza (tokens do Houdini, legíveis nos dois temas).
- Visões Mês, Semana (06h–22h), Dia e Lista; anterior/hoje/próximo; busca; filtros de
  cor e de categoria. Tarefas com vencimento entram como item da agenda (outra forma,
  marcável como feita).
- Relógio: horários em Brasília (`packages/db/src/event-window.ts` para "que dia é").
  Colunas `timestamp` sem fuso em UTC, como o resto do banco.
- **Feed ICS**: `GET /api/houdini/agenda.ics?token=<segredo>` com compromissos e tarefas
  dos últimos 30 dias em diante. O token fica em `app_config` `crm.ics_token`, gerado no
  Houdini ("Assinar no Google Agenda": copia o link) e trocável (o link antigo para de
  valer). Comparação do token em tempo constante. Sem token válido: 404.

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
  leads, que começaram a pagar no período.

### Painel (`/houdini/comercial`)

- "T4 · SEMANA 49 · DOMINGO, 6 DE DEZ" (Brasília), saudação, seletor de mês e ano.
- Faturamento: MRR atual dos bares ligados a leads, faturamento novo no mês contra a
  meta, conversão da base (fechados ÷ leads), ticket médio (MRR médio dos pagantes
  ligados), assinaturas novas no mês.
- Pipeline aberto: leads fora de `closed`/`lost`, por etapa, com a barra e a %.
- Gráfico com duas abas (`components/houdini/charts.tsx`): faturamento novo por mês
  no ano e prospecções por semana no mês.
- **Sessão de chamada**: cronômetro, "Registrar ligação" (+1), zerar e salvar
  (`crm_call_session`: início, duração, ligações, quem). Ligações na semana contra a meta.
  O cronômetro vive no navegador até salvar.
- Maiores assinaturas (bares ligados, por MRR), progresso das metas, próxima tarefa.

## Banco (uma migration só, no PR de base)

`packages/db/src/schema/crm.ts`, exportado de `schema/index.ts`:

- `crm_lead`: id, company_name, contact_name, role, email, phone, phone_digits (só
  dígitos, para achar repetido), status (`crm_lead_status`, padrão `lead`), notes,
  neighborhood, city, bar_id (FK `bar`, `on delete set null`), source (`manual`,
  `import`, `accorise`), last_interaction_at, created_by (FK user, set null),
  created_at, updated_at. Índices: status, phone_digits, lower(email), bar_id.
- `crm_interaction`: id, lead_id (cascade), kind (`note`, `call`, `email`, `meeting`,
  `stage`), body, from_status, to_status (só em `stage`), created_by, created_at.
- `crm_task`: id, lead_id (cascade), title, type (texto), priority, due_at, description,
  done_at, created_by, created_at, updated_at.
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
7. Trazer os clientes do Accorise (exportados pelo navegador, entram pelo importador
   com `source = 'accorise'`), só com o ok do dono.
