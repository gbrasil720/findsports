/*
 * Gera os PNG da barra de abas a partir dos ícones do app (`ICONS`, em
 * `components/ui.tsx`): só o ícone, sem o nome, do mesmo tamanho apagado e
 * selecionado, para a lente não mudar de largura. Os da aba do menu ("Você" e
 * "Bar") levam as duas setinhas, e há um por tela que o menu abre.
 *
 *   bun apps/mobile/scripts/tabs/generate.ts
 *
 * O Jules não sai daqui: é a taça de `scripts/mascot`. Usa o Chromium do
 * Playwright do E2E (`cd apps/e2e && bunx playwright install chromium`).
 */
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const app = join(import.meta.dir, '../..')
const out = join(app, 'assets/images/tabs')
// O app não depende do Playwright: ele vem do pacote do E2E.
const { chromium } = createRequire(join(app, '../e2e/package.json'))(
  '@playwright/test'
) as typeof import('@playwright/test')

/** O arquivo de cada ícone. `menu`: é da aba do menu, com as setinhas. */
const TABS: { file: string; icon: string; menu?: boolean }[] = [
  { file: 'map', icon: 'map' },
  { file: 'fan', icon: 'fan' },
  { file: 'hoje', icon: 'calendar' },
  { file: 'agenda', icon: 'ticket' },
  { file: 'desempenho', icon: 'ranking' },
  { file: 'you', icon: 'you', menu: true },
  { file: 'medal', icon: 'medal', menu: true },
  { file: 'people', icon: 'people', menu: true },
  { file: 'ranking', icon: 'ranking', menu: true },
  { file: 'sliders', icon: 'sliders', menu: true },
  { file: 'bar', icon: 'beer', menu: true },
  { file: 'camera', icon: 'camera', menu: true },
  { file: 'star', icon: 'star', menu: true },
  { file: 'gear', icon: 'gear', menu: true }
]
const INK = '#12120f'
const THEMES = {
  light: { ink: INK, accent: '#e8320c' },
  dark: { ink: '#f1eee6', accent: '#c9f135' }
}
/**
 * A cor da barra por baixo do ícone (apagado no vidro, aceso na pílula). O meio-tom
 * sai opaco sobre ela: ao tocar e ao soltar, a lente desenha a cópia dela por cima do
 * ícone, e um meio-tom transparente escureceria nesse instante.
 */
const BASE = {
  light: { off: '#fffff9', on: '#eceae6' },
  dark: { off: '#2b2b29', on: '#444442' }
}
/** O lado da caixa do ícone, em pt. */
const HEIGHT = 30
/** O desenho é de 24; na barra sai maior, para encher a lente. */
const SCALE = 1.2
const ARROWS = 'M0 5.4 4 .6 8 5.4zM0 11.6h8L4 16.4z'

// Os desenhos são JSX do react-native-svg: o trecho é compilado aqui com um
// `h` que devolve texto, para o app e a barra saírem da mesma fonte.
const ui = await readFile(join(app, 'components/ui.tsx'), 'utf8')
const from = ui.indexOf('const PHONE =')
const start = ui.indexOf('const ICONS = {')
const end = ui.indexOf('\n}\n', start) + 3
const js = new Bun.Transpiler({
  loader: 'tsx',
  tsconfig: {
    compilerOptions: { jsx: 'react', jsxFactory: 'h', jsxFragmentFactory: 'F' }
  }
}).transformSync(
  `${ui.slice(from, ui.indexOf('\n\n', from))}\n${ui.slice(start, end)}\nglobalThis.__icons = ICONS`
)
const kebab = (key: string) =>
  key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
const h = (
  tag: string,
  props: Record<string, unknown> | null,
  ...children: unknown[]
): string => {
  const inner = children.flat().join('')
  if (!tag) return inner
  const attrs = Object.entries(props ?? {})
    .map(([key, value]) => ` ${kebab(key)}="${value}"`)
    .join('')
  return `<${tag}${attrs}>${inner}</${tag}>`
}
new Function('h', 'F', 'Path', 'Circle', 'Rect', 'G', 'Ellipse', 'INK', js)(
  h,
  '',
  'path',
  'circle',
  'rect',
  'g',
  'ellipse',
  INK
)
const icons = (
  globalThis as unknown as {
    __icons: Record<string, (ink: string, accent: string) => string>
  }
).__icons

await mkdir(out, { recursive: true })
const browser = await chromium.launch()
for (const px of [2, 3]) {
  const page = await browser.newPage({ deviceScaleFactor: px })
  const shoot = async (
    file: string,
    { icon, menu }: { icon: string; menu?: boolean },
    theme: keyof typeof THEMES,
    selected: boolean
  ) => {
    const { ink, accent } = THEMES[theme]
    const draw = icons[icon]
    if (!draw) throw new Error(`Ícone ${icon} não existe em ui.tsx`)
    const drawing = (ink: string, accent: string) =>
      `<g class="icon">${draw(ink, accent)}</g>${menu ? `<path transform="translate(35 6.5)" d="${ARROWS}" fill="${ink}" opacity="${selected ? 0.75 : 1}"/>` : ''}`
    const base = BASE[theme][selected ? 'on' : 'off']
    // O QR fica no círculo, fora da lente.
    const solid =
      icon === 'qr'
        ? ''
        : drawing(base, base)
            .replace(/ opacity="[^"]*"/g, '')
            .replaceAll(INK, base)
    const width = menu ? 44 : HEIGHT
    // Apagado: o mesmo desenho mais fraco e sem o acento.
    await page.setContent(
      `<style>body{margin:0}svg{display:block}</style><svg width="${width}" height="${HEIGHT}">${solid}<g opacity="${selected ? 1 : 0.75}">${drawing(ink, selected ? accent : ink)}</g></svg>`
    )
    // Centrado pelo desenho, não pela caixa de 24.
    await page.evaluate(
      ([side, k]) => {
        for (const g of document.querySelectorAll<SVGGElement>('.icon')) {
          const box = g.getBBox()
          const x = side / 2 - k * (box.x + box.width / 2)
          const y = side / 2 - k * (box.y + box.height / 2)
          g.setAttribute('transform', `translate(${x} ${y}) scale(${k})`)
        }
      },
      [HEIGHT, SCALE] as const
    )
    await page
      .locator('svg')
      .first()
      .screenshot({
        path: join(out, `${file}@${px}x.png`),
        omitBackground: true
      })
  }
  for (const theme of ['light', 'dark'] as const) {
    for (const tab of TABS) {
      await shoot(`${tab.file}-${theme}`, tab, theme, false)
      await shoot(`${tab.file}-${theme}-on`, tab, theme, true)
    }
    // O QR do círculo de Validar: não é aba escolhida, sai sempre cheio.
    await shoot(`qr-${theme}`, { icon: 'qr' }, theme, true)
  }
  await page.close()
}
await browser.close()
