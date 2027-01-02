/// <reference path="./qr-js.d.ts" />
import { BAR_REF_LENGTH } from '@findsports_oficial/db/bar-slug'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay
} from '@findsports_oficial/db/event-window'
import qr from 'qr.js'

import type { Bolacha } from '../bolacha'
import {
  ACID,
  type CardMetrics,
  type Child,
  el,
  INK,
  img,
  LIVE,
  markRoom,
  type Node,
  type Style,
  up
} from './card'
import { coasterSvg, crowdSvg, shirtColor, svgSrc } from './crowd'
import { fitLines, fitSize, printable } from './metrics'

/*
 * O cartaz da semana do bar: os jogos que ele vai passar, cada um com a sua
 * bolacha, a torcida e o QR da página. Sem jogo marcado vira o cartaz
 * permanente ("Aqui passa jogo"). Mesmo formato de nó do cartão de um jogo
 * (`card.ts`): o satori faz a imagem, o painel desenha na página
 * (`painel/cartaz.tsx`). Medidas em px na metade do tamanho final.
 */

export type WeekGame = {
  startsAt: Date
  title: string
  championship: string
  bolacha: Bolacha
}

export type WeekPosterData = {
  barName: string
  /** Endereço inteiro, que vai no QR. */
  url: string
  games: WeekGame[]
}

/** Hoje e os seis dias seguintes, de Brasília. */
export const WEEK_DAYS = 7

/**
 * O endereço do QR: só o prefixo do bar, que `parseBarRef` aceita e leva ao
 * canônico. Curto, o QR fica com quadrados grandes e lê de longe.
 */
export const posterUrl = (origin: string, barId: string) =>
  new URL(`/bar/${barId.slice(0, BAR_REF_LENGTH)}`, origin).toString()

export type WeekPosterFormat = 'story' | 'feed' | 'og'

const SOFT = '#66655f'
const SHORT_DAY = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const MONTH = [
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
/** Acima disso o cartaz diz quantos ficaram de fora. */
const MAX_GAMES = 12

const TIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: BRASILIA_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit'
})

/** "Sáb 18:30". */
export function shortWhen(startsAt: Date) {
  const day = new Date(`${brasiliaDay(startsAt)}T12:00:00Z`).getUTCDay()
  return `${SHORT_DAY[day]} ${TIME.format(startsAt)}`
}

/** "Jogos da semana, 3 a 8 de novembro". */
export function weekTitle(games: readonly { startsAt: Date }[]) {
  if (games.length < 2) return 'Tem jogo aqui'
  const days = games.map((game) => brasiliaDay(game.startsAt)).sort()
  const read = (day = '') => {
    const [, month, date] = day.split('-').map(Number)
    return { date: date ?? 1, month: MONTH[(month ?? 1) - 1] }
  }
  const first = read(days[0])
  const last = read(days.at(-1))
  if (days[0] === days.at(-1)) return `Jogos de ${first.date} de ${first.month}`
  return first.month === last.month
    ? `Jogos da semana, ${first.date} a ${last.date} de ${last.month}`
    : `Jogos da semana, ${first.date} de ${first.month} a ${last.date} de ${last.month}`
}

/** As iniciais do campeonato, para o jogo sem cor de time. */
export function initialsOf(text: string) {
  const words = text.split(/\s+/).filter((word) => /^[\p{Lu}\d]/u.test(word))
  return (words.length ? words : [text])
    .slice(0, 3)
    .map((word) => word.charAt(0))
    .join('')
    .toLocaleUpperCase('pt-BR')
}

function coaster(game: WeekGame, size: number): Node {
  if (game.bolacha)
    return img(svgSrc(coasterSvg(game.bolacha)), {
      width: size,
      height: size,
      flexShrink: 0
    })
  return el(
    'div',
    {
      width: size,
      height: size,
      borderRadius: size,
      flexShrink: 0,
      background: INK,
      color: ACID,
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'Anton',
      fontSize: size * 0.32
    },
    initialsOf(game.championship)
  )
}

/** O caminho dos quadrados do QR, com nível Q de correção (3 na conta da biblioteca). */
function qrImage(url: string, size: number) {
  const { modules } = qr(url, { errorCorrectLevel: 3 })
  let path = ''
  for (const [y, row] of modules.entries()) {
    for (const [x, on] of row.entries()) if (on) path += `M${x} ${y}h1v1h-1z`
  }
  const n = modules.length
  return img(
    svgSrc(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${n * 8}" height="${n * 8}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${path}" fill="${INK}"/></svg>`
    ),
    { width: size, height: size, flexShrink: 0 }
  )
}

/** Quanto o morro entra por baixo do rodapé, que é da mesma cor. */
const UNDER = 8

/**
 * O morro acid em que a torcida pisa. Ele passa por baixo do rodapé: no cartaz
 * pequeno da tela a emenda cai no meio de um pixel, e a torcida aparecia nela
 * como um risco.
 */
