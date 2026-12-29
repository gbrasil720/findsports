/*
 * A coreografia da splash, "bola em jogo" (dono, 29/12/2026), sem React:
 * `components/splash.tsx` lê cada trilha no relógio, no thread de UI.
 *
 * - completa (a primeira abertura do dia): a bola quica duas vezes para fora
 *   do anel, o anel sobe e vira a assinatura (ONSIDE entra letra por letra e
 *   o quadrado vermelho fecha), e a bola mergulha no centro do anel, que abre
 *   como janela para a primeira tela.
 * - curta (as outras): só o mergulho e a janela.
 * - calma (menos movimento): o ícone parado, que esmaece.
 *
 * O primeiro quadro das três é a splash nativa (`app.json`), no mesmo lugar.
 * Tempos em ms desde que ela sai. Cada trilha é uma lista de quadros no tempo
 * absoluto, [ms, o que muda, curva até o próximo], e o que um quadro não diz
 * fica como estava. A bola nunca anda pelo anel: só na diagonal dela, para
 * fora quando quica e para o centro no gol.
 */

/** Os quatro números de um `cubic-bezier`. Sem curva, o trecho é linear. */
export type Curve = readonly [number, number, number, number]
type Values = Record<string, number>
export type Step = readonly [number, Values, Curve?]
export type Track = {
  readonly t: number[]
  readonly v: Values[]
  readonly e: (Curve | null)[]
}

/** A curva do app (`EASE` de `components/motion.tsx`). */
const EASE: Curve = [0.23, 1, 0.32, 1]
/** O anel que cresce até cobrir a tela. */
const INOUT: Curve = [0.77, 0, 0.175, 1]
/*
 * As da bola são física, não interface: ela sobe desacelerando, cai
 * acelerando e mergulha acelerando até o fundo do anel.
 */
const UP: Curve = [0.5, 1, 0.89, 1]
const DOWN: Curve = [0.11, 0, 0.5, 0]
const SQ: Curve = [0.33, 0, 0.67, 1]
const ACC: Curve = [0.5, 0, 0.75, 0]

/** Monta a trilha: confere a ordem e preenche o que cada quadro herda. */
export function track(steps: readonly Step[]): Track {
  const t: number[] = []
  const v: Values[] = []
  const e: (Curve | null)[] = []
  let current: Values = {}
  for (const [ms, values, curve] of steps) {
    const last = t.at(-1)
    if (last !== undefined && ms < last)
      throw new Error(`quadro fora de ordem: ${ms} depois de ${last}`)
    for (const key of Object.keys(values))
      if (last !== undefined && !(key in current))
        throw new Error(`"${key}" não está no primeiro quadro`)
    current = { ...current, ...values }
    t.push(ms)
    v.push(current)
    e.push(curve ?? null)
  }
  return { t, v, e }
}

/** `cubic-bezier` em `x`, por bisseção (com x1 e x2 entre 0 e 1, x(s) só cresce). */
export function bezier(curve: Curve, x: number) {
  'worklet'
  if (x <= 0) return 0
  if (x >= 1) return 1
  const [x1, y1, x2, y2] = curve
  const at = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) * (1 - s) + 3 * b * s * s * (1 - s) + s * s * s
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (at(x1, x2, mid) < x) lo = mid
    else hi = mid
  }
  return at(y1, y2, (lo + hi) / 2)
}

/** `key` no instante `ms`. Antes do primeiro quadro vale o primeiro; depois do último, o último. */
export function sample(k: Track, key: string, ms: number) {
  'worklet'
  const n = k.t.length
  if (ms <= k.t[0]) return k.v[0][key]
  if (ms >= k.t[n - 1]) return k.v[n - 1][key]
  let i = 0
  while (k.t[i + 1] <= ms) i++
  const from = k.v[i][key]
  const p = (ms - k.t[i]) / (k.t[i + 1] - k.t[i])
  const curve = k.e[i]
  return from + (k.v[i + 1][key] - from) * (curve ? bezier(curve, p) : p)
}

/** O ícone, nas medidas do `OnsideMark`: a caixa de 120 pt da splash nativa. */
const U = 120 / 688
export const ICON = {
  box: 120,
  /** O miolo do anel: o furo da janela. */
  hole: 256 * U,
  outer: 344 * U,
  stroke: 88 * U,
  ball: 96 * U,
  /** Do centro do anel ao da bola, em cada eixo (a bola às 4h30). */
  offset: 216 * U
} as const

/** A assinatura de sempre (anel, vão, ONSIDE e o quadrado), 15% maior. */
const SIGN = 1.15
export const LOCKUP = {
  ring: 84 * SIGN,
  gap: 18 * SIGN,
  font: 56 * SIGN,
  /** A caixa da linha do nome: o `line-height: .9` da marca. */
  line: 56 * SIGN * 0.9,
  square: 10 * SIGN,
  squareGap: 4 * SIGN,
  squareLift: 7 * SIGN
} as const

