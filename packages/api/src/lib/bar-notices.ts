import { pixEnabled } from '@findsports_oficial/auth/abacatepay'
import {
  actionButton,
  band,
  createOnsideEmailTemplate,
  emptyWeek,
  paragraph,
  type ScoreRow,
  scoreRows,
  textLink,
  ticket,
  weekGameCard
} from '@findsports_oficial/auth/email-layout'
import { sendEmail } from '@findsports_oficial/auth/verification-email'
import { and, db, eq, sql } from '@findsports_oficial/db'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'
import { barNotice } from '@findsports_oficial/db/schema/platform'
import { env } from '@findsports_oficial/env/server'

import { getBarNumbers } from './commercial-analytics/queries'
import { gameTitle } from './game-participants'
import {
  GAME_SUGGESTION_MAX,
  type GameSuggestion,
  gameSuggestionSource
} from './game-suggestions/index'

/**
 * Avisos por e-mail ao dono do bar (WEB-441, design 2b): o resumo da semana,
 * o jogo lotando e a grade vazia. Cada um se liga e desliga em Configurações
 * → Avisos (colunas `notice_*` de `bar`). Textos e limiares são os do design,
 * não validados com o dono.
 *
 * - Resumo e grade vazia saem às segundas, no cron diário (`runScheduledJobs`,
 *   01:00 de Brasília), sobre a semana de segunda a domingo. Com os dois
 *   ligados e a semana vazia vai só o resumo, que já diz "nenhum jogo" e leva
 *   a "Cadastrar jogos": dois e-mails na mesma madrugada seriam um a mais.
 * - Jogo lotando sai na marcação que passa de `GAME_FILLING_THRESHOLD`, uma
 *   vez por jogo.
 *
 * `bar_notice` garante que cada aviso sai uma vez, mesmo com o cron rodando
 * de novo pelo Houdini.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** "Mais de 20 pessoas marcaram que vão" (2b). */
export const GAME_FILLING_THRESHOLD = 20

type Email = { subject: string; html: string; text: string }
type Game = {
  id: string
  title: string
  startsAt: Date
  /** Vai na linha do jogo, na agenda e no ingresso. */
  championship: string
}

const appUrl = (path: string) =>
  new URL(path, env.PUBLIC_APP_URL ?? env.BETTER_AUTH_URL).toString()

const hello = (name: string) => (name.trim() ? `Olá, ${name.trim()}.` : 'Olá.')

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

const upper = (value: string) => value.toLocaleUpperCase('pt-BR')

/** "1.204": número do placar, no formato daqui. */
const count = (n: number) => n.toLocaleString('pt-BR')

const DAY = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE,
  day: '2-digit',
  month: '2-digit'
})

/** "qua., 28/10, 21:30", no relógio de Brasília. */
const WHEN = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE,
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
})

const PARTS = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE,
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

/** As peças de uma data em Brasília: "QUA", "28", "28/10", "21:30". */
function dateParts(date: Date) {
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    PARTS.formatToParts(date).find((p) => p.type === type)?.value ?? ''
  return {
    weekday: upper(part('weekday').replace('.', '')),
    day: part('day'),
    dayMonth: `${part('day')}/${part('month')}`,
    time: `${part('hour')}:${part('minute')}`
  }
}

const OPT_OUT =
  'desligue em Configurações, na parte de Avisos, no painel do bar.'

/** O link do rodapé, para a seção Avisos de Configurações. */
const optOut = () => ({
  label: 'Desligar em Configurações › Avisos',
  url: appUrl('/admin/configuracoes#cfg-av')
})

const TAG = 'PAINEL DO BAR'

/**
 * A semana de Brasília de `now`, de segunda a domingo: a segunda ("2026-10-26",
 * a referência do aviso), o começo dela e da próxima, e o começo da anterior.
 */
