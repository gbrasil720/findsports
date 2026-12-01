import { describe, expect, it } from 'bun:test'
import { parseShareCardQuery } from '@findsports_oficial/db/share-card'

import { FONT_BASE64 } from './fonts.generated'
import { fitLines, fitSize, readFontMetrics, textWidth } from './metrics'

const anton = readFontMetrics(
  Uint8Array.from(atob(FONT_BASE64.anton), (c) => c.charCodeAt(0))
)

describe('cartão de compartilhar: o texto cabe', () => {
  it('nome longo diminui até caber na largura', () => {
    const text = 'X RED BULL BRAGANTINO'
    const size = fitSize(anton, text, 480, 104)
    expect(size).toBeLessThan(104)
    expect(textWidth(anton, text, size)).toBeLessThanOrEqual(480)
  })

  it('nome curto fica no tamanho máximo', () => {
    expect(fitSize(anton, 'BAHIA', 480, 84)).toBe(84)
  })

  it('a oferta de 140 letras quebra em até 3 linhas que cabem', () => {
    const offer =
      'NA COMPRA DE UM BALDE DE LONG NECK A SEGUNDA PORÇÃO DE FRITAS SAI DE GRAÇA VÁLIDO ATÉ O FIM DO SEGUNDO TEMPO DO JOGO DE HOJE NO BAR'
    const { size, lines } = fitLines(anton, offer, 444, {
      max: 40,
      min: 18,
      maxLines: 3
    })
    expect(lines.length).toBeLessThanOrEqual(3)
    for (const line of lines)
      expect(textWidth(anton, line, size)).toBeLessThanOrEqual(444)
  })
})

describe('escolhas do cartão pela URL', () => {
  it('valor fora da lista vira o padrão, e chamada só da lista', () => {
    const { options, format } = parseShareCardQuery(
      new URLSearchParams('e=x&k=promo&p=neon&f=comic&c=99&r=fan&fmt=gif')
    )
    expect(options).toMatchObject({
      kind: 'jogo',
      palette: 'noite',
      font: 'anton',
      call: 0,
      role: 'fan'
    })
    expect(format).toBe('feed')
  })
})
