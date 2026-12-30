import type { EventNumbers } from '@findsports_oficial/api/lib/event-numbers'
import { countLabel } from '@/lib/plural'

/*
 * Os números de cada jogo em Jogos (WEB-433), numa frase: antes, durante e
 * depois. Zero não aparece: a linha diz o que houve, não o que faltou.
 */
export function numerosDoJogo(input: {
  state: 'upcoming' | 'live' | 'past'
  numbers: EventNumbers | undefined
  neighborhood: string
  /** Elite: quem vai e quem chegou (`barReservations.going`). */
  going?: { going: number; arrived: number }
}): string[] {
  const { state, numbers: x, neighborhood, going } = input
  const vao = going?.going ? countLabel(going.going, 'vai', 'vão') : ''
  const chegaram =
    state === 'live' && going?.arrived
      ? countLabel(going.arrived, 'chegou com código', 'chegaram com código')
      : ''
  if (!x) return [vao, chegaram].filter(Boolean)
  const interesse = x.interested
    ? `${countLabel(x.interested, 'se interessou', 'se interessaram')}${
        state === 'upcoming' && x.interestedLastDay
          ? `, ${x.interestedLastDay.toLocaleString('pt-BR')} desde ontem`
          : ''
      }`
    : ''
  const viram = x.views
    ? countLabel(x.views, 'viu o bar por ele', 'viram o bar por ele')
    : ''
  const primeira = x.firstTime
    ? countLabel(
        x.firstTime,
        'veio pela primeira vez',
        'vieram pela primeira vez'
      )
    : ''
  const bairro = x.barsInNeighborhood
    ? `${countLabel(x.barsInNeighborhood, 'outro bar', 'outros bares')} de ${neighborhood} com ele`
    : ''
  const media = x.vsAverage
    ? `${Math.abs(x.vsAverage)}% ${x.vsAverage > 0 ? 'acima' : 'abaixo'} da sua média`
    : ''
  return (
    state === 'past'
      ? [viram, primeira, interesse, media]
      : state === 'live'
        ? [vao, chegaram, primeira, going ? '' : interesse, bairro]
        : [vao, interesse, bairro]
  ).filter(Boolean)
}
