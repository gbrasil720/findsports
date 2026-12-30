import { describe, expect, it } from 'bun:test'
import { numerosDoJogo } from './faixa-do-jogo'

const numbers = {
  eventId: 'e',
  interested: 38,
  interestedLastDay: 12,
  views: 96,
  barsInNeighborhood: 1,
  vsAverage: 24 as number | null,
  firstTime: null as number | null
}
const base = { numbers, neighborhood: 'Consolação' }
const nada = {
  ...numbers,
  interested: 0,
  interestedLastDay: 0,
  views: 0,
  barsInNeighborhood: 0,
  vsAverage: null
}

describe('números do jogo', () => {
  it('antes: quem vai, interesse com o de ontem e bairro', () => {
    expect(
      numerosDoJogo({
        ...base,
        state: 'upcoming',
        going: { going: 1, arrived: 0 }
      })
    ).toEqual([
      '1 vai',
      '38 se interessaram, 12 desde ontem',
      '1 outro bar de Consolação com ele'
    ])
  })

  it('ao vivo no Elite: quem vai, quem chegou e a primeira vez', () => {
    expect(
      numerosDoJogo({
        ...base,
        numbers: { ...numbers, firstTime: 5 },
        state: 'live',
        going: { going: 34, arrived: 12 }
      })
    ).toEqual([
      '34 vão',
      '12 chegaram com código',
      '5 vieram pela primeira vez',
      '1 outro bar de Consolação com ele'
    ])
  })

  it('depois: quem viu, interesse e a comparação com a média', () => {
    expect(numerosDoJogo({ ...base, state: 'past' })).toEqual([
      '96 viram o bar por ele',
      '38 se interessaram',
      '24% acima da sua média'
    ])
    expect(
      numerosDoJogo({
        ...base,
        numbers: { ...numbers, vsAverage: -8 },
        state: 'past'
      }).at(-1)
    ).toBe('8% abaixo da sua média')
  })

  it('zero e falta de número não aparecem', () => {
    for (const state of ['upcoming', 'live', 'past'] as const) {
      expect(
        numerosDoJogo({
          ...base,
          numbers: nada,
          state,
          going: { going: 0, arrived: 0 }
        })
      ).toEqual([])
      expect(numerosDoJogo({ ...base, numbers: undefined, state })).toEqual([])
    }
  })
})
