import type { AppRouter } from '@findsports_oficial/api/routers/index'
import {
  brasiliaDay,
  hasEventEnded,
  isEventLive
} from '@findsports_oficial/db/event-window'
import type { inferRouterOutputs } from '@trpc/server'

type Outputs = inferRouterOutputs<AppRouter>

/*
 * O Explorar pela régua do dia (rodada 1 do redesign, "a busca começa pelo
 * jogo"): `pubs.gameBoard` traz os jogos de um dia perto de um ponto, cada um
 * com os bares que o passam; `pubs.barsWithoutGame`, os bares sem jogo
 * publicado no dia. As regras são as do web do torcedor
 * (`apps/web/src/domain/explorar.ts`): o jogo que abre, a ordem dos bares, os
 * sem jogo. Sem React, para o teste.
 */

export type BoardGame = Outputs['pubs']['gameBoard']['games'][number]
export type BoardBar = BoardGame['bars'][number]
export type QuietBar = Outputs['pubs']['barsWithoutGame'][number]

/** Um jogo da fileira: o da régua, com o ao vivo já decidido. */
export type RowGame = BoardGame & { live: boolean }

/**
 * Os jogos da fileira: os que não acabaram (num dia que já passou não sobra
 * nenhum), do esporte escolhido, os ao vivo primeiro e depois pela hora.
 */
export function gameRow(
  games: BoardGame[],
  sportSlug: string | null,
  now: number,
  /** O campeonato do chip (NBA, NBB); `null`, todos. */
  league: string | null = null
): RowGame[] {
  return games
    .filter(
      (game) =>
        !hasEventEnded(game, now) &&
        (sportSlug === null || game.sport.slug === sportSlug) &&
        (league === null ||
          game.championship.toLocaleUpperCase('pt-BR') ===
            league.toLocaleUpperCase('pt-BR'))
    )
    .map((game) => ({ ...game, live: isEventLive(game, now) }))
    .sort(
      (a, b) =>
        Number(b.live) - Number(a.live) || a.startsAt.localeCompare(b.startsAt)
    )
}

/**
 * O jogo escolhido na fileira. Onde ele não passa no raio, o da régua do
 * maior raio (`wide`), sem bares: a escolha continua (dono, 17/12/2026). Sem
 * escolha, ou com um que saiu das duas (acabou, outro dia, outro esporte),
 * nenhum: a folha mostra "Todos" (TestFlight 17: o primeiro jogo escolhido
 * sozinho escondia os bares dos outros jogos e não tinha como desmarcar).
 */
export function chosenGame(
  row: RowGame[],
  key: string | null,
  wide: RowGame[] = []
): RowGame | undefined {
  const near = row.find((game) => game.key === key)
  if (near) return near
  const far = wide.find((game) => game.key === key)
  return far && { ...far, bars: [] }
}

/**
 * "Todos": os bares com algum jogo da fileira, cada um uma vez, no primeiro
 * jogo dele (a fileira vem na ordem da hora): os do jogo ao vivo primeiro,
 * depois na ordem de `barsOfGame`.
 */
export function barsOfDay(row: RowGame[], amenities: number[]): BoardBar[] {
  const live = new Map<string, number>()
  for (const game of row)
    for (const bar of game.bars)
      if (!live.has(bar.barId)) live.set(bar.barId, Number(game.live))
  const seen = new Set<string>()
  return row
    .flatMap((game) => barsOfGame(game, amenities))
    .filter((bar) => !seen.has(bar.barId) && seen.add(bar.barId))
    .sort(
      (a, b) =>
        (live.get(b.barId) ?? 0) - (live.get(a.barId) ?? 0) || boardOrder(a, b)
    )
}

/**
 * Os bares do jogo com as características pedidas, como na ordem padrão do
 * web: o Elite do clássico na frente (WEB-130), depois o mais perto.
 */
export function barsOfGame(
  game: BoardGame | undefined,
  amenities: number[]
): BoardBar[] {
  if (!game) return []
  return game.bars
    .filter((bar) => amenities.every((id) => bar.amenities.includes(id)))
    .sort(boardOrder)
}

const classicElite = (bar: BoardBar) =>
  Number(bar.elite && bar.classic !== null)
const boardOrder = (a: BoardBar, b: BoardBar) =>
  classicElite(b) - classicElite(a) || a.distanceKm - b.distanceKm

/** Os sem jogo com as características pedidas, fora os que passam o jogo. */
export function quietBars(
  bars: QuietBar[],
  amenities: number[],
  shown: BoardBar[]
): QuietBar[] {
  const ids = new Set(shown.map((bar) => bar.barId))
  return bars
    .filter(
      (bar) =>
        !ids.has(bar.barId) &&
        amenities.every((id) => bar.amenities.includes(id))
    )
    .sort((a, b) => a.distanceKm - b.distanceKm)
}

/** O que escolhe os bares da folha, fora o raio. */
export type ListChoice = {
  amenities: number[]
  /** "Ao vivo" ligado: só os jogos rolando, e o jogo escolhido não conta. */
  liveOnly: boolean
  /** O jogo escolhido (a chave do `chosenGame`); `null`, "Todos". */
  game: string | null
}

/**
 * Os bares que a folha lista: no "Ao vivo", os de cada jogo rolando (um bar
 * com dois aparece nos dois); com um jogo escolhido, só os dele, nenhum onde
 * ele não passa; senão "Todos".
 */
