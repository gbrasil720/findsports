import { and, db, eq, notInArray, sql } from '@findsports_oficial/db'
import { fold } from '@findsports_oficial/db/catalog/fold'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { utcNowSql } from '@findsports_oficial/db/event-window-sql'
import {
  type WeeklyGameSource,
  weeklyGame
} from '@findsports_oficial/db/schema/weekly-games'
import { env } from '@findsports_oficial/env/server'

import { aiGatewayId, cloudflareApiToken, getAiBinding } from '../ai/binding'
import { brasiliaWindows } from '../ai/limits'
import { costUsd } from '../ai/models'
import { readUsage, runAi } from '../ai/run'
import { getAppConfig } from '../app-config'
import { ALWAYS_CHAMPIONSHIPS } from './always'
import { championshipKey } from './championship'
import {
  BudgetStop,
  brasiliaStart,
  brasiliaWeekOf,
  type ChampionshipRow,
  capScope,
  createBudget,
  dayMonth,
  type FoundGame,
  gameKey,
  type MergedGame,
  markConfirmation,
  mergeChampionships,
  mergeGames,
  splitSides,
  withoutClubAffixes
} from './merge'
import {
  BROWSER_USD_PER_MS,
  BROWSER_WORST_USD,
  type Cloudflare,
  calendarOnlyCodes,
  EXTRACTION_MODEL,
  extractionInput,
  footballDataCodes,
  footballDataFixtures,
  MAX_OUT_TOKENS,
  parseExtraction,
  readPage,
  SEARCH_USD,
  webSearch
} from './sources'

/*
 * A rotina `weekly_games` (WEB-433). Domingo: monta o catálogo da semana que
 * começa na segunda (segunda a domingo de Brasília) para os campeonatos que os
 * bares passam.
 * Quinta: procura de novo o canal dos jogos que ficaram sem. Tudo numa linha
 * de `ai_run` (feature `weekly_games`), com buscas e páginas somadas ao custo
 * do modelo, e parando antes de passar do teto do mês
 * (`weekly_games.config`).
 */

/**
 * Campeonatos por montagem: ~US$ 0,22 com 15 em produção (21/12/2026). São 17
 * para NFL e Paulistão entrarem sem tirar um que os bares passam.
 */
const MAX_CHAMPIONSHIPS = 17
const PAGES_PER_CHAMPIONSHIP = 2
/** Buscas "onde assistir" de jogo sem canal por execução. */
const MAX_FOLLOWUPS = 12
/** Escopo: o que algum bar no ar publicou nas últimas 8 semanas. */
const SCOPE_DAYS = 56

type Scope = { sportId: string; championship: string }

/** Um campeonato do escopo e por que ele entrou: bares que o passaram, ou da lista de sempre. */
export type ScopeItem = Scope & { sport: string; bars: number; always: boolean }

export async function readScope(now: Date): Promise<{
  scope: ScopeItem[]
  futebol: { id: string; name: string } | null
}> {
  // Sem LIMIT: as variações do mesmo campeonato só se juntam depois, e o corte
  // no teto vem por último.
  const { rows } = await db.execute<ChampionshipRow>(sql`
    SELECT e.sport_id AS "sportId", s.name AS sport,
      mode() WITHIN GROUP (ORDER BY e.championship) AS championship,
      json_agg(DISTINCT e.bar_id) AS "barIds"
    FROM event e
    JOIN bar b ON b.id = e.bar_id
    JOIN sport s ON s.id = e.sport_id
    WHERE b.is_active
      AND e.published_at IS NOT NULL
      AND e.starts_at >= ${utcNowSql(now)} - make_interval(days => ${SCOPE_DAYS})
    GROUP BY e.sport_id, s.name, search_normalize(e.championship)
  `)
  const { rows: sports } = await db.execute<{
    id: string
    name: string
    slug: string
  }>(sql`
    SELECT id, name, slug FROM sport
    WHERE slug IN (${sql.join(
      Object.keys(ALWAYS_CHAMPIONSHIPS).map((slug) => sql`${slug}`),
      sql`, `
    )})
    ORDER BY slug
  `)
  const byKey = new Map<string, ScopeItem>()
  for (const { key, ...item } of mergeChampionships(rows))
    byKey.set(key, { ...item, always: false })
  for (const { id: sportId, name: sport, slug } of sports)
    for (const championship of ALWAYS_CHAMPIONSHIPS[slug] ?? []) {
      const key = `${sportId}|${championshipKey(championship)}`
      // Com o nome da lista, que é o que o `rank.ts` procura.
      byKey.set(key, {
        sportId,
        sport,
        championship,
        bars: byKey.get(key)?.bars ?? 0,
        always: true
      })
    }
  return {
    scope: capScope([...byKey.values()], MAX_CHAMPIONSHIPS),
    futebol: sports.find((s) => s.slug === 'futebol') ?? null
  }
}