export function brasiliaWeek(now: Date) {
  const today = brasiliaDay(now)
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay()
  const monday = brasiliaDay(`${today}T12:00:00Z`, -((weekday + 6) % 7))
  const shift = (days: number) =>
    brasiliaDayStart(brasiliaDay(`${monday}T12:00:00Z`, days))
  return {
    monday,
    isMonday: today === monday,
    start: shift(0),
    end: shift(7),
    previousStart: shift(-7)
  }
}

/** Qual aviso da segunda o bar recebe, se algum. */
export function weeklyNoticeFor(input: {
  weeklySummary: boolean
  emptySchedule: boolean
  games: number
}): 'weekly_summary' | 'empty_schedule' | null {
  if (input.weeklySummary) return 'weekly_summary'
  if (input.emptySchedule && input.games === 0) return 'empty_schedule'
  return null
}

/** "de 19/10 a 25/10": `start` até o dia anterior a `end`. */
function range(start: Date, end: Date) {
  return `de ${DAY.format(start)} a ${DAY.format(new Date(end.getTime() - 1))}`
}

/** Os sete dias da semana que começa em `start`, para a semana em branco. */
function weekDays(start: Date) {
  return Array.from({ length: 7 }, (_, i) =>
    dateParts(new Date(start.getTime() + (i * 24 + 12) * 3_600_000))
  )
}

/** A semana em branco: a faixa e as caixas dos dias, sem jogo nenhum. */
function blankWeek(start: Date) {
  const days = weekDays(start)
  return {
    band: band(
      days.map((d) => `${d.weekday} ${d.day} —`),
      { separator: 'middot' }
    ),
    block: emptyWeek(days.map((d) => [d.weekday, d.day]))
  }
}

/**
 * A linha do placar que o plano não tem (presenças e códigos). Copy aprovada
 * pelo Guilherme; "no plano Elite" vale para presenças e códigos novos. Fácil
 * de trocar aqui.
 */
export const LOCKED_SCORE_ROW: ScoreRow = {
  value: '— —',
  label: 'Quantas pessoas vão e códigos validados no balcão: no plano Elite.',
  locked: true
}

/** Por que este jogo, em uma frase curta, só com o que o catálogo sabe. */
function weekGameReason(s: GameSuggestion, neighborhood: string) {
  const bars = s.barsInNeighborhood
  const parts = [
    s.houseTeam && s.classic
      ? 'Seu time e clássico.'
      : s.houseTeam
        ? 'É jogo do seu time.'
        : s.classic
          ? 'É um clássico.'
          : null,
    bars == null
      ? null
      : bars === 0
        ? `Nenhum bar de ${neighborhood} passa ainda.`
        : `${bars} ${bars === 1 ? 'bar' : 'bares'} de ${neighborhood} ${bars === 1 ? 'passa' : 'passam'}.`
  ].filter(Boolean)
  if (parts.length) return parts.join(' ')
  return s.reason ? `${s.reason}.` : undefined
}

/**
 * O jogo da semana (WEB-433): um só, o `featured` do catálogo, com o link que
 * abre Jogos com ele pronto para publicar. Sem o catálogo, nada.
 */
export function weekSuggestionBlocks(input: {
  games: GameSuggestion[]
  neighborhood: string
  week: { start: Date; end: Date }
}) {
  const featured = input.games.find((s) => s.featured && s.catalogId)
  if (!featured) return []
  const when = dateParts(new Date(featured.startsAt))
  return [
    weekGameCard({
      heading: 'Jogo da semana',
      aside: range(input.week.start, input.week.end).replace(/^de /, ''),
      label: `Jogo que a Onside separou · ${when.weekday} ${when.dayMonth} · ${when.time}`,
      title: featured.title,
      reason: weekGameReason(featured, input.neighborhood),
      action: 'Publicar com telão e som',
      url: appUrl(
        `/admin/jogos?publicar=${encodeURIComponent(featured.catalogId ?? '')}`
      )
    })
  ]
}