export type SplashKind = 'completa' | 'curta' | 'calma'

export type SplashPlan = {
  kind: SplashKind
  /** Onde o relógio espera a primeira tela, antes do gol. */
  hold: number
  end: number
  center: { x: number; y: number }
  /** A borda da íris, na cor do fundo: cobre a tela inteira em volta do furo. */
  iris: number
  /** O topo da linha do nome. */
  wordTop: number
  stage: Track
  group: Track
  fill: Track
  wrap: Track
  ring: Track
  ripple: Track
  glide: Track
  dive: Track
  depth: Track
  fade: Track
  squash: Track
  app: Track
  word: Track
  letters: Track[]
  square: Track
}

const still = (values: Values) => track([[0, values]])
const LETTERS = 6

/** A janela: o miolo vira a primeira tela e o anel cresce até cobrir tudo. */
function opening(open: number, dy: number, s0: number, w: number, h: number) {
  const ringY = h / 2 + dy
  const cover =
    (Math.hypot(w / 2, Math.max(ringY, h - ringY)) / (ICON.hole * s0)) * 1.04
  return {
    fill: track([
      [0, { o: 1 }],
      [open, {}],
      [open + 130, { o: 0 }]
    ]),
    ring: track([
      [0, { o: 1 }],
      [open + 60, {}],
      [open + 260, { o: 0 }]
    ]),
    app: track([
      [0, { s: 1.04 }],
      [open, {}, EASE],
      [open + 620, { s: 1 }]
    ]),
    group: [
      [open + 40, {}, INOUT],
      [open + 580, { y: dy, s: s0 * cover }]
    ] as Step[],
    end: open + 620
  }
}

/** O anel leva o toque da bola: recua para longe dela e volta com um respiro. */
const give = (t: number, px: number): Step[] => [
  [t, {}, UP],
  [t + 40, { x: -px, s: 1 - px * 0.006 }, EASE],
  [t + 110, { x: px / 3, s: 1.003 }, EASE],
  [t + 180, { x: 0, s: 1 }]
]

/** O gol: a bola recua, mergulha no centro do anel diminuindo e some. */
function goal(t0: number, t1: number, t2: number) {
  const center = -ICON.offset * Math.SQRT2
  return {
    dive: [
      [t0, {}, SQ],
      [t1, { d: 5 }, ACC],
      [t2, { d: center }]
    ] as Step[],
    squash: [
      [t0, {}, SQ],
      [t1, { a: 0.86, c: 1.1 }, EASE],
      [t1 + 70, { a: 1.16, c: 0.9 }]
    ] as Step[],
    depth: track([
      [0, { s: 1 }],
      [t1, {}, ACC],
      [t2, { s: 0.3 }]
    ]),
    fade: track([
      [0, { o: 1 }],
      [t2 - 80, {}],
      [t2, { o: 0 }]
    ])
  }
}

/** Tudo parado no ícone, sem o nome: a base das três. */
function icon(kind: SplashKind, w: number, h: number) {
  return {
    kind,
    center: { x: w / 2, y: h / 2 },
    wordTop: 0,
    stage: still({ o: 1 }),
    group: still({ y: 0, s: 1 }),
    fill: still({ o: 1 }),
    wrap: still({ x: 0, s: 1 }),
    ring: still({ o: 1 }),
    ripple: still({ o: 0, s: 1 }),
    glide: still({ x: 0, y: 0, s: 1 }),
    dive: still({ d: 0 }),
    depth: still({ s: 1 }),
    fade: still({ o: 1 }),
    squash: still({ a: 1, c: 1 }),
    app: still({ s: 1 }),
    word: still({ o: 0, y: 0 }),
    letters: Array.from({ length: LETTERS }, () => still({ y: 1 })),
    square: still({ o: 0, s: 0.4 })
  }
}

/** Quanto a íris precisa para cobrir a tela com o anel em `dy` e na escala `s0`. */
const irisFor = (w: number, h: number, dy: number, s0: number) =>
  Math.hypot(w / 2, h / 2 + Math.abs(dy)) / Math.min(1, s0) - ICON.hole + 2