/** Os campeonatos de futebol do escopo, que é o que o football-data cobre. */
const futebolNames = ({
  scope,
  futebol
}: Awaited<ReturnType<typeof readScope>>) =>
  scope.filter((s) => s.sportId === futebol?.id).map((s) => s.championship)

/**
 * O resultado de um campeonato numa montagem da semana, gravado no
 * `job_run.result` (`byChampionship`) para o Houdini dizer onde a busca falhou.
 */
export type ChampionshipRun = {
  sportId: string
  sport: string
  championship: string
  /** Bares no ar que passaram o campeonato nas últimas 8 semanas. */
  bars: number
  /** Da lista de sempre (`ALWAYS_CHAMPIONSHIPS`). */
  always: boolean
  /** O football-data cobre a liga (data e hora certas, sem canal). */
  footballData: boolean
  /**
   * Entrou só pelo calendário do football-data (`calendarOnlyCodes`), fora das
   * vagas e sem busca. Ausente nas montagens de antes da WEB-581.
   */
  calendarOnly?: boolean
  /** Jogos do campeonato no catálogo depois de juntar as fontes. */
  games: number
  /** Jogos que a busca achou (antes de juntar), sem os do football-data. */
  searchGames: number
  /** Páginas baixadas e as puladas (robots.txt, PDF, erro). */
  pages: number
  skippedPages: number
  /** A primeira falha anotada no campeonato. */
  error: string | null
}

/** Gasto do mês de Brasília desta rotina, em US$. */
export async function weeklyGamesMonthUsd(now: Date) {
  const w = brasiliaWindows(now)
  const { rows } = await db.execute<{ usd: string | number }>(sql`
    SELECT coalesce(sum(cost_usd), 0) AS usd FROM ai_run
    WHERE feature = 'weekly_games'
      AND created_at >= ${w.monthStart} AND created_at < ${w.nextMonth}
  `)
  return Number(rows[0]?.usd ?? 0)
}

/**
 * O time do catálogo (`team`) de cada nome, pelo nome ou por um apelido
 * exato, sem acento; no empate, o mais relevante. Nome sem par fica de fora.
 */
async function matchTeams(sportId: string, names: string[]) {
  const folded = [...new Set(names.map((n) => fold(n)))]
  if (!folded.length) return new Map<string, { id: string; name: string }>()
  const { rows } = await db.execute<{
    q: string
    id: string
    name: string
  }>(sql`
    SELECT q.q, t.id, t.name
    FROM unnest(ARRAY[${sql.join(
      folded.map((n) => sql`${n}`),
      sql`, `
    )}]::text[]) AS q(q)
    JOIN LATERAL (
      SELECT t.id, t.name FROM team t
      WHERE t.sport_id = ${sportId}
        AND (' | ' || t.search_text || ' | ') LIKE '% | ' || q.q || ' | %'
      ORDER BY (search_normalize(t.name) = q.q) DESC, t.relevance DESC
      LIMIT 1
    ) t ON true
  `)
  return new Map(rows.map((r) => [r.q, { id: r.id, name: r.name }]))
}