export function listedBars(
  row: RowGame[],
  { amenities, liveOnly, game }: ListChoice
): BoardBar[] {
  if (liveOnly)
    return row
      .filter((its) => its.live)
      .flatMap((its) => barsOfGame(its, amenities))
  return game === null
    ? barsOfDay(row, amenities)
    : barsOfGame(chosenGame(row, game), amenities)
}

/** Quantos bares diferentes há na lista. */
export const distinctBars = (bars: BoardBar[]) =>
  new Set(bars.map((bar) => bar.barId)).size

/** Quantos bares diferentes passam algum jogo da fileira (os filtros). */
export function barCount(row: RowGame[], amenities: number[]): number {
  return distinctBars(row.flatMap((game) => barsOfGame(game, amenities)))
}

/**
 * Quantos bares a folha lista em cada raio (régua de distância do Explorar,
 * TestFlight 14, 6B), contados da régua do maior raio pela distância de cada
 * bar. Cada parada repete a escolha da lista (`listedBars`) com os bares
 * daquele raio.
 */
export function barsByRadius(
  row: RowGame[],
  choice: ListChoice,
  radii: readonly number[]
): number[] {
  return radii.map((km) => {
    const near = row.map((game) => ({
      ...game,
      bars: game.bars.filter((bar) => bar.distanceKm <= km)
    }))
    return distinctBars(listedBars(near, choice))
  })
}

/** "450 m" ou "1,2 km", como o web. */
export function distance(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`
  return `${km.toFixed(1).replace('.', ',')} km`
}

/**
 * O caminho até o bar: "7 min a pé" a 80 m por minuto, até meia hora; mais
 * longe, a distância (`distance`). `walk` diz se é a pé (o card põe o ícone).
 */
export function walkLabel(km: number): { walk: boolean; label: string } {
  const minutes = Math.max(1, Math.round((km * 1000) / 80))
  return minutes <= 30
    ? { walk: true, label: `${minutes} min a pé` }
    : { walk: false, label: distance(km) }
}

const WEEKDAY = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'UTC',
  weekday: 'short'
})

/** O próximo dia com jogo depois de `after` ("qui, 10"), dos sete do `gameDays`. */
export function nextGameDay(
  days: { day: string; games: number }[],
  after: string
): { day: string; label: string } | null {
  const next = days.find((d) => d.day > after && d.games > 0)
  if (!next) return null
  const at = new Date(`${next.day}T12:00:00.000Z`)
  const week = WEEKDAY.format(at).replace('.', '').slice(0, 3)
  return { day: next.day, label: `${week}, ${at.getUTCDate()}` }
}

/** Os dias da fileira com o escolhido no fim, se ele não está nela. */
export function withChosenDay(
  days: { day: string; label: string }[],
  chosen: string | null
) {
  if (!chosen || days.some((d) => d.day === chosen)) return days
  const at = new Date(`${chosen}T12:00:00.000Z`)
  const week = WEEKDAY.format(at).replace('.', '')
  return [
    ...days,
    {
      day: chosen,
      label: `${week.charAt(0).toUpperCase()}${week.slice(1, 3)} ${at.getUTCDate()}`
    }
  ]
}

/**
 * A fileira de dias: hoje e os seguintes ("Hoje", "Seg 9", "Ter 10"); quatro
 * na fileira, a semana na lista do dia.
 */
export function dayChoices(
  today: string,
  count = 4
): { day: string; label: string }[] {
  return Array.from({ length: count }, (_, n) => {
    const at = new Date(`${today}T12:00:00.000Z`)
    at.setUTCDate(at.getUTCDate() + n)
    const day = at.toISOString().slice(0, 10)
    if (n === 0) return { day, label: 'Hoje' }
    const week = WEEKDAY.format(at).replace('.', '')
    return {
      day,
      label: `${week.charAt(0).toUpperCase()}${week.slice(1, 3)} ${at.getUTCDate()}`
    }
  })
}

/**
 * Os próximos jogos dos times da pessoa, das réguas de alguns dias
 * (Conversas com pouca coisa, TestFlight 14, 2C): um por jogo, pela hora, até
 * `limit`. O time casa pelo nome no título, como em `onboarding/pronto`.
 */
export function teamGames(
  days: BoardGame[][],
  teams: string[],
  now: number,
  limit = 3
): RowGame[] {
  if (!teams.length) return []
  const seen = new Set<string>()
  return gameRow(days.flat(), null, now)
    .filter((game) => {
      if (seen.has(game.key)) return false
      seen.add(game.key)
      return teams.some((team) => teamPlays(game.title, team))
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, limit)
}

const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/**
 * O time joga este jogo: um dos lados de "A × B" é ele, por inteiro. Título
 * sem os dois lados é texto livre ou o campeonato (`gameTitle`): não conta,
 * senão "Brasil" pegaria "Copa do Brasil" e "Santos", "Santos Laguna".
 */
export function teamPlays(title: string, team: string) {
  const name = fold(team)
  const sides = title.split(' × ')
  return (
    !!name && sides.length === 2 && sides.some((side) => fold(side) === name)
  )
}

/** "hoje", "amanhã" ou "sáb 13": o dia do jogo no relógio de Brasília. */
export function gameDayLabel(startsAt: string, now: number) {
  const day = brasiliaDay(startsAt)
  if (day === brasiliaDay(now)) return 'hoje'
  if (day === brasiliaDay(now, 1)) return 'amanhã'
  const date = new Date(`${day}T12:00:00Z`)
  const weekday = date
    .toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' })
    .replace('.', '')
  return `${weekday} ${date.getUTCDate()}`
}
