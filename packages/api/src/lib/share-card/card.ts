import {
  SHARE_CARD_CALLS,
  type ShareCardFont,
  type ShareCardFormat,
  type ShareCardOptions,
  validShareCalls
} from '@findsports_oficial/db/share-card'

import { type FontMetrics, fitLines, fitSize, printable } from './metrics'

/*
 * O desenho do cartão de compartilhar (canvas "Compartilhar jogo", no molde do
 * post da final da Libertadores no Instagram): telão de LED com a foto do bar,
 * kicker acid, os times em Anton com o "X" acid, a faixa acid com a chamada e
 * o cartão do bar. Medidas em px na metade do tamanho final (540 de largura);
 * o resvg desenha em 1080.
 */

export type ShareCardData = {
  barName: string
  neighborhood: string
  address: string
  /** Foto já em `data:` (o satori não busca na rede); `null` sem foto. */
  photo: string | null
  /** Os dois lados quando o jogo é confronto; senão o título vai inteiro. */
  sides: [string, string] | null
  title: string
  championship: string
  /** "Hoje · 21:30", "Amanhã · 16:00", "Sáb 28/11 · 17:00". */
  when: string
  /** "Hoje, às 21:30". */
  whenLong: string
  onBigScreen: boolean
  withSound: boolean
  /** Quantos vão, só no Elite; `null` abaixo do piso de quem lê (`data.ts`). */
  going: number | null
  /** A oferta deste jogo, só no Elite. */
  houseOffer: string | null
}

export type CardMetrics = Record<'anton' | 'archivo' | 'mono', FontMetrics>

export type Style = Record<string, string | number>
export type Node = { type: string; props: Record<string, unknown> }
export type Child = Node | string | null | false

export function el(type: string, style: Style, ...children: Child[]): Node {
  const kids = children.filter((c): c is Node | string => !!c)
  return {
    type,
    props: {
      style: type === 'div' ? { display: 'flex', ...style } : style,
      children: kids.length === 1 ? kids[0] : kids
    }
  }
}

export function img(src: string, style: Style): Node {
  return { type: 'img', props: { src, style } }
}

export const INK = '#12120f'
const PAPER = '#f1eee6'
export const ACID = '#c9f135'
const ACID_DROP = '#7f9a12'
export const LIVE = '#e8320c'

const PALETTES = {
  noite: {
    bg: INK,
    veil: 'rgba(18,18,15,0)',
    veilHalf: 'rgba(18,18,15,.55)',
    fg: PAPER,
    soft: '#c9c7c0',
    muted: '#aaa9a4',
    kicker: ACID,
    x: ACID,
    pillBg: 'rgba(28,28,24,.85)',
    pillLine: 'rgba(241,238,230,.22)',
    cardBg: '#1c1c18',
    cardLine: 'rgba(241,238,230,.1)',
    ledOpacity: 0.55
  },
  dia: {
    bg: PAPER,
    veil: 'rgba(241,238,230,0)',
    veilHalf: 'rgba(241,238,230,.6)',
    fg: INK,
    soft: '#3a3a35',
    muted: '#55554f',
    kicker: '#5b6d0c',
    x: LIVE,
    pillBg: '#faf8f3',
    pillLine: 'rgba(18,18,15,.14)',
    cardBg: '#faf8f3',
    cardLine: '#d9d4c8',
    ledOpacity: 0.14
  },
  foto: {
    bg: INK,
    veil: 'rgba(18,18,15,0)',
    veilHalf: 'rgba(18,18,15,.55)',
    fg: PAPER,
    soft: '#dedbd4',
    muted: '#c9c7c0',
    kicker: ACID,
    x: ACID,
    pillBg: 'rgba(18,18,15,.6)',
    pillLine: 'rgba(241,238,230,.3)',
    cardBg: 'rgba(28,28,24,.92)',
    cardLine: 'rgba(241,238,230,.14)',
    ledOpacity: 0
  }
}