/** O jogo tem a fonte `houdini`: canal conferido à mão, que a rotina não regrava. */
const checkedByHand = sql`${weeklyGame.sources} @> '[{"kind":"houdini"}]'::jsonb`

/** Grava os jogos da semana. Mesmo jogo regravado mantém o id e, sem canal novo, o canal que tinha. */
export async function saveCatalog(weekStart: string, games: MergedGame[]) {
  let saved = 0
  for (const sportId of new Set(games.map((g) => g.sportId))) {
    const ofSport = games.filter((g) => g.sportId === sportId)
    const teams = await matchTeams(
      sportId,
      ofSport.flatMap((g) =>
        (g.sides ?? []).flatMap((side) => [side, withoutClubAffixes(side)])
      )
    )
    const teamOf = (side: string) =>
      teams.get(fold(side)) ?? teams.get(withoutClubAffixes(side))
    const values = ofSport.map((game) => {
      const home = game.sides ? teamOf(game.sides[0]) : undefined
      const away = game.sides ? teamOf(game.sides[1]) : undefined
      // A regra de `gameTitle`: "A × B" com os nomes do catálogo quando os
      // dois casaram, que é o que um bar que publicou o jogo mostra.
      const title = game.sides
        ? `${home && away ? home.name : game.sides[0]} × ${home && away ? away.name : game.sides[1]}`
        : game.name
      return {
        weekStart,
        key: game.key,
        sportId,
        championship: game.championship,
        title,
        homeTeamId: home && away ? home.id : null,
        awayTeamId: home && away ? away.id : null,
        startsAt: game.startsAt,
        channels: game.channels,
        channelConfirmed: game.channelConfirmed,
        sources: game.sources
      }
    })
    if (!values.length) continue
    await db
      .insert(weeklyGame)
      .values(values)
      .onConflictDoUpdate({
        target: [weeklyGame.weekStart, weeklyGame.key],
        set: {
          championship: sql`excluded.championship`,
          title: sql`excluded.title`,
          homeTeamId: sql`excluded.home_team_id`,
          awayTeamId: sql`excluded.away_team_id`,
          startsAt: sql`excluded.starts_at`,
          // O que o Houdini conferiu à mão (`confirmWeeklyGameChannels`)
          // fica: a busca de novo não troca canal nem fonte.
          channels: sql`CASE WHEN ${checkedByHand} THEN ${weeklyGame.channels} WHEN cardinality(excluded.channels) > 0 THEN excluded.channels ELSE ${weeklyGame.channels} END`,
          channelConfirmed: sql`CASE WHEN ${checkedByHand} THEN ${weeklyGame.channelConfirmed} WHEN cardinality(excluded.channels) > 0 THEN excluded.channel_confirmed ELSE ${weeklyGame.channelConfirmed} END`,
          sources: sql`CASE WHEN ${checkedByHand} THEN ${weeklyGame.sources} ELSE excluded.sources END`,
          updatedAt: sql`now()`
        }
      })
    saved += values.length
  }
  return saved
}

export type WeeklyGamesResult =
  | { skipped: string }
  | {
      mode: 'catalog' | 'channels'
      weekStart: string
      championships: number
      games: number
      withChannel: number
      confirmed: number
      searches: number
      pages: number
      skippedPages: number
      extractions: number
      costUsd: number
      monthUsd: number
      budgetUsd: number
      stoppedByBudget: boolean
      errors: string[]
      /** Todas as falhas anotadas; `errors` guarda só as 5 primeiras. */
      errorCount: number
      /** Só na montagem (`catalog`); a procura de canal não passa por campeonato. */
      byChampionship: ChampionshipRun[]
    }

/**
 * O que a rotina faz hoje. Cron (com a chave ligada): semana ainda sem
 * catálogo monta, qualquer dia (o domingo que falhou tenta de novo na segunda);
 * com catálogo, quinta procura canal e os outros dias nada. Houdini ("Rodar
 * agora"): monta se a semana não tem catálogo, senão procura canal, ligada ou
 * não.
 */
