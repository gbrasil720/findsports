import { expect, test } from 'bun:test'
import {
  bezier,
  ICON,
  type SplashPlan,
  sample,
  splashPlan,
  track
} from './splash-timeline'

test('curva: pontas fixas e o meio da simétrica no meio', () => {
  expect(bezier([0.42, 0, 0.58, 1], 0)).toBe(0)
  expect(bezier([0.42, 0, 0.58, 1], 1)).toBe(1)
  expect(bezier([0.42, 0, 0.58, 1], 0.5)).toBeCloseTo(0.5, 5)
  // A saída forte do app já passou de 90% na metade do tempo.
  expect(bezier([0.23, 1, 0.32, 1], 0.5)).toBeGreaterThan(0.9)
})

test('trilha: herda o que o quadro não diz, segura nas pontas e salta no degrau', () => {
  const k = track([
    [0, { o: 0, s: 1 }],
    [100, { s: 2 }],
    [199, {}],
    [200, { o: 1 }]
  ])
  expect(sample(k, 'o', -50)).toBe(0)
  expect(sample(k, 's', 50)).toBeCloseTo(1.5)
  expect(sample(k, 'o', 150)).toBe(0)
  expect(sample(k, 's', 150)).toBe(2)
  expect(sample(k, 'o', 200)).toBe(1)
  expect(sample(k, 'o', 900)).toBe(1)
})

test('trilha: recusa quadro fora de ordem e chave que o primeiro não tem', () => {
  expect(() =>
    track([
      [10, { o: 0 }],
      [5, { o: 1 }]
    ])
  ).toThrow()
  expect(() =>
    track([
      [0, { o: 0 }],
      [5, { s: 1 }]
    ])
  ).toThrow()
})

/** Onde está o centro da bola em `ms`, na tela. */
function ballAt(plan: SplashPlan, ms: number) {
  const s = sample(plan.glide, 's', ms)
  const d = sample(plan.dive, 'd', ms) / Math.SQRT2
  return {
    x: plan.center.x + ICON.offset + sample(plan.glide, 'x', ms) + d * s,
    y: plan.center.y + ICON.offset + sample(plan.glide, 'y', ms) + d * s
  }
}

for (const kind of ['completa', 'curta'] as const) {
  test(`${kind}: a bola cai no centro do anel e a janela cobre a tela`, () => {
    for (const [w, h] of [
      [402, 874],
      [1032, 1376],
      // O iPad deitado: girar no meio da splash refaz o desenho nessa medida.
      [1376, 1032]
    ] as const) {
      const plan = splashPlan(kind, w, h)
      const ringY = plan.center.y + sample(plan.group, 'y', plan.end)
      const ball = ballAt(plan, plan.end)
      expect(ball.x).toBeCloseTo(plan.center.x, 5)
      expect(ball.y).toBeCloseTo(ringY, 5)
      expect(sample(plan.fade, 'o', plan.end)).toBe(0)
      // O furo, na escala final, passa do canto mais longe da tela.
      const hole = ICON.hole * sample(plan.group, 's', plan.end)
      expect(hole).toBeGreaterThan(
        Math.hypot(w / 2, Math.max(ringY, h - ringY))
      )
      // A íris cobre a tela inteira em toda escala do grupo.
      const smallest = Math.min(...plan.group.v.map((v) => v.s))
      expect((ICON.hole + plan.iris) * smallest).toBeGreaterThan(
        Math.hypot(w / 2, Math.max(ringY, h - ringY))
      )
      expect(plan.hold).toBeLessThan(plan.end)
    }
  })
}