export function createWeeklySummaryEmail(input: {
  owner: string
  barName: string
  /** A semana que passou e a que começa. */
  previous: { start: Date; end: Date }
  current: { start: Date; end: Date }
  numbers: { going: number; validatedCodes: number; profileViews: number }
  /** Presenças e códigos só saem para o Elite, como no painel. */
  elite: boolean
  games: Game[]
  /** O jogo da semana pra você (WEB-433); vazio sem o catálogo. */
  suggestions?: GameSuggestion[]
  neighborhood?: string
}): Email {
  const { numbers } = input
  const week = weekSuggestionBlocks({
    games: input.suggestions ?? [],
    neighborhood: input.neighborhood ?? 'seu bairro',
    week: input.current
  })
  const profile: ScoreRow = {
    value: count(numbers.profileViews),
    label:
      numbers.profileViews === 1
        ? 'vez que o perfil do bar foi aberto'
        : 'vezes que o perfil do bar foi aberto'
  }
  const score = scoreRows(
    `${input.barName} · ${range(input.previous.start, input.previous.end)}`,
    input.elite
      ? [
          {
            value: count(numbers.going),
            label:
              numbers.going === 1
                ? 'pessoa marcou que ia aos seus jogos'
                : 'pessoas marcaram que iam aos seus jogos'
          },
          {
            value: count(numbers.validatedCodes),
            label:
              numbers.validatedCodes === 1
                ? 'código validado no balcão'
                : 'códigos validados no balcão'
          },
          profile
        ]
      : [profile, LOCKED_SCORE_ROW]
  )
  const hasGames = input.games.length > 0
  const template = createOnsideEmailTemplate({
    tag: TAG,
    heading: 'Semana do',
    headingAccent: input.barName,
    intro: `${hello(input.owner)} Foi isto que a Onside trouxe pro seu bar ${range(input.previous.start, input.previous.end)}.`,
    blocks: [
      score,
      hasGames
        ? actionButton('Abrir o painel', appUrl('/admin'))
        : actionButton('Cadastrar jogos', appUrl('/admin/jogos')),
      ...week,
      ...(hasGames
        ? [
            textLink(
              `${plural(input.games.length, 'jogo publicado', 'jogos publicados')} nesta semana.`,
              { label: 'Ver no painel', url: appUrl('/admin') }
            )
          ]
        : [
            blankWeek(input.current.start).block,
            paragraph(
              `Nenhum jogo na agenda desta semana, ${range(input.current.start, input.current.end)}. Com jogo na agenda, o bar aparece para quem procura onde assistir àquele jogo.`
            )
          ])
    ],
    steps: [],
    linkFallback: false,
    noteLabel: 'Avisos',
    note: `Para não receber mais este resumo, ${OPT_OUT}`,
    reason:
      'Você recebeu este e-mail porque o resumo semanal está ligado na conta do bar na Onside.',
    optOut: optOut()
  })
  return { subject: `Resumo da semana: ${input.barName}`, ...template }
}

export function createEmptyScheduleEmail(input: {
  owner: string
  current: { start: Date; end: Date }
}): Email {
  const blank = blankWeek(input.current.start)
  const template = createOnsideEmailTemplate({
    tag: TAG,
    band: blank.band,
    heading: 'Semana',
    headingAccent: 'sem jogos',
    intro: `${hello(input.owner)} Seu bar não tem nenhum jogo na agenda desta semana, ${range(input.current.start, input.current.end)}.`,
    blocks: [
      blank.block,
      paragraph(
        'Com jogo na agenda, o bar aparece para quem procura onde assistir àquele jogo.'
      )
    ],
    steps: [],
    action: 'Cadastrar jogos',
    actionUrl: appUrl('/admin/jogos'),
    linkFallback: false,
    noteLabel: 'Avisos',
    note: `Para não receber mais este lembrete, ${OPT_OUT}`,
    reason:
      'Você recebeu este e-mail porque o aviso de grade vazia está ligado na conta do bar na Onside.',
    optOut: optOut()
  })
  return { subject: 'Nenhum jogo na agenda desta semana', ...template }
}