const FACE: Record<ShareCardFont, Style> = {
  anton: { fontFamily: 'Anton', fontWeight: 400 },
  archivo: { fontFamily: 'Archivo', fontWeight: 700 },
  mono: { fontFamily: 'Geist Mono', fontWeight: 600 }
}
/** O `letterSpacing` de `FACE` em em, para a conta de largura. */
const FACE_SPACING: Record<ShareCardFont, number> = {
  anton: -0.005,
  archivo: -0.035,
  mono: -0.05
}
const LINE: Record<ShareCardFont, number> = {
  anton: 0.92,
  archivo: 0.95,
  mono: 1
}

/**
 * Até onde a maiúscula acentuada sobe e a cedilha desce da linha de base, e a
 * subida menos a descida da fonte. Em em, medidos nos arquivos das fontes.
 */
const MARKS: Record<
  ShareCardFont,
  { top: number; bottom: number; middle: number }
> = {
  anton: { top: 1.1, bottom: 0.31, middle: 0.847 },
  archivo: { top: 0.876, bottom: 0.188, middle: 0.668 },
  mono: { top: 0.917, bottom: 0.228, middle: 0.71 }
}

/**
 * A altura de linha do cartaz é justa, e o acento e a cedilha passam dela: a
 * linha que os tem ganha a diferença, senão o "Ã" de SÃO PAULO encosta na
 * linha de cima e o "Ç" na de baixo.
 */
export function markRoom(
  font: ShareCardFont,
  line: string,
  size: number,
  lineHeight = LINE[font]
) {
  const letters = line.normalize('NFD')
  const { top, bottom, middle } = MARKS[font]
  return {
    marginTop: /[\u0300-\u030a]/.test(letters)
      ? Math.max(0, top - (middle + lineHeight) / 2) * size
      : 0,
    marginBottom: letters.includes('\u0327')
      ? Math.max(0, bottom - (lineHeight - middle) / 2) * size
      : 0
  }
}

/** Uma linha na letra escolhida: um time, o nome do bar. */
const bigLine = (font: ShareCardFont, line: string, size: number): Style => ({
  ...FACE[font],
  fontSize: size,
  letterSpacing: FACE_SPACING[font] * size,
  lineHeight: LINE[font],
  ...markRoom(font, line, size)
})

/**
 * Jogo que não é confronto leva o texto livre do bar, de até 200 letras:
 * numa linha enquanto a letra não cai da metade; daí em diante em até quatro,
 * que juntas têm a altura dos dois times.
 */
function fitTitle(
  metrics: FontMetrics,
  text: string,
  width: number,
  max: number,
  letterSpacing = 0
) {
  const size = fitSize(metrics, text, width, max, { letterSpacing })
  return size >= max / 2
    ? { size, lines: [text] }
    : fitLines(metrics, text, width, {
        max: Math.floor(max / 2),
        min: 10,
        maxLines: 4
      })
}

export const up = (text: string) => text.toLocaleUpperCase('pt-BR')

function logo(fg: string, size = 25) {
  return el(
    'div',
    { alignItems: 'center', gap: 8 },
    {
      type: 'svg',
      props: {
        width: size - 1,
        height: size - 1,
        viewBox: '0 0 30 30',
        children: [
          {
            type: 'circle',
            props: {
              cx: 14,
              cy: 14,
              r: 10.5,
              fill: 'none',
              stroke: fg,
              'stroke-width': 4.4
            }
          },
          {
            type: 'circle',
            props: { cx: 22.4, cy: 22.6, r: 4.6, fill: LIVE }
          }
        ]
      }
    },
    el(
      'div',
      { alignItems: 'flex-end' },
      el(
        'div',
        { fontFamily: 'Anton', fontSize: size, lineHeight: 1, color: fg },
        'ONSIDE'
      ),
      el('div', {
        width: size / 5,
        height: size / 5,
        background: LIVE,
        marginLeft: 2,
        marginBottom: 3
      })
    )
  )
}

