import { describe, expect, it } from 'bun:test'
import {
  type Tastes,
  tasteOnlyFilters,
  tasteScore,
  tastesContext,
  tastesLine
} from './tastes'

const base: Tastes = {
  sports: ['Futebol'],
  teams: ['Corinthians'],
  radiusKm: 3,
  visits: new Map(),
  saved: new Set(),
  dismissed: new Set(),
  praises: [],
  complaints: []
}
const ze = {
  id: 'ze',
  name: 'Bar do Zé',
  amenities: [2],
  gameTitle: 'Corinthians × Palmeiras'
}

describe('tastesLine', () => {
  it('nada pesou: sem linha', () => {
    expect(
      tastesLine({ ...base, teams: [] }, [ze], [], 'bar tranquilo')
    ).toBeNull()
  })

  it('time, visitas, elogio e dispensado, só com fatos', () => {
    const t = {
      ...base,
      visits: new Map([['ze', 3]]),
      praises: ['sound' as const]
    }
    expect(tastesLine(t, [ze], ['Arena 9'], 'bar tranquilo hoje')).toBe(
      'Pelos seus gostos: Corinthians joga; Bar do Zé: você já foi 3 vezes, tem som do jogo, que você costuma elogiar; Arena 9 ficou de fora: você dispensou.'
    )
  })

  it('time citado no pedido não conta como gosto', () => {
    expect(tastesLine(base, [ze], [], 'jogo do corinthians')).toBeNull()
  })

  it('salvo só quando nunca foi', () => {
    const t = { ...base, teams: [], saved: new Set(['ze']) }
    expect(tastesLine(t, [ze], [], 'x')).toBe(
      'Pelos seus gostos: Bar do Zé: você salvou.'
    )
  })
})

describe('tastesContext', () => {
  it('sem nada, nulo', () => {
    expect(tastesContext({ ...base, sports: [], teams: [] })).toBeNull()
  })
  it('leva elogios e reclamações', () => {
    const line = tastesContext({
      ...base,
      praises: ['screen'],
      complaints: ['crowded']
    })
    expect(line).toContain('costuma elogiar Telão')
    expect(line).toContain('costuma reclamar de Lotado')
  })
})

describe('tasteScore', () => {
  it('time 3, visita 2, salvo 1, elogio 1', () => {
    const t = {
      ...base,
      visits: new Map([['ze', 1]]),
      saved: new Set(['ze']),
      praises: ['sound' as const]
    }
    expect(tasteScore(t, ze)).toBe(7)
    expect(tasteScore(base, { ...ze, gameTitle: 'Flamengo × Vasco' })).toBe(0)
  })

  it('o time só entra na frase se for o jogo do primeiro bar', () => {
    const other = {
      ...ze,
      id: 'b',
      name: 'Outro',
      amenities: [],
      gameTitle: 'Flamengo × Vasco'
    }
    expect(tastesLine(base, [other, ze], [], 'x')).toBeNull()
  })
})

describe('tasteOnlyFilters', () => {
  const t = { ...base, praises: ['sound' as const] }
  it('time e elogio que a mensagem não escreve saem', () => {
    expect(
      tasteOnlyFilters(
        t,
        'um bar pra hoje',
        ['Corinthians', 'Palmeiras'],
        [2, 4]
      )
    ).toEqual({ teams: ['Corinthians'], amenities: [2] })
  })
  it('escritos na mensagem ficam', () => {
    expect(
      tasteOnlyFilters(t, 'Corinthians com som ligado', ['Corinthians'], [2])
    ).toEqual({ teams: [], amenities: [] })
  })
})

describe('lineBar', () => {
  it('telão e som vêm do jogo da lista, não do bar', async () => {
    const { lineBar } = await import('./chat-tools')
    const bar = {
      id: 'ze',
      name: 'Bar do Zé',
      amenities: [1, 2, 5],
      nextEvent: {
        championship: 'Brasileirão',
        participantFreeText: null,
        participants: [],
        onBigScreen: true,
        withSound: false
      }
    }
    expect(lineBar(bar as never).amenities).toEqual([5, 1])
    expect(lineBar({ ...bar, nextEvent: null }).amenities).toEqual([1, 2, 5])
  })
})