export function createGameFillingEmail(input: {
  owner: string
  barName: string
  game: Game
}): Email {
  const when = dateParts(input.game.startsAt)
  const template = createOnsideEmailTemplate({
    tag: TAG,
    band: band([WHEN.format(input.game.startsAt)], {
      separator: 'middot',
      lead: input.barName
    }),
    heading: 'Jogo',
    headingAccent: 'lotando',
    intro: `${hello(input.owner)} Mais de ${GAME_FILLING_THRESHOLD} pessoas marcaram na Onside que vão assistir a ${input.game.title} no seu bar, ${WHEN.format(input.game.startsAt)}.`,
    blocks: [
      ticket({
        tag: [upper(input.game.championship), 'NO SEU BAR']
          .filter(Boolean)
          .join(' · '),
        title: input.game.title,
        when: `${when.weekday} ${when.dayMonth} · ${when.time}`,
        // Nunca o número exato: o aviso sai na marcação que passa do limite.
        number: `${GAME_FILLING_THRESHOLD}+`,
        label: 'pessoas marcaram que vão assistir aqui'
      })
    ],
    steps: [],
    action: 'Ver o jogo no painel',
    actionUrl: appUrl(`/admin/jogos?jogo=${input.game.id}`),
    linkFallback: false,
    noteLabel: 'Avisos',
    note: `Avisamos uma vez por jogo. Para não receber mais este aviso, ${OPT_OUT}`,
    reason:
      'Você recebeu este e-mail porque o aviso de jogo lotando está ligado na conta do bar na Onside.',
    optOut: optOut()
  })
  return { subject: `Jogo lotando: ${input.game.title}`, ...template }
}

const PLAN_NAMES: Record<string, string> = {
  starter: 'Starter',
  pro: 'Pro',
  elite: 'Elite'
}

/**
 * Lembrete do Pix escolhido no teste do cadastro: três dias antes do fim e
 * no último dia. Não tem interruptor em Avisos: sem a autorização o bar sai
 * do ar.
 */
export function createPixTrialEndEmail(input: {
  owner: string
  barName: string
  plan: string
  trialEnd: Date
  lastDay: boolean
  /** Pix anual escolhido no teste (`subscription.billing_interval`). */
  annual?: boolean
}): Email {
  const end = dateParts(input.trialEnd)
  const plan = `${PLAN_NAMES[input.plan] ?? input.plan}${input.annual ? ' anual' : ''}`
  const template = createOnsideEmailTemplate({
    tag: TAG,
    band: band([`TESTE GRÁTIS ATÉ ${end.dayMonth}`], {
      separator: 'middot',
      lead: input.barName
    }),
    heading: input.lastDay ? 'Últimas horas' : 'Faltam 3 dias',
    headingAccent: 'do teste',
    intro: `${hello(input.owner)} ${
      input.lastDay
        ? `O teste grátis do ${input.barName} acaba em menos de 24 horas: ${end.dayMonth}, às ${end.time}.`
        : `O teste grátis do ${input.barName} acaba em ${end.dayMonth}, às ${end.time}.`
    } Você escolheu pagar o ${plan} com Pix: autorize no app do banco para o bar seguir no ar.`,
    blocks: [
      paragraph(
        `A autorização é uma vez só. O primeiro débito sai quando você autorizar, e depois todo ${input.annual ? 'ano' : 'mês'} na mesma data. Sem a autorização, o bar sai das buscas e do mapa quando o teste acabar.`
      )
    ],
    steps: [],
    action: 'Autorizar o Pix',
    actionUrl: appUrl('/admin/billing'),
    linkFallback: false,
    noteLabel: 'Plano',
    note: 'Prefere o cartão? Em Plano e cobrança, "Ver todos os planos" contrata no cartão.',
    reason:
      'Você recebeu este e-mail porque escolheu pagar com Pix no fim do teste grátis da Onside.'
  })
  return {
    subject: input.lastDay
      ? 'Seu teste acaba em menos de 24 horas: autorize o Pix'
      : `Seu teste acaba em ${end.dayMonth}: autorize o Pix`,
    ...template
  }
}

/** Antecedência do aviso de fim do teste, a que os Termos de Uso prometem. */
export const TRIAL_END_NOTICE_DAYS = 7