function whenPill(
  text: string,
  palette: (typeof PALETTES)['noite'],
  size = 13
) {
  return el(
    'div',
    {
      alignItems: 'center',
      gap: 8,
      fontFamily: 'Geist Mono',
      fontWeight: 600,
      fontSize: size,
      color: palette.fg,
      padding: `${size * 0.7}px ${size * 1.15}px`,
      borderRadius: 999,
      background: palette.pillBg,
      border: `1.5px solid ${palette.pillLine}`
    },
    el('div', { width: 8, height: 8, borderRadius: 8, background: LIVE }),
    text
  )
}

/** O fundo: telão de LED com a foto (noite e dia) ou a foto com véu. */
function background(
  data: ShareCardData,
  palette: (typeof PALETTES)['noite'],
  usePhoto: 'led' | 'full' | 'none',
  size: { width: number; height: number; tall: boolean }
): Child[] {
  if (!data.photo || usePhoto === 'none') return []
  if (usePhoto === 'full') {
    return [
      img(data.photo, {
        position: 'absolute',
        left: 0,
        top: 0,
        width: '100%',
        height: '100%',
        objectFit: 'cover'
      }),
      el('div', {
        position: 'absolute',
        left: 0,
        top: 0,
        width: '100%',
        height: '100%',
        backgroundImage:
          'linear-gradient(180deg, rgba(18,18,15,.78) 0%, rgba(18,18,15,.6) 30%, rgba(18,18,15,.9) 58%, #12120f 100%)'
      })
    ]
  }
  // O telão ocupa o canto de cima à direita, como no post; na prévia do
  // link (baixa e larga), a altura toda.
  const boxW = Math.round(size.width * 0.85)
  const boxH = Math.round(size.height * (size.tall ? 0.62 : 1))
  const box: Style = {
    position: 'absolute',
    left: size.width - boxW + Math.round(size.width * 0.1),
    top: 0,
    width: boxW,
    height: boxH
  }
  return [
    img(data.photo, {
      ...box,
      objectFit: 'cover',
      opacity: palette.ledOpacity
    }),
    img(ledMask(palette.bg, boxW, boxH), box),
    el('div', {
      position: 'absolute',
      left: 0,
      top: 0,
      width: '100%',
      height: '100%',
      backgroundImage: `linear-gradient(90deg, ${palette.bg} 8%, ${palette.veilHalf} 45%, ${palette.veil} 100%)`
    }),
    el('div', {
      position: 'absolute',
      left: 0,
      top: 0,
      width: '100%',
      height: '100%',
      backgroundImage: `linear-gradient(180deg, ${palette.veil} 0%, ${palette.veil} 30%, ${palette.bg} 62%)`
    })
  ]
}

/**
 * A grade do telão de LED: a cor do fundo com um furo redondo a cada 6 px, por
 * cima da foto. Em SVG porque o gradiente radial repetido do satori sai liso.
 */