export function splashPlan(kind: SplashKind, w: number, h: number): SplashPlan {
  const base = icon(kind, w, h)
  if (kind === 'calma')
    return {
      ...base,
      hold: 0,
      end: 200,
      iris: irisFor(w, h, 0, 1),
      stage: track([
        [0, { o: 1 }, EASE],
        [200, { o: 0 }]
      ])
    }

  if (kind === 'curta') {
    const g = goal(0, 140, 330)
    const open = opening(290, 0, 1, w, h)
    return {
      ...base,
      hold: 0,
      end: open.end,
      iris: irisFor(w, h, 0, 1),
      group: track([[0, { y: 0, s: 1 }], ...open.group]),
      fill: open.fill,
      ring: open.ring,
      app: open.app,
      wrap: track([
        [0, { x: 0, s: 1 }, SQ],
        [140, { x: 1, s: 0.992 }, EASE],
        [260, { x: 0, s: 1 }]
      ]),
      dive: track([[0, { d: 0 }], ...g.dive]),
      squash: track([[0, { a: 1, c: 1 }], ...g.squash]),
      depth: g.depth,
      fade: g.fade
    }
  }

  // A completa. O anel e a bola sobem e diminuem juntos até a assinatura.
  const s0 = LOCKUP.ring / ICON.box
  const ringY =
    h / 2 - (LOCKUP.ring + LOCKUP.gap + LOCKUP.line) / 2 + LOCKUP.ring / 2
  const dy = ringY - h / 2
  const t = {
    out1: 300,
    hit1: 450,
    out2: 560,
    hit2: 640,
    glide: 680,
    glideEnd: 1080,
    square: 1150,
    goal: 1440,
    dive: 1530,
    diveEnd: 1700,
    open: 1660
  }
  const g = goal(t.goal, t.dive, t.diveEnd)
  const open = opening(t.open, dy, s0, w, h)
  return {
    ...base,
    hold: t.goal,
    end: open.end,
    iris: irisFor(w, h, dy, s0),
    wordTop: ringY + LOCKUP.ring / 2 + LOCKUP.gap,
    group: track([
      [0, { y: 0, s: 1 }],
      [t.glide, {}, EASE],
      [t.glideEnd, { y: dy, s: s0 }],
      ...open.group
    ]),
    fill: open.fill,
    ring: open.ring,
    app: open.app,
    wrap: track([
      [0, { x: 0, s: 1 }, SQ],
      [140, { x: -1, s: 0.992 }, EASE],
      [240, { x: 0, s: 1 }],
      ...give(t.hit1, 2.5),
      ...give(t.hit2, 1)
    ]),
    ripple: track([
      [0, { o: 0, s: 1 }],
      [t.hit1 - 1, {}],
      [t.hit1, { o: 0.5 }, EASE],
      [t.hit1 + 420, { o: 0, s: 2.5 }]
    ]),
    glide: track([
      [0, { x: 0, y: 0, s: 1 }],
      [t.glide, {}, EASE],
      [
        t.glideEnd,
        {
          x: ICON.offset * (s0 - 1),
          y: dy + ICON.offset * (s0 - 1),
          s: s0
        }
      ]
    ]),
    dive: track([
      [0, { d: 0 }, SQ],
      [140, { d: -3 }, UP],
      [t.out1, { d: 46 }, DOWN],
      [t.hit1, { d: 0 }],
      [t.hit1 + 30, {}, UP],
      [t.out2, { d: 14 }, DOWN],
      [t.hit2, { d: 0 }],
      ...g.dive
    ]),
    squash: track([
      [0, { a: 1, c: 1 }, SQ],
      [140, { a: 0.86, c: 1.1 }, UP],
      [200, { a: 1.14, c: 0.9 }, EASE],
      [t.out1, { a: 1, c: 1 }, DOWN],
      [t.hit1 - 20, { a: 1.08, c: 0.94 }, UP],
      [t.hit1 + 25, { a: 0.78, c: 1.2 }, EASE],
      [t.hit1 + 70, { a: 1.06, c: 0.96 }, EASE],
      [t.out2, { a: 1, c: 1 }, DOWN],
      [t.hit2, {}, UP],
      [t.hit2 + 20, { a: 0.9, c: 1.08 }, EASE],
      [t.hit2 + 120, { a: 1, c: 1 }],
      ...g.squash
    ]),
    depth: g.depth,
    fade: g.fade,
    word: track([
      [0, { o: 1, y: 0 }],
      [t.goal, {}, EASE],
      [t.goal + 160, { o: 0, y: 8 }]
    ]),
    // Cada letra sobe de trás da linha, 38 ms depois da anterior.
    letters: Array.from({ length: LETTERS }, (_, i) =>
      track([
        [0, { y: 1 }],
        [720 + i * 38, {}, EASE],
        [1080 + i * 38, { y: 0 }]
      ])
    ),
    square: track([
      [0, { o: 0, s: 0.4 }],
      [t.square - 1, {}],
      [t.square, { o: 1 }, EASE],
      [t.square + 110, { s: 1.35 }, EASE],
      [t.square + 280, { s: 1 }]
    ])
  }
}