/**
 * Até quanto antes do fim o teste entra na rotina: os 7 dias mais o intervalo
 * entre duas execuções do cron (um dia). Assim a primeira execução que pega o
 * teste ainda está a mais de 7 dias do fim, qualquer que seja a hora do fim;
 * com a janela de 7 dias exatos, um teste que acaba às 18:00 só era pego com
 * 6 dias e 14 horas.
 */
export const TRIAL_END_NOTICE_WINDOW_MS = (TRIAL_END_NOTICE_DAYS + 1) * DAY_MS

/**
 * Aviso do fim do teste do cadastro para quem ainda não contratou (PRO-7): o
 * bar sai do ar quando o teste acaba. Não tem interruptor em Avisos: é
 * comunicação operacional, como o lembrete do Pix.
 */
export function createTrialEndEmail(input: {
  owner: string
  barName: string
  plan: string
  trialEnd: Date
}): Email {
  const end = dateParts(input.trialEnd)
  const plan = PLAN_NAMES[input.plan] ?? input.plan
  const template = createOnsideEmailTemplate({
    tag: TAG,
    band: band([`TESTE GRÁTIS ATÉ ${end.dayMonth}`], {
      separator: 'middot',
      lead: input.barName
    }),
    heading: 'Seu teste acaba',
    headingAccent: `em ${end.dayMonth}`,
    intro: `${hello(input.owner)} O teste grátis do ${input.barName} no plano ${plan} acaba em ${end.dayMonth}, às ${end.time}. Sem um plano contratado até lá, o bar sai das buscas e do mapa.`,
    blocks: [
      paragraph(
        'Contrate pelo botão abaixo, no cartão ou no Pix. No cartão, a primeira cobrança só sai quando o teste acabar, e o bar segue no ar sem interrupção.'
      )
    ],
    steps: [],
    action: 'Escolher meu plano',
    actionUrl: appUrl('/plan'),
    linkFallback: false,
    reason:
      'Você recebeu este e-mail porque o teste grátis do seu bar na Onside está perto do fim.'
  })
  return {
    subject: `Seu teste acaba em ${end.dayMonth}: escolha um plano para seguir no ar`,
    ...template
  }
}

type Notice = typeof barNotice.$inferInsert

/**
 * Grava o aviso e só manda se a linha entrou. Envio que falha apaga a linha,
 * para a próxima rodada tentar de novo, e a falha sobe.
 */
async function sendOnce(notice: Notice, to: string, email: Email) {
  const [claimed] = await db
    .insert(barNotice)
    .values(notice)
    .onConflictDoNothing()
    .returning({ barId: barNotice.barId })
  if (!claimed) return false
  try {
    await sendEmail({
      apiKey: env.EMAIL_API_KEY,
      fromEmail: env.EMAIL_FROM,
      category: 'notices',
      to,
      ...email
    })
    return true
  } catch (error) {
    await db
      .delete(barNotice)
      .where(
        and(
          eq(barNotice.barId, notice.barId),
          eq(barNotice.kind, notice.kind),
          eq(barNotice.ref, notice.ref)
        )
      )
    throw error
  }
}

const titleSql = gameTitle({
  id: sql`e.id`,
  participantFreeText: sql`e.participant_free_text`,
  championship: sql`e.championship`
})

/** As sugestões do bar; falhar aqui não segura o resumo, que sai sem elas. */
async function weekSuggestionsFor(
  row: { id: string; city: string; neighborhood: string },
  now: Date
) {
  try {
    return await gameSuggestionSource.suggest({
      barId: row.id,
      city: row.city,
      neighborhood: row.neighborhood,
      now,
      limit: GAME_SUGGESTION_MAX
    })
  } catch (error) {
    console.error(
      JSON.stringify({
        evt: 'bar_notice_suggestions_failed',
        barId: row.id,
        message: error instanceof Error ? error.message : String(error)
      })
    )
    return []
  }
}

