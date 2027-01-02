import { describe, expect, it } from 'bun:test'
import { parseShareCardQuery } from '@findsports_oficial/db/share-card'

import { buildShareCard, type Node, type ShareCardData } from './card'
import { FONT_BASE64 } from './fonts.generated'
import {
  fitLines,
  fitSize,
  printable,
  readFontMetrics,
  textWidth
} from './metrics'

const read = (base64: string) =>
  readFontMetrics(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
const anton = read(FONT_BASE64.anton)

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

  it('as linhas não passam da altura, e o que sobra no piso vira reticências', () => {
    const text = 'GRANDE FINAL DO CAMPEONATO DOS AMIGOS DO BAR '.repeat(4)
    const short = fitLines(anton, text, 444, {
      max: 40,
      min: 10,
      maxLines: 4,
      height: 60
    })
    expect(short.lines.length * short.size).toBeLessThanOrEqual(60)

    const cut = fitLines(anton, text, 200, { max: 30, min: 20, maxLines: 2 })
    expect(cut.lines).toHaveLength(2)
    expect(cut.lines[1]).toEndWith('…')
    expect(textWidth(anton, cut.lines[1] ?? '', cut.size)).toBeLessThan(200)
  })
})

describe('o que as fontes do cartaz não têm', () => {
  it('todo nome do catálogo sai só com letra que elas desenham', async () => {
    const folder = `${import.meta.dir}/../../../../db/src/catalog/data`
    const names: string[] = []
    for await (const file of new Bun.Glob('*.json').scan(folder)) {
      const items = await Bun.file(`${folder}/${file}`).json()
      for (const { name } of items) names.push(name)
    }
    expect(names.length).toBeGreaterThan(1000)
    const text = [...new Set(names.map(printable).join(''))].join('')
    const letters = [...`${text}${text.toLocaleUpperCase('pt-BR')}`]
    for (const font of Object.values(FONT_BASE64)) {
      const { has } = read(font)
      expect(letters.filter((letter) => !has(letter))).toEqual([])
    }
  })

  it('acento de fora cai, emoji sai e o português fica inteiro', () => {
    expect(printable('Iga Świątek × Michał Oleksiejczuk')).toBe(
      'Iga Swiatek × Michal Oleksiejczuk'
    )
    expect(printable('🍺 Bar 🍺 do Zé ⚽️')).toBe('Bar do Zé')
    expect(printable('Açaí & Cia: “São João” – nº 1')).toBe(
      'Açaí & Cia: “São João” – nº 1'
    )
  })
})

describe('acento e cedilha', () => {
  const card: ShareCardData = {
    barName: 'Bar do Zé',
    neighborhood: 'Vila Madalena',
    address: 'Rua Aspicuelta, 1',
    photo: null,
    sides: ['Aliança', 'Bahia'],
    title: 'Aliança × Bahia',
    championship: 'Série C',
    when: 'Hoje · 21:30',
    whenLong: 'Hoje, às 21:30',
    onBigScreen: true,
    withSound: true,
    going: null,
    houseOffer: null
  }
  /** As margens da linha com este texto, na árvore do cartaz. */
  const room = (sides: [string, string], text: string) => {
    const metrics = { anton, archivo: anton, mono: anton }
    const { node } = buildShareCard(
      { ...card, sides },
      {
        role: 'bar',
        kind: 'jogo',
        palette: 'noite',
        font: 'anton',
        call: 0,
        showGoing: false,
        photoId: null
      },
      'feed',
      metrics
    )
    const find = (at: Node | string): Record<string, number> | null => {
      if (typeof at === 'string') return null
      const kids = [at.props.children].flat() as (Node | string)[]
      if (kids.includes(text)) return at.props.style as Record<string, number>
      for (const kid of kids) {
        const hit = kid && find(kid)
        if (hit) return hit
      }
      return null
    }
    const style = find(node)
    return [Number(style?.marginTop) > 0, Number(style?.marginBottom) > 0]
  }

  it('a linha que os tem ganha folga, e só ela', () => {
    expect(room(['Aliança', 'Bahia'], 'ALIANÇA')).toEqual([false, true])
    expect(room(['São Paulo', 'Bahia'], 'SÃO PAULO')).toEqual([true, false])
    expect(room(['São Paulo', 'Bahia'], 'BAHIA')).toEqual([false, false])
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
