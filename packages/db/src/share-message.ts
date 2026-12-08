/**
 * A mensagem que sai quando alguém compartilha um jogo ou um bar (WhatsApp,
 * folha de compartilhar): o dono pelo painel e pelo app, o torcedor pela
 * página do bar. Uma forma só, em linhas curtas:
 *
 *   Palmeiras × Grêmio
 *   Boteco Brooklyn, Santo Amaro
 *   Domingo, 6 de dezembro, às 16:00. No telão, com som.
 *   Marque sua presença na Onside: https://…
 *
 * Sem "no"/"na" antes do nome do bar (não dá para saber o gênero dele).
 */
import { BRASILIA_TIME_ZONE, brasiliaDay } from './event-window'

const WEEKDAYS = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado'
]
const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro'
]

/** "Hoje, às 16:00", "Amanhã, às 16:00" ou "Domingo, 6 de dezembro, às 16:00". */
export function shareWhen(
  startsAt: Date | string | number,
  now: Date | number = Date.now()
): string {
  const day = brasiliaDay(startsAt)
  const time = new Date(startsAt).toLocaleTimeString('pt-BR', {
    timeZone: BRASILIA_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
  if (day === brasiliaDay(now)) return `Hoje, às ${time}`
  if (day === brasiliaDay(now, 1)) return `Amanhã, às ${time}`
  const [, month, date] = day.split('-').map(Number)
  const weekday = WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]
  return `${weekday}, ${date} de ${MONTHS[(month ?? 1) - 1]}, às ${time}`
}

const CALL = 'Marque sua presença na Onside:'

function place(barName: string, neighborhood?: string | null) {
  return neighborhood ? `${barName}, ${neighborhood}` : barName
}

function withUrl(line: string, url?: string) {
  return url ? `${line} ${url}` : line
}

export type GameShare = {
  title: string
  barName: string
  neighborhood?: string | null
  startsAt: Date | string | number
  /** O jogo já começou: "Ao vivo agora" no lugar do dia. */
  live?: boolean
  onBigScreen?: boolean | null
  withSound?: boolean | null
  /** Quantos marcaram que vão. */
  going?: number | null
  /** Fica fora quando a folha de compartilhar manda o link à parte. */
  url?: string
  now?: Date | number
}

export function gameShareMessage(game: GameShare): string {
  const when = game.live ? 'Ao vivo agora' : shareWhen(game.startsAt, game.now)
  const screen =
    game.onBigScreen && game.withSound
      ? 'No telão, com som.'
      : game.onBigScreen
        ? 'No telão.'
        : game.withSound
          ? 'Com som.'
          : ''
  const going = game.going
    ? game.going === 1
      ? '1 pessoa já vai.'
      : `${game.going} pessoas já vão.`
    : ''
  return [
    game.title,
    place(game.barName, game.neighborhood),
    [`${when}.`, screen, going].filter(Boolean).join(' '),
    withUrl(CALL, game.url)
  ].join('\n')
}

/** O bar sem jogo marcado: o convite para ver a programação dele. */
export function barShareMessage(bar: {
  barName: string
  neighborhood?: string | null
  url?: string
}): string {
  return [
    place(bar.barName, bar.neighborhood),
    withUrl('Veja o que vai passar e marque sua presença na Onside:', bar.url)
  ].join('\n')
}
