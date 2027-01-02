/*
 * Gera as imagens da splash:
 *
 * - `assets/images/splash/icon.png` e `icon-dark.png`: o ícone (anel e bola)
 *   numa caixa de 120 pt, transparente, para a splash nativa (`app.json`,
 *   `imageWidth` 120). No claro, anel de tinta e bola vermelha sobre o acid;
 *   no escuro, anel acid e o vermelho da tinta sobre a tinta. É o primeiro
 *   quadro da splash animada (`components/splash.tsx`), no mesmo centro.
 * - `assets/images/splash/led.webp`: a torcida do hero da landing em pontos,
 *   papel sobre tinta e o gramado em acid, com a vinheta que escurece o meio.
 *   É o mesmo desenho do `Led` da landing (quadrados de 78% do passo, 10
 *   níveis de luz), cortado em pé para o celular. Fica no 404 e na manutenção.
 *
 *   bun apps/mobile/scripts/splash/generate.ts
 *
 * Usa o Chromium do Playwright do `apps/e2e`. A grade vem de
 * `apps/web/public/landing/v3/led.json`, a mesma da landing.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const here = import.meta.dir
const app = join(here, '../..')
const out = join(app, 'assets/images/splash')
const ledJson = join(app, '../web/public/landing/v3/led.json')
// O app não depende do Playwright: ele vem do pacote do E2E.
const { chromium } = createRequire(join(app, '../e2e/package.json'))(
  '@playwright/test'
) as typeof import('@playwright/test')

/** A tela do design (iPhone 16e) a 3x. */
const W = 390
const H = 844
const SCALE = 3

const grids = JSON.parse(await readFile(ledJson, 'utf8')) as Record<
  string,
  { c: number; r: number; l: string; f: string }
>
const hero = grids.hero
if (!hero) throw new Error('led.json sem a grade "hero"')

await mkdir(out, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: W, height: H },
  deviceScaleFactor: SCALE
})

const images = await page.evaluate(
  ({ grid, W, H, SCALE }) => {
    const dec = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0))
    const level = dec(grid.l)
    const field = dec(grid.f)
    const { c, r } = grid
    const p = Math.max(W / c, H / r, 5.5)
    const ox = (W - c * p) / 2
    const oy = (H - r * p) / 2
    const s = p * 0.78
    const o = (p - s) / 2
    const LV = 10

    const canvas = (draw: (x: CanvasRenderingContext2D) => void) => {
      const cv = document.createElement('canvas')
      cv.width = W * SCALE
      cv.height = H * SCALE
      const x = cv.getContext('2d') as CanvasRenderingContext2D
      x.scale(SCALE, SCALE)
      x.fillStyle = '#12120f'
      x.fillRect(0, 0, W, H)
      draw(x)
      return cv.toDataURL('image/webp', 0.9).split(',')[1] ?? ''
    }

    const dots = (
      x: CanvasRenderingContext2D,
      color: (lv: number, acid: boolean) => string
    ) => {
      for (let j = 0; j < r; j++) {
        const y = oy + j * p
        if (y < -p || y > H) continue
        for (let i = 0; i < c; i++) {
          const k = j * c + i
          const xx = ox + i * p
          if (xx < -p || xx > W) continue
          const v = ((level[k] ?? 0) / 255) ** 0.9
          const lv = Math.min(LV - 1, Math.floor(v * LV))
          if (lv < 1) continue
          x.fillStyle = color(lv, Boolean(field[k]) || v > 0.93)
          x.fillRect(xx + o, y + o, s, s)
        }
      }
    }

    const led = canvas((x) => {
      dots(x, (lv, acid) => {
        const a = lv / (LV - 1)
        return acid
          ? `rgba(201,241,53,${Math.min(1, a * 1.05 + 0.1).toFixed(3)})`
          : `rgba(241,238,230,${(a * 0.82).toFixed(3)})`
      })
      // A vinheta: escurece o meio, onde fica o texto, e as bordas.
      const mid = x.createRadialGradient(
        W / 2,
        H / 2,
        0,
        W / 2,
        H / 2,
        W * 0.64
      )
      mid.addColorStop(0, 'rgba(18,18,15,0.96)')
      mid.addColorStop(0.6, 'rgba(18,18,15,0.7)')
      mid.addColorStop(1, 'rgba(18,18,15,0)')
      x.save()
      x.translate(W / 2, H / 2)
      x.scale(1, 0.26 / 0.64 / (W / H))
      x.translate(-W / 2, -H / 2)
      x.fillStyle = mid
      x.fillRect(-W, -H, 3 * W, 3 * H)
      x.restore()
      const bottom = x.createLinearGradient(0, H, 0, H * 0.78)
      bottom.addColorStop(0, '#12120f')
      bottom.addColorStop(1, 'rgba(18,18,15,0)')
      x.fillStyle = bottom
      x.fillRect(0, 0, W, H)
      const top = x.createLinearGradient(0, 0, 0, H * 0.14)
      top.addColorStop(0, 'rgba(18,18,15,0.7)')
      top.addColorStop(1, 'rgba(18,18,15,0)')
      x.fillStyle = top
      x.fillRect(0, 0, W, H)
    })

    return { led }
  },
  { grid: hero, W, H, SCALE }
)

// O ícone com as medidas do oficial (`OnsideMark`, em
// `components/onside-mark.tsx`), em cores chapadas: as de `components/splash.tsx`.
const ICONS = [
  { file: 'icon.png', ring: '#12120f', ball: '#e8320c' },
  { file: 'icon-dark.png', ring: '#c9f135', ball: '#f3421d' }
]
for (const icon of ICONS) {
  await page.setContent(`<style>html,body{margin:0;background:transparent}</style>
<svg id="i" width="120" height="120" viewBox="15.5 15.5 688 688"><circle cx="359.5" cy="359.5" r="300" fill="none" stroke="${icon.ring}" stroke-width="88"/><circle cx="575.5" cy="575.5" r="96" fill="${icon.ball}"/></svg>`)
  await page
    .locator('#i')
    .screenshot({ path: join(out, icon.file), omitBackground: true })
}

await writeFile(join(out, 'led.webp'), Buffer.from(images.led, 'base64'))
await browser.close()
console.log('splash: icon.png, icon-dark.png e led.webp em', out)