function ledMask(color: string, width: number, height: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><pattern id="p" width="6" height="6" patternUnits="userSpaceOnUse"><path fill-rule="evenodd" fill="${color}" d="M0 0h6v6H0z M3 0.9a2.1 2.1 0 1 0 0.001 0z"/></pattern></defs><rect width="${width}" height="${height}" fill="url(#p)"/></svg>`
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

/** Os dois times, um por linha, ou o título livre, no maior tamanho que cabe. */
function titleLines(
  data: ShareCardData,
  font: ShareCardFont,
  m: CardMetrics,
  palette: (typeof PALETTES)['noite'],
  width: number,
  max: number
) {
  const letterSpacing = FACE_SPACING[font]
  if (!data.sides) {
    const title = up(data.title)
    const { size, lines } = fitTitle(m[font], title, width, max, letterSpacing)
    return lines.map((line) =>
      el('div', { ...bigLine(font, line, size), color: palette.fg }, line)
    )
  }
  const home = up(data.sides[0])
  const away = up(data.sides[1])
  const size = Math.min(
    ...[home, `X ${away}`].map((line) =>
      fitSize(m[font], line, width, max, { letterSpacing })
    )
  )
  return [
    el('div', { ...bigLine(font, home, size), color: palette.fg }, home),
    el(
      'div',
      { ...bigLine(font, away, size), color: palette.fg },
      el('div', { color: palette.x, marginRight: size * 0.22 }, 'X'),
      away
    )
  ]
}

function goingText(going: number | null) {
  if (going === null || going < 1) return null
  return going === 1 ? '1 VAI' : `${going} VÃO`
}

export function buildShareCard(
  raw: ShareCardData,
  options: ShareCardOptions,
  format: ShareCardFormat,
  m: CardMetrics
) {
  const data: ShareCardData = {
    ...raw,
    barName: printable(raw.barName),
    neighborhood: printable(raw.neighborhood),
    address: printable(raw.address),
    sides: raw.sides && [printable(raw.sides[0]), printable(raw.sides[1])],
    title: printable(raw.title),
    championship: printable(raw.championship),
    houseOffer: raw.houseOffer && printable(raw.houseOffer)
  }
  const palette = PALETTES[options.palette]
  const spacing = FACE_SPACING[options.font]
  const titleMetrics = m[options.font]
  const fan = options.role === 'fan'
  // Oferta sem oferta (o bar saiu do Elite, o jogo desligou a oferta) vira o
  // cartão do jogo: a imagem nunca promete o que o bar não dá.
  const kind =
    options.kind === 'oferta' && !data.houseOffer ? 'jogo' : options.kind
  const going = options.showGoing ? goingText(data.going) : null
  const when = fan ? `Eu vou · ${data.when}` : data.when
  const kicker = up(data.championship)

  if (format === 'og') {
    const W = 600
    const H = 315
    const inner = W - 56
    return {
      width: W,
      height: H,
      node: el(
        'div',
        {
          width: W,
          height: H,
          position: 'relative',
          background: palette.bg,
          color: palette.fg,
          fontFamily: 'Archivo'
        },
        ...background(
          data,
          palette,
          options.palette === 'foto' ? 'full' : 'led',
          { width: W, height: H, tall: false }
        ),
        el(
          'div',
          {
            position: 'relative',
            width: '100%',
            height: '100%',
            padding: '24px 28px',
            flexDirection: 'column',
            justifyContent: 'space-between'
          },
          el(
            'div',
            { justifyContent: 'space-between', alignItems: 'center' },
            logo(palette.fg, 21),
            whenPill(when, palette, 12)
          ),
          el(
            'div',
            { flexDirection: 'column', gap: 6 },
            el(
              'div',
              {
                fontFamily: 'Geist Mono',
                fontWeight: 600,
                fontSize: fitSize(m.mono, kicker, inner, 12, {
                  letterSpacing: 0.12,
                  min: 8
                }),
                letterSpacing: 1.4,
                color: palette.kicker
              },
              kicker
            ),
            ...titleLines(data, options.font, m, palette, inner, 64)
          ),
          el(
            'div',
            { alignItems: 'center', gap: 10 },
            data.photo
              ? img(data.photo, {
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  objectFit: 'cover'
                })
              : null,
            el(
              'div',
              { fontWeight: 700, fontSize: 15, color: palette.fg },
              data.barName
            ),
            el(
              'div',
              {
                fontFamily: 'Geist Mono',
                fontWeight: 600,
                fontSize: 11.5,
                color: palette.muted
              },
              up(data.neighborhood)
            )
          )
        )
      )
    }
  }

  const story = format === 'story'
  const W = 540
  const H = story ? 960 : 675
  const pad = 30
  const inner = W - pad * 2

  // Chamada que deixou de valer (o jogo mudou de dia, o bar não tem telão)
  // vira a primeira que vale.
  const valid = validShareCalls(options.role, data)
  const call =
    SHARE_CARD_CALLS[options.role][
      valid.includes(options.call) ? options.call : (valid[0] ?? 0)
    ] ?? ''
  const isOffer = kind === 'oferta'
  // A oferta pode ter até 140 letras (HOUSE_OFFER_MAX_LENGTH): quebra em
  // linhas, no maior tamanho em que cabe.
  const headline = isOffer
    ? fitLines(m.anton, up(data.houseOffer ?? ''), inner - 36, {
        max: 40,
        min: 18,
        maxLines: story ? 4 : 3,
        // No feed, três linhas grandes empurram os times para cima do topo.
        height: story ? 160 : 84
      })
    : {
        size: fitSize(m.anton, up(call), inner - 36 - 110, 30, {
          letterSpacing: -0.005
        }),
        lines: [up(call)]
      }
  const calloutSub = isOffer
    ? 'Marque “Vou assistir aqui” na Onside e mostre o código no balcão.'
    : fan
      ? 'Marque que vai também, na Onside.'
      : 'Marque presença na Onside e avise o bar que você vai.'

  const callout = el(
    'div',
    {
      borderRadius: 18,
      background: ACID,
      color: INK,
      boxShadow: `0 5px 0 ${ACID_DROP}`,
      padding: '16px 18px',
      gap: 14,
      flexDirection: isOffer ? 'column' : 'row',
      alignItems: isOffer ? 'flex-start' : 'center'
    },
    el(
      'div',
      { flexDirection: 'column', gap: 5, flexGrow: 1, flexShrink: 1 },
      isOffer
        ? el(
            'div',
            {
              fontFamily: 'Geist Mono',
              fontWeight: 600,
              fontSize: 11,
              letterSpacing: 1.3
            },
            'OFERTA DA CASA · SÓ PELA ONSIDE'
          )
        : null,
      ...headline.lines.map((line) =>
        el(
          'div',
          {
            fontFamily: 'Anton',
            fontSize: headline.size,
            lineHeight: 0.98,
            whiteSpace: 'nowrap',
            ...markRoom('anton', line, headline.size, 0.98)
          },
          line
        )
      ),
      el('div', { fontSize: 12.5, lineHeight: 1.35 }, calloutSub)
    ),
    el(
      'div',
      {
        background: INK,
        color: PAPER,
        borderRadius: 999,
        padding: '11px 16px',
        fontWeight: 700,
        fontSize: 13.5,
        boxShadow: '0 3px 0 #000',
        flexShrink: 0
      },
      'onside.sh'
    )
  )

  const header = el(
    'div',
    { justifyContent: 'space-between', alignItems: 'center' },
    logo(palette.fg),
    whenPill(when, palette)
  )

  const kickerSize = fitSize(m.mono, kicker, inner, 14, {
    letterSpacing: 0.12,
    min: 8
  })
  const kickerNode = (text: string) =>
    el(
      'div',
      {
        fontFamily: 'Geist Mono',
        fontWeight: 600,
        fontSize: fitSize(m.mono, text, inner, 14, {
          letterSpacing: 0.12,
          min: 8
        }),
        letterSpacing: 1.6,
        color: palette.kicker
      },
      text
    )

  if (kind === 'bar') {
    const name = up(data.barName)
    const nameSize = fitSize(titleMetrics, name, inner, story ? 96 : 72, {
      letterSpacing: spacing
    })
    const game = fitTitle(
      m.anton,
      up(data.sides ? data.sides.join(' X ') : data.title),
      inner,
      30
    )
    return {
      width: W,
      height: H,
      node: el(
        'div',
        {
          width: W,
          height: H,
          background: palette.bg,
          color: palette.fg,
          fontFamily: 'Archivo',
          padding: pad,
          flexDirection: 'column',
          gap: story ? 22 : 18
        },
        header,
        data.photo
          ? el(
              'div',
              {
                position: 'relative',
                height: story ? 420 : 250,
                borderRadius: 22,
                overflow: 'hidden'
              },
              img(data.photo, {
                position: 'absolute',
                left: 0,
                top: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover'
              }),
              el(
                'div',
                {
                  position: 'absolute',
                  left: 14,
                  bottom: 14,
                  alignItems: 'center',
                  gap: 7,
                  background: LIVE,
                  color: INK,
                  borderRadius: 6,
                  padding: '6px 9px',
                  fontFamily: 'Geist Mono',
                  fontWeight: 600,
                  fontSize: 12,
                  letterSpacing: 1
                },
                el('div', {
                  width: 7,
                  height: 7,
                  borderRadius: 7,
                  background: INK
                }),
                'O JOGO É AQUI'
              )
            )
          : null,
        el(
          'div',
          {
            flexGrow: 1,
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 6
          },
          kickerNode(up(data.neighborhood)),
          el(
            'div',
            { ...bigLine(options.font, name, nameSize), color: palette.fg },
            name
          ),
          el(
            'div',
            { flexDirection: 'column' },
            ...game.lines.map((line) =>
              el(
                'div',
                {
                  fontFamily: 'Anton',
                  fontSize: game.size,
                  lineHeight: 1,
                  color: palette.soft,
                  ...markRoom('anton', line, game.size, 1)
                },
                line
              )
            )
          )
        ),
        callout
      )
    }
  }

  // Jogo e oferta: o molde do post.
  const teamMax = story ? 104 : isOffer ? 60 : 84
  const where = data.onBigScreen ? 'no telão do' : 'no'
  const dateLine = fan
    ? `${data.whenLong}, no ${data.barName}.`
    : `${data.whenLong}. Assista ${where} ${data.barName}.`

  const photoW = story ? inner - 18 : 150
  const barTextW = story ? inner - 30 : inner - 18 - photoW - 22
  const barName = up(data.barName)
  const barNameSize = fitSize(
    titleMetrics,
    barName,
    barTextW,
    story ? 40 : 34,
    { letterSpacing: spacing }
  )

  const barCard = el(
    'div',
    {
      borderRadius: 20,
      padding: 9,
      gap: 12,
      background: palette.cardBg,
      border: `1px solid ${palette.cardLine}`,
      flexDirection: story ? 'column' : 'row'
    },
    data.photo
      ? img(data.photo, {
          width: photoW,
          height: story ? 190 : 112,
          borderRadius: 13,
          objectFit: 'cover'
        })
      : null,
    el(
      'div',
      {
        flexDirection: 'column',
        justifyContent: 'flex-end',
        gap: 3,
        padding: '4px 6px 6px 4px',
        flexGrow: 1,
        flexShrink: 1
      },
      el(
        'div',
        {
          fontFamily: 'Geist Mono',
          fontWeight: 600,
          fontSize: 11,
          letterSpacing: 1.1,
          color: palette.kicker
        },
        up(data.neighborhood)
      ),
      el(
        'div',
        { ...bigLine(options.font, barName, barNameSize), color: palette.fg },
        barName
      ),
      el(
        'div',
        {
          fontSize: 12.5,
          color: palette.muted,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          maxWidth: barTextW
        },
        data.address
      ),
      going
        ? el(
            'div',
            {
              fontFamily: 'Geist Mono',
              fontWeight: 600,
              fontSize: 11.5,
              marginTop: 4,
              color: palette.fg
            },
            going
          )
        : null
    )
  )

  return {
    width: W,
    height: H,
    node: el(
      'div',
      {
        width: W,
        height: H,
        position: 'relative',
        background: palette.bg,
        color: palette.fg,
        fontFamily: 'Archivo'
      },
      ...background(
        data,
        palette,
        options.palette === 'foto' ? 'full' : 'led',
        { width: W, height: H, tall: true }
      ),
      el(
        'div',
        {
          position: 'relative',
          width: '100%',
          height: '100%',
          padding: pad,
          flexDirection: 'column',
          gap: story ? 22 : 18
        },
        header,
        el(
          'div',
          {
            flexGrow: 1,
            flexShrink: 1,
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 8
          },
          el(
            'div',
            {
              fontFamily: 'Geist Mono',
              fontWeight: 600,
              fontSize: kickerSize,
              letterSpacing: 1.6,
              color: palette.kicker
            },
            kicker
          ),
          el(
            'div',
            { flexDirection: 'column' },
            ...titleLines(data, options.font, m, palette, inner, teamMax)
          ),
          el(
            'div',
            { fontSize: 14, lineHeight: 1.4, color: palette.soft },
            dateLine
          )
        ),
        callout,
        barCard
      )
    )
  }
}