/**
 * Os avisos da segunda (resumo e grade vazia) dos bares no ar. Fora da
 * segunda não faz nada: rodar de novo no mesmo dia não repete e-mail
 * (`bar_notice`), e numa quinta mandaria "o resumo da semana" no meio dela.
 * Um envio que falha não para os outros; no fim, a falha sobe para o
 * `job_run` e o cron marcarem.
 */
export async function sendWeeklyBarNotices(now = new Date()) {
  const week = brasiliaWeek(now)
  if (!week.isMonday) return { weeklySummaries: 0, emptySchedules: 0 }

  const bars = await db.execute<{
    id: string
    name: string
    plan: string
    weekly_summary: boolean
    empty_schedule: boolean
    email: string
    owner: string
    city: string
    neighborhood: string
  }>(sql`
    SELECT b.id, b.name, b.plan, u.email, u.name AS owner, b.city, b.neighborhood,
      b.notice_weekly_summary AS weekly_summary,
      b.notice_empty_schedule AS empty_schedule
    FROM bar b
    JOIN "user" u ON u.id = b.user_id
    WHERE b.is_active
      AND (b.notice_weekly_summary OR b.notice_empty_schedule)
  `)
  // `starts_at` é `timestamp` guardando UTC: vira instante antes de comparar.
  const games = await db.execute<{
    bar_id: string
    id: string
    title: string
    championship: string
    starts_at: string | Date
  }>(sql`
    SELECT e.bar_id, e.id, ${titleSql} AS title, e.championship,
      (e.starts_at AT TIME ZONE 'UTC') AS starts_at
    FROM event e
    JOIN bar b ON b.id = e.bar_id
    WHERE b.is_active
      AND e.published_at IS NOT NULL
      AND (e.starts_at AT TIME ZONE 'UTC') >= ${week.start.toISOString()}::timestamptz
      AND (e.starts_at AT TIME ZONE 'UTC') < ${week.end.toISOString()}::timestamptz
    ORDER BY e.starts_at
  `)
  const gamesByBar = new Map<string, Game[]>()
  for (const row of games.rows) {
    const list = gamesByBar.get(row.bar_id) ?? []
    list.push({
      id: row.id,
      title: row.title,
      championship: row.championship,
      startsAt: new Date(row.starts_at)
    })
    gamesByBar.set(row.bar_id, list)
  }

  const counts = { weeklySummaries: 0, emptySchedules: 0 }
  const failures: string[] = []
  for (const row of bars.rows) {
    const list = gamesByBar.get(row.id) ?? []
    const kind = weeklyNoticeFor({
      weeklySummary: row.weekly_summary,
      emptySchedule: row.empty_schedule,
      games: list.length
    })
    if (!kind) continue
    try {
      const current = { start: week.start, end: week.end }
      const email =
        kind === 'weekly_summary'
          ? createWeeklySummaryEmail({
              owner: row.owner,
              barName: row.name,
              previous: { start: week.previousStart, end: week.start },
              current,
              numbers: await getBarNumbers(
                row.id,
                week.previousStart,
                week.start
              ),
              elite: row.plan === 'elite',
              games: list,
              suggestions: await weekSuggestionsFor(row, now),
              neighborhood: row.neighborhood
            })
          : createEmptyScheduleEmail({ owner: row.owner, current })
      const sent = await sendOnce(
        { barId: row.id, kind, ref: week.monday },
        row.email,
        email
      )
      if (sent && kind === 'weekly_summary') counts.weeklySummaries++
      if (sent && kind === 'empty_schedule') counts.emptySchedules++
    } catch (error) {
      failures.push(row.id)
      console.error(
        JSON.stringify({
          evt: 'bar_notice_failed',
          kind,
          barId: row.id,
          message: error instanceof Error ? error.message : String(error)
        })
      )
    }
  }
  if (failures.length) {
    throw new Error(
      `${plural(failures.length, 'aviso da semana não saiu', 'avisos da semana não saíram')} (enviados: ${counts.weeklySummaries + counts.emptySchedules}).`
    )
  }
  return counts
}

type Executor = Pick<typeof db, 'execute'>