/**
 * A semana em que a rotina trabalha. No domingo o cron já cuida da seguinte:
 * montada só na segunda, a lista acabaria no próprio domingo e o Explorar não
 * saberia dizer qual é o próximo dia com jogo (WEB-578). `today` e `weekday`
 * são sempre os de hoje.
 */
export function weeklyGamesWeek(trigger: 'cron' | 'houdini', now: Date) {
  const week = brasiliaWeekOf(now)
  if (trigger !== 'cron' || week.weekday !== 0) return week
  const next = brasiliaWeekOf(new Date(now.getTime() + 86_400_000))
  return { ...next, weekday: week.weekday, today: week.today }
}

/** A passada de hoje, ou `null` para não fazer nada (`runWeeklyGames`). */
export function weeklyGamesMode(
  trigger: 'cron' | 'houdini',
  weekday: number,
  hasCatalog: boolean
): 'catalog' | 'channels' | null {
  if (!hasCatalog) return 'catalog'
  if (trigger === 'houdini' || weekday === 4) return 'channels'
  return null
}

export async function runWeeklyGames(
  trigger: 'cron' | 'houdini',
  now = new Date()
): Promise<WeeklyGamesResult> {
  const config = await getAppConfig('weekly_games.config')
  const week = weeklyGamesWeek(trigger, now)
  if (trigger === 'cron' && !config.enabled) return { skipped: 'desligada' }
  const [row] = await db
    .select({ id: weeklyGame.id })
    .from(weeklyGame)
    .where(eq(weeklyGame.weekStart, week.monday))
    .limit(1)
  const mode = weeklyGamesMode(trigger, week.weekday, Boolean(row))
  if (!mode) return { skipped: 'fora do dia' }

  const binding = await getAiBinding().catch(() => null)
  const gatewayId = aiGatewayId()
  const token = await cloudflareApiToken().catch(() => null)
  if (!binding || !gatewayId || !token || !env.CF_ACCOUNT_ID)
    throw new Error(
      'Sem binding de IA, Gateway, CF_API_TOKEN ou CF_ACCOUNT_ID: a rotina não busca.'
    )
  const cf: Cloudflare = { accountId: env.CF_ACCOUNT_ID, token, gatewayId }
  const budget = createBudget(
    config.monthlyBudgetUsd,
    await weeklyGamesMonthUsd(now)
  )

  const stats = {
    searches: 0,
    pages: 0,
    skippedPages: 0,
    extractions: 0,
    errors: [] as string[],
    errorCount: 0
  }
  const note = (error: unknown) => {
    if (error instanceof BudgetStop) throw error
    stats.errorCount++
    if (stats.errors.length < 5)
      stats.errors.push((error as Error).message.slice(0, 200))
  }
  /** O que cada campeonato rendeu nesta montagem (`byChampionship`). */
  type Tally = Pick<
    ChampionshipRun,
    'pages' | 'skippedPages' | 'searchGames' | 'error'
  >
  const tallies = new Map<string, Tally>()

  const outcome = await runAi(
    {
      userId: null,
      feature: 'weekly_games',
      variant: mode,
      assignedModel: EXTRACTION_MODEL
    },
    { binding, gatewayId },
    async (call, _runId, charge) => {
      const search = async (query: string) => {
        budget.guard(SEARCH_USD)
        const hits = await webSearch(cf, query)
        stats.searches++
        budget.add(SEARCH_USD)
        charge(SEARCH_USD)
        return hits
      }
      const read = async (url: string) => {
        budget.guard(BROWSER_WORST_USD)
        const page = await readPage(cf, url)
        if (!page.ok) {
          stats.skippedPages++
          return null
        }
        stats.pages++
        const usd = page.browserMs * BROWSER_USD_PER_MS
        budget.add(usd)
        charge(usd)
        return page.markdown
      }
      const extract = async (
        page: string,
        url: string,
        championship: string,
        days: readonly string[]
      ) => {
        const { input, estimatedTokensIn } = extractionInput(
          page,
          url,
          championship,
          days,
          week.today
        )
        budget.guard(
          costUsd(EXTRACTION_MODEL, {
            tokensIn: estimatedTokensIn,
            tokensOut: MAX_OUT_TOKENS
          })
        )
        const raw = await call(EXTRACTION_MODEL, input, { timeoutMs: 90_000 })
        stats.extractions++
        budget.add(costUsd(EXTRACTION_MODEL, readUsage(raw as never)))
        return parseExtraction(raw, page, days)
      }
      /** Lê os primeiros resultados legíveis e devolve os jogos achados. */
      const searchAndExtract = async (
        query: string,
        scope: Scope,
        days: readonly string[],
        pages: number,
        tally?: Tally
      ) => {
        const out: FoundGame[] = []
        let used = 0
        for (const hit of await search(query)) {
          if (used >= pages) break
          const page = await read(hit.url)
          if (!page) {
            if (tally) tally.skippedPages++
            continue
          }
          used++
          if (tally) tally.pages++
          try {
            for (const g of await extract(
              page,
              hit.url,
              scope.championship,
              days
            )) {
              const startsAt = brasiliaStart(g.day, g.time)
              if (!startsAt) continue
              out.push({
                sportId: scope.sportId,
                championship: scope.championship,
                name: g.name,
                day: g.day,
                startsAt,
                channels: g.channels,
                source: { kind: 'search', url: hit.url, channels: [] }
              })
            }
          } catch (error) {
            note(error)
            if (tally && !tally.error)
              tally.error = (error as Error).message.slice(0, 200)
          }
        }
        if (tally) tally.searchGames += out.length
        return out
      }
      /** "Onde assistir" de um jogo só; devolve as fontes que trouxeram canal. */
      const followUp = async (game: {
        sportId: string
        championship: string
        name: string
        key: string
        startsAt: Date
      }) => {
        const day = brasiliaDay(game.startsAt)
        const found = await searchAndExtract(
          `${game.name} ${dayMonth(day)} onde assistir ao vivo`,
          game,
          [day],
          1
        )
        return found.filter(
          (g) => g.channels.length && gameKey(g.day, g.name) === game.key
        )
      }

      let stopped = false
      let games: MergedGame[] = []
      let scope: ScopeItem[] = []
      let covered = new Set<string>()
      /** Ligas de toda montagem fora do escopo: só calendário, sem busca. */
      let calendarOnly: ScopeItem[] = []
      try {
        if (mode === 'catalog') {
          const scoped = await readScope(now)
          scope = scoped.scope
          const futebol = scoped.futebol
          const found: FoundGame[] = []
          if (env.FOOTBALL_DATA_API_KEY && futebol) {
            const names = futebolNames(scoped)
            const extra = calendarOnlyCodes(names)
            const codes = new Map([...footballDataCodes(names), ...extra])
            calendarOnly = [...extra.values()].map((championship) => ({
              sportId: futebol.id,
              sport: futebol.name,
              championship,
              bars: 0,
              always: false
            }))
            covered = new Set(codes.values())
            try {
              const fixtures = await footballDataFixtures(
                env.FOOTBALL_DATA_API_KEY,
                week.days[0] as string,
                week.days[6] as string,
                [...codes.keys()]
              )
              for (const f of fixtures)
                found.push({
                  sportId: futebol.id,
                  championship: codes.get(f.code) ?? f.code,
                  name: `${f.home} x ${f.away}`,
                  day: brasiliaDay(f.startsAt),
                  startsAt: f.startsAt,
                  channels: [],
                  source: { kind: 'football-data', url: null, channels: [] }
                })
            } catch (error) {
              note(error)
            }
          }
          const range = `${dayMonth(week.days[0] as string)} a ${dayMonth(week.days[6] as string)}`
          for (const s of scope) {
            const tally: Tally = {
              pages: 0,
              skippedPages: 0,
              searchGames: 0,
              error: null
            }
            tallies.set(s.championship, tally)
            found.push(
              ...(await searchAndExtract(
                `${s.championship} jogos desta semana onde assistir ${range} ${week.monday.slice(0, 4)}`,
                s,
                week.days,
                PAGES_PER_CHAMPIONSHIP,
                tally
              ))
            )
          }
          games = mergeGames(found)
          // As buscas pagas ficam com os campeonatos do escopo.
          const free = new Set(calendarOnly.map((s) => s.championship))
          const missing = games
            .filter(
              (g) =>
                !g.channels.length &&
                g.startsAt > now &&
                !free.has(g.championship)
            )
            .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
            .slice(0, MAX_FOLLOWUPS)
          for (const game of missing) found.push(...(await followUp(game)))
          games = mergeGames(found)
        } else {
          const free = [
            ...calendarOnlyCodes(futebolNames(await readScope(now))).values()
          ]
          const rows = await db
            .select()
            .from(weeklyGame)
            .where(
              and(
                eq(weeklyGame.weekStart, week.monday),
                sql`cardinality(${weeklyGame.channels}) = 0`,
                sql`NOT ${checkedByHand}`,
                free.length
                  ? notInArray(weeklyGame.championship, free)
                  : undefined,
                sql`${weeklyGame.startsAt} > ${utcNowSql(now)}`
              )
            )
            .orderBy(weeklyGame.startsAt)
            .limit(MAX_FOLLOWUPS)
          for (const row of rows) {
            const extra = await followUp({ ...row, name: row.title })
            if (!extra.length) continue
            const [game] = markConfirmation([
              {
                ...row,
                name: row.title,
                day: brasiliaDay(row.startsAt),
                sides: splitSides(row.title),
                channels: mergeGames(extra)[0]?.channels ?? [],
                sources: [
                  ...(row.sources as WeeklyGameSource[]),
                  ...mergeGames(extra).flatMap((g) => g.sources)
                ]
              }
            ])
            if (game) games.push(game)
          }
        }
      } catch (error) {
        if (!(error instanceof BudgetStop)) throw error
        stopped = true
        note(new Error(error.message))
      }
      // O que achou até o teto também vale.
      const saved =
        mode === 'catalog'
          ? await saveCatalog(week.monday, games)
          : await saveChannels(games)
      const byChampionship: ChampionshipRun[] = [...scope, ...calendarOnly].map(
        (s) => ({
          sportId: s.sportId,
          sport: s.sport,
          championship: s.championship,
          bars: s.bars,
          always: s.always,
          footballData: covered.has(s.championship),
          calendarOnly: calendarOnly.includes(s),
          games: games.filter(
            (g) =>
              g.sportId === s.sportId &&
              fold(g.championship) === fold(s.championship)
          ).length,
          ...(tallies.get(s.championship) ?? {
            pages: 0,
            skippedPages: 0,
            searchGames: 0,
            error: null
          })
        })
      )
      return {
        value: {
          championships: scope.length,
          byChampionship,
          games: saved,
          withChannel: games.filter((g) => g.channels.length).length,
          confirmed: games.filter((g) => g.channelConfirmed).length
        },
        status: stopped ? 'stopped' : 'ok',
        servedModel: stats.extractions ? EXTRACTION_MODEL : null,
        useful: false
      }
    }
  )

  return {
    mode,
    weekStart: week.monday,
    ...outcome.value,
    searches: stats.searches,
    pages: stats.pages,
    skippedPages: stats.skippedPages,
    extractions: stats.extractions,
    costUsd: Number(budget.runUsd.toFixed(4)),
    monthUsd: Number(budget.monthUsd.toFixed(4)),
    budgetUsd: config.monthlyBudgetUsd,
    stoppedByBudget: outcome.status === 'stopped',
    errors: stats.errors,
    errorCount: stats.errorCount
  }
}

/** Quinta: só canal, confirmação e fontes dos jogos que acharam canal. */
async function saveChannels(games: (MergedGame & { id?: string })[]) {
  for (const game of games)
    if (game.id)
      await db
        .update(weeklyGame)
        .set({
          channels: game.channels,
          channelConfirmed: game.channelConfirmed,
          sources: game.sources,
          updatedAt: new Date()
        })
        .where(eq(weeklyGame.id, game.id))
  return games.length
}