function hill(width: number, height: number) {
  const full = height + UNDER
  return img(
    svgSrc(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${full}" viewBox="0 0 ${width} ${full}"><path d="M0 ${full}V${height * 0.8}Q${width / 2} ${-height * 0.6} ${width} ${height * 0.8}V${full}z" fill="${ACID}"/></svg>`
    ),
    { width, height: full, flexShrink: 0, marginBottom: -UNDER }
  )
}

/** O nome do bar, em uma ou duas linhas, e a altura que ele ocupa. */
function nameBlock(name: { size: number; lines: string[] }) {
  const { size } = name
  const lineHeight = 1.1
  let height = 0
  const nodes = name.lines.map((line) => {
    const room = markRoom('anton', line, size, lineHeight)
    height += size * lineHeight + room.marginTop + room.marginBottom
    return el(
      'div',
      { fontFamily: 'Anton', fontSize: size, lineHeight, ...room },
      line
    )
  })
  return { nodes, height }
}

function wordmark(size: number) {
  return el(
    'div',
    { fontFamily: 'Anton', fontSize: size, lineHeight: 1, color: INK },
    'ONSIDE',
    el('div', { color: LIVE }, '.')
  )
}

export function buildWeekPoster(
  data: WeekPosterData,
  format: WeekPosterFormat,
  m: CardMetrics
): { width: number; height: number; node: Node } {
  const barName = up(printable(data.barName))
  const games = data.games.slice(0, MAX_GAMES).map((game) => ({
    ...game,
    title: printable(game.title),
    championship: printable(game.championship)
  }))
  const more = data.games.length - games.length
  const n = games.length
  const og = format === 'og'
  const story = format === 'story'
  const W = og ? 600 : 540
  const H = og ? 315 : story ? 960 : 675
  const u = W / 100
  const shirts = [
    ...new Set(
      games.flatMap(({ bolacha }) =>
        bolacha && 'sides' in bolacha ? bolacha.sides.map(shirtColor) : []
      )
    )
  ]
  const subtitle = n
    ? more > 0
      ? `${weekTitle(data.games)}, ${data.games.length} jogos`
      : weekTitle(data.games)
    : 'Veja o que vai passar'
  const root: Style = {
    width: W,
    height: H,
    flexDirection: 'column',
    background: '#ffffff',
    color: INK,
    fontFamily: 'Archivo',
    fontWeight: 400
  }

  if (og) {
    const shown = games.slice(0, 6)
    const size = Math.min(104, (W - 64 - (shown.length - 1) * 12) / 6)
    const name = nameBlock(
      fitLines(m.anton, barName, W - 64, {
        max: 58,
        min: 26,
        maxLines: 2,
        height: 76
      })
    )
    return {
      width: W,
      height: H,
      node: el(
        'div',
        root,
        el(
          'div',
          {
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            flexGrow: 1
          },
          ...name.nodes,
          el('div', { fontSize: 19, color: SOFT, marginTop: 4 }, subtitle),
          shown.length > 0 &&
            el(
              'div',
              { gap: 12, marginTop: 18 },
              ...shown.map((game) => coaster(game, size))
            )
        ),
        hill(W, 22),
        el(
          'div',
          {
            background: ACID,
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '4px 32px 16px'
          },
          el(
            'div',
            { fontWeight: 600, fontSize: 18 },
            'Veja os jogos e marque que vai.'
          ),
          wordmark(24)
        )
      )
    }
  }

  const pad = 7 * u
  const inner = W - pad * 2
  const name = nameBlock(
    fitLines(m.anton, barName, inner, {
      max: (story ? 11.5 : 10) * u,
      min: 24,
      maxLines: 2
    })
  )
  const headPad = story ? [6.5 * u, 4.5 * u] : [4.5 * u, 3 * u]
  // Semana que vira o mês tem legenda comprida: a letra cede, a linha não.
  const subSize = fitSize(m.archivo, subtitle, inner, 4.1 * u, { min: 12 })
  const headH =
    (headPad[0] ?? 0) + (headPad[1] ?? 0) + name.height + subSize * 1.35

  const qrSize = (story ? 15 : 11) * u
  const footH = qrSize + 2.4 * u + (story ? 6 : 4) * u
  const hillH = 4.5 * u
  // No feed não sobra altura para a torcida.
  const people =
    story &&
    crowdSvg({
      seats: n && n < 4 ? 24 : 13,
      rows: n && n < 4 ? 2 : 1,
      present: 24,
      width: 300,
      shirts: shirts.length
        ? shirts
        : ['#c8102e', '#003da5', '#006437', '#febe10'],
      hill: 7,
      shift: 7,
      headroom: 30,
      ink: INK,
      paper: '#ffffff',
      empty: '#e4dfd3',
      back: '#595954'
    })
  const crowdH = people ? ((people.height - 30) * W) / 300 : 0
  const bodyH = H - headH - footH - hillH - crowdH - 3 * u

  let body: Child[]
  if (n === 0) {
    const size = (story ? 17 : 12) * u
    const code = (story ? 40 : 30) * u
    body = [
      el(
        'div',
        {
          flexDirection: 'column',
          alignItems: 'center',
          gap: (story ? 5 : 3) * u
        },
        el(
          'div',
          {
            flexDirection: 'column',
            alignItems: 'center',
            fontFamily: 'Anton',
            fontSize: size,
            lineHeight: 1.1
          },
          el('div', {}, 'AQUI'),
          el('div', {}, 'PASSA JOGO')
        ),
        qrImage(data.url, code)
      )
    ]
  } else if (n === 1) {
    const [game] = games as [WeekGame]
    const size = Math.min(52 * u, bodyH - 34 * u)
    // Duas linhas grandes ou, no texto livre comprido, quatro menores.
    const title = fitLines(m.anton, up(game.title), inner, {
      max: 8 * u,
      min: 14,
      maxLines: 4,
      height: 16 * u
    })
    body = [
      coaster(game, size),
      el(
        'div',
        {
          flexDirection: 'column',
          alignItems: 'center',
          marginTop: 4 * u
        },
        el(
          'div',
          { fontWeight: 600, fontSize: 5 * u, color: SOFT },
          shortWhen(game.startsAt)
        ),
        ...title.lines.map((line) =>
          el(
            'div',
            { fontFamily: 'Anton', fontSize: title.size, lineHeight: 1.16 },
            line
          )
        )
      )
    ]
  } else {
    const columns = n > (story ? 8 : 6) ? 2 : 1
    const rows = Math.ceil(n / columns)
    const gap = (columns === 2 ? 1.6 : n < 4 ? 4 : story ? 2.4 : 1.6) * u
    const rowH = Math.min(
      (columns === 2 ? (story ? 14 : 11) : n < 4 ? 22 : 17.5) * u,
      (bodyH - gap * (rows - 1)) / rows
    )
    const side = columns === 2 ? 5 * u : pad
    const between = 3 * u
    const cell = (W - side * 2 - between * (columns - 1)) / columns
    const space = columns === 2 ? 2 * u : 4.2 * u
    const room = cell - rowH - space
    const max = rowH * 0.37
    // Numa linha enquanto a letra não ficar miúda; senão, em duas.
    const titles = games.map((game) => {
      const text = up(game.title)
      const size = fitSize(m.anton, text, room, max, { min: 1 })
      return size >= max * 0.62
        ? { size, lines: [text] }
        : fitLines(m.anton, text, room, {
            max: Math.floor(rowH * 0.31),
            min: 11,
            maxLines: 2
          })
    })
    // Os de uma linha saem todos do mesmo tamanho.
    const same = Math.min(
      ...titles.map((title) => (title.lines.length > 1 ? max : title.size))
    )
    const cells = games.map((game, i) => {
      const { lines, size } = titles[i] as (typeof titles)[number]
      return el(
        'div',
        { width: cell, height: rowH, alignItems: 'center', gap: space },
        coaster(game, rowH),
        el(
          'div',
          { flexDirection: 'column' },
          el(
            'div',
            {
              fontWeight: 600,
              fontSize: Math.max(12, rowH * 0.22),
              lineHeight: 1.25,
              color: SOFT
            },
            shortWhen(game.startsAt)
          ),
          ...lines.map((line) =>
            el(
              'div',
              {
                fontFamily: 'Anton',
                fontSize: lines.length > 1 ? size : same,
                lineHeight: 1.16,
                whiteSpace: 'nowrap'
              },
              line
            )
          )
        )
      )
    })
    body = [
      el(
        'div',
        {
          flexWrap: 'wrap',
          width: W - side * 2,
          columnGap: between,
          rowGap: gap
        },
        ...cells
      )
    ]
  }

  return {
    width: W,
    height: H,
    node: el(
      'div',
      root,
      el(
        'div',
        {
          flexDirection: 'column',
          alignItems: 'center',
          padding: `${headPad[0]}px ${pad}px ${headPad[1]}px`
        },
        ...name.nodes,
        n > 0 &&
          el(
            'div',
            { fontSize: subSize, lineHeight: 1.35, color: SOFT },
            subtitle
          )
      ),
      el(
        'div',
        {
          flexGrow: 1,
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center'
        },
        ...body
      ),
      people &&
        img(svgSrc(people.svg), {
          width: W,
          height: (people.height * W) / 300,
          marginTop: (-30 * W) / 300,
          flexShrink: 0
        }),
      el(
        'div',
        { height: hillH, marginTop: story ? -hillH : 3 * u },
        hill(W, hillH)
      ),
      el(
        'div',
        {
          background: ACID,
          alignItems: 'center',
          gap: 3.6 * u,
          padding: `${2.4 * u}px ${6.5 * u}px ${(story ? 6 : 4) * u}px`
        },
        n > 0 && qrImage(data.url, qrSize),
        el(
          'div',
          {
            flexDirection: 'column',
            fontSize: 4 * u,
            lineHeight: 1.3,
            flexGrow: 1
          },
          el('div', { fontWeight: 600 }, 'Aponte a câmera'),
          n > 0 ? 'e marque que vai.' : 'e veja o que vai passar.'
        ),
        wordmark(5.6 * u)
      )
    )
  }
}