/**
 * A marcação que acabou de entrar fez o jogo passar do limite, o aviso está
 * ligado e ainda não saiu. Roda na transação do `setAttendance`, que já vê a
 * própria marcação.
 */
export async function gameFillingDue(eventId: string, tx: Executor) {
  const result = await tx.execute(sql`
    SELECT 1
    FROM event e
    JOIN bar b ON b.id = e.bar_id
    WHERE e.id = ${eventId}
      AND b.notice_game_filling
      AND (SELECT count(*) FROM attendance a WHERE a.event_id = e.id)
        > ${GAME_FILLING_THRESHOLD}
      AND NOT EXISTS (
        SELECT 1 FROM bar_notice n
        WHERE n.bar_id = e.bar_id AND n.kind = 'game_filling' AND n.ref = e.id
      )
  `)
  return result.rows.length > 0
}

/** Manda o "Jogo lotando" de `eventId`, uma vez. Falha só vai ao log. */
export async function notifyGameFilling(eventId: string) {
  try {
    const result = await db.execute<{
      bar_id: string
      bar_name: string
      title: string
      championship: string
      starts_at: string | Date
      email: string
      owner: string
    }>(sql`
      SELECT e.bar_id, b.name AS bar_name, ${titleSql} AS title, e.championship,
        (e.starts_at AT TIME ZONE 'UTC') AS starts_at,
        u.email, u.name AS owner
      FROM event e
      JOIN bar b ON b.id = e.bar_id
      JOIN "user" u ON u.id = b.user_id
      WHERE e.id = ${eventId} AND b.notice_game_filling
    `)
    const row = result.rows[0]
    if (!row) return false
    return await sendOnce(
      { barId: row.bar_id, kind: 'game_filling', ref: eventId },
      row.email,
      createGameFillingEmail({
        owner: row.owner,
        barName: row.bar_name,
        game: {
          id: eventId,
          title: row.title,
          championship: row.championship,
          startsAt: new Date(row.starts_at)
        }
      })
    )
  } catch (error) {
    console.error(
      JSON.stringify({
        evt: 'bar_notice_failed',
        kind: 'game_filling',
        eventId,
        message: error instanceof Error ? error.message : String(error)
      })
    )
    return false
  }
}

/**
 * Lembretes do Pix escolhido no teste do cadastro (`pix_after_trial_at`): no
 * dia de Brasília três dias antes do fim, e o último quando faltam menos de
 * 24 horas. O cron roda às 01:00: "no dia do fim" perderia o teste que acaba
 * entre a meia-noite e a 01:00, que já venceu nessa hora. A referência é o
 * dia do fim mais o lembrete, e o `bar_notice` não repete.
 *
 * Com o Pix desligado (sem chave ou segredo) não sai nada: o e-mail pediria
 * uma autorização que o painel não oferece. O dono contrata no cartão.
 */
export async function sendPixTrialReminders(now = new Date()) {
  if (!pixEnabled()) return { pixTrialReminders: 0 }
  const today = brasiliaDay(now)
  const inThree = brasiliaDay(`${today}T12:00:00Z`, 3)
  // `current_period_end` é `timestamp` guardando UTC.
  const rows = await db.execute<{
    bar_id: string
    name: string
    plan: string
    email: string
    owner: string
    trial_end: string | Date
    billing_interval: string
  }>(sql`
    SELECT b.id AS bar_id, b.name, s.plan, u.email, u.name AS owner,
      s.billing_interval,
      (s.current_period_end AT TIME ZONE 'UTC') AS trial_end
    FROM subscription s
    JOIN bar b ON b.id = s.bar_id
    JOIN "user" u ON u.id = b.user_id
    WHERE s.pix_after_trial_at IS NOT NULL
      AND s.status = 'trialing'
      AND s.external_subscription_id IS NULL
      AND (s.current_period_end AT TIME ZONE 'UTC') > ${now.toISOString()}::timestamptz
  `)
  let sent = 0
  const failures: string[] = []
  for (const row of rows.rows) {
    const trialEnd = new Date(row.trial_end)
    const endDay = brasiliaDay(trialEnd)
    const lastDay = trialEnd.getTime() - now.getTime() <= DAY_MS
    if (!lastDay && endDay !== inThree) continue
    try {
      const ok = await sendOnce(
        {
          barId: row.bar_id,
          kind: 'pix_trial_end',
          ref: `${endDay}:${lastDay ? 'd0' : 'd3'}`
        },
        row.email,
        createPixTrialEndEmail({
          owner: row.owner,
          barName: row.name,
          plan: row.plan,
          trialEnd,
          lastDay,
          annual: row.billing_interval === 'year'
        })
      )
      if (ok) sent++
    } catch (error) {
      failures.push(row.bar_id)
      console.error(
        JSON.stringify({
          evt: 'bar_notice_failed',
          kind: 'pix_trial_end',
          barId: row.bar_id,
          message: error instanceof Error ? error.message : String(error)
        })
      )
    }
  }
  if (failures.length) {
    throw new Error(
      `${plural(failures.length, 'lembrete do Pix não saiu', 'lembretes do Pix não saíram')} (enviados: ${sent}).`
    )
  }
  return { pixTrialReminders: sent }
}

/**
 * Aviso do fim do teste do cadastro (PRO-7), pelo menos
 * `TRIAL_END_NOTICE_DAYS` antes: bar no ar, em `trialing`, sem assinatura no
 * Stripe nem na AbacatePay e sem Pix agendado (esse recebe o lembrete do
 * Pix). Entra todo teste que acaba dentro de `TRIAL_END_NOTICE_WINDOW_MS`
 * (8 dias), não só os do oitavo dia: um cron perdido, ou um teste liberado
 * mais curto pelo Houdini, ainda avisa, com menos antecedência. O e-mail diz
 * a data e a hora do fim, não quantos dias faltam. A referência é o dia do
 * fim, então cada teste avisa uma vez, e um teste novo avisa de novo.
 */
export async function sendTrialEndNotices(now = new Date()) {
  const until = new Date(now.getTime() + TRIAL_END_NOTICE_WINDOW_MS)
  // `current_period_end` é `timestamp` guardando UTC.
  const rows = await db.execute<{
    bar_id: string
    name: string
    plan: string
    email: string
    owner: string
    trial_end: string | Date
  }>(sql`
    SELECT b.id AS bar_id, b.name, s.plan, u.email, u.name AS owner,
      (s.current_period_end AT TIME ZONE 'UTC') AS trial_end
    FROM subscription s
    JOIN bar b ON b.id = s.bar_id
    JOIN "user" u ON u.id = b.user_id
    WHERE b.is_active
      AND s.status = 'trialing'
      AND s.external_subscription_id IS NULL
      AND s.pix_after_trial_at IS NULL
      AND (s.current_period_end AT TIME ZONE 'UTC') > ${now.toISOString()}::timestamptz
      AND (s.current_period_end AT TIME ZONE 'UTC') <= ${until.toISOString()}::timestamptz
  `)
  let sent = 0
  const failures: string[] = []
  for (const row of rows.rows) {
    const trialEnd = new Date(row.trial_end)
    try {
      const ok = await sendOnce(
        { barId: row.bar_id, kind: 'trial_end', ref: brasiliaDay(trialEnd) },
        row.email,
        createTrialEndEmail({
          owner: row.owner,
          barName: row.name,
          plan: row.plan,
          trialEnd
        })
      )
      if (ok) sent++
    } catch (error) {
      failures.push(row.bar_id)
      console.error(
        JSON.stringify({
          evt: 'bar_notice_failed',
          kind: 'trial_end',
          barId: row.bar_id,
          message: error instanceof Error ? error.message : String(error)
        })
      )
    }
  }
  if (failures.length) {
    throw new Error(
      `${plural(failures.length, 'aviso de fim do teste não saiu', 'avisos de fim do teste não saíram')} (enviados: ${sent}).`
    )
  }
  return { trialEndNotices: sent }
}
