/*
 * Gera o ícone do app e os do site a partir da marca (`OnsideMark`): anel de
 * tinta e bola vermelha sobre o limão (dono, 28/12/2026). No escuro do iOS
 * vira tinta com o anel limão; no tingido, o sistema pinta.
 *
 *   bun apps/mobile/scripts/icon/generate.ts
 *
 * - `assets/images/onside.icon`: documento do Icon Composer (`ios.icon` no
 *   app.json), que o iOS 26 em diante desenha em vidro. O Xcode tira dele os
 *   ícones dos iOS anteriores. Abre no Icon Composer para ver as aparências.
 * - `assets/images/icon.png` e `android-icon-*.png`: o Android não tem vidro
 *   nem ícone escuro, então a luz da render do iPhone vem pintada (degradê,
 *   sombra e brilho da bola). Frente e fundo separados, com a marca dentro da
 *   área segura do adaptativo; o monocromático (ícone temático do Android 13+)
 *   abre uma folga entre o anel e a bola, que no temático têm a mesma cor.
 * - Site (`apps/web/public`): `onside-app-icon.png`, favicons, `favicon.ico`,
 *   `apple-touch-icon.png` e os do PWA (`icons/`). Trocou a arte, suba o `?v=`
 *   de `ONSIDE_ICONS` (`__root.tsx`).
 *
 * Usa o Chromium do Playwright do E2E (`cd apps/e2e && bunx playwright install chromium`).
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const app = join(import.meta.dir, '../..')
const images = join(app, 'assets/images')
const web = join(app, '../web/public')
// O app não depende do Playwright: ele vem do pacote do E2E.
const { chromium } = createRequire(join(app, '../e2e/package.json'))(
  '@playwright/test'
) as typeof import('@playwright/test')

const INK = '#12120f'
const ACID = '#c9f135'
const LIVE = '#e8320c'
/** A bola sobre a tinta (`--live-on-ink`). */
const LIVE_ON_INK = '#f3421d'

/** Lado da marca num quadro de 1024: o do iPhone (canvas do Icon Composer). */
const MARK = 720
/** 70% dos 72 dp visíveis da camada de 108 dp: a bola fica nos 66 dp seguros. */
const ADAPTIVE = (0.7 * 1024 * 72) / 108
/** A bola dentro do círculo seguro de 80% do ícone `maskable` do PWA. */
const MASKABLE = 0.66 * 1024

// Icon Composer: anel e bola em SVG chapado; cor, vidro e sombra no icon.json.
const k = MARK / 688
const dot = 512 + 216 * k
const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${body}</svg>\n`
const srgb = (hex: string) =>
  `srgb:${[1, 3, 5].map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5)).join(',')},1.00000`
const fill = (light: string, dark: string, tinted?: string, kind = 'solid') => [
  { value: { [kind]: srgb(light) } },
  { appearance: 'dark', value: { [kind]: srgb(dark) } },
  ...(tinted ? [{ appearance: 'tinted', value: { [kind]: srgb(tinted) } }] : [])
]
const layer = (
  name: string,
  image: string,
  fills: object[],
  translucency: number
) => ({
  layers: [
    { glass: true, 'image-name': image, name, 'fill-specializations': fills }
  ],
  shadow: { kind: 'neutral', opacity: 0.5 },
  translucency: { enabled: true, value: translucency }
})
const doc = join(images, 'onside.icon')
await mkdir(join(doc, 'Assets'), { recursive: true })
await writeFile(
  join(doc, 'Assets/ring.svg'),
  svg(
    `<circle cx="512" cy="512" r="${(300 * k).toFixed(2)}" fill="none" stroke="${INK}" stroke-width="${(88 * k).toFixed(2)}"/>`
  )
)
await writeFile(
  join(doc, 'Assets/dot.svg'),
  svg(
    `<circle cx="${dot.toFixed(2)}" cy="${dot.toFixed(2)}" r="${(96 * k).toFixed(2)}" fill="${LIVE}"/>`
  )
)
await writeFile(
  join(doc, 'icon.json'),
  `${JSON.stringify(
    {
      'fill-specializations': fill(ACID, INK, undefined, 'automatic-gradient'),
      // O primeiro grupo fica por cima. No tingido o sistema troca a cor: a
      // bola branca e o anel cinza ficam com contraste no tom escolhido.
      groups: [
        layer('Bola', 'dot.svg', fill(LIVE, LIVE_ON_INK, '#ffffff'), 0.2),
        layer('Anel', 'ring.svg', fill(INK, ACID, '#d0d0d0'), 0.12)
      ],
      'supported-platforms': { squares: 'shared' }
    },
    null,
    2
  )}\n`
)

/**
 * Os PNG: a marca oficial (viewBox 15.5 15.5 688 688) com a luz pintada como na
 * render do iPhone. `mark` é o lado dela num quadro de 1024; sem ele, só o fundo.
 * O degradê do fundo é o do iPhone medido em sRGB: o `ictool` exporta em Display
 * P3, e o PNG lido sem o perfil sai desbotado.
 */
type Art = {
  px: number
  mark?: number
  bg?: 'square' | 'round'
  mono?: boolean
}
const art = ({ px, mark, bg, mono }: Art) => {
  const s = (mark ?? 0) / 688
  const t = (1024 - (mark ?? 0)) / 2 - 15.5 * s
  const front = mono
    ? `<circle cx="359.5" cy="359.5" r="300" fill="none" stroke="#000" stroke-width="88" mask="url(#gap)"/><circle cx="575.5" cy="575.5" r="96"/>`
    : `<circle cx="359.5" cy="359.5" r="300" fill="none" stroke="url(#ring)" stroke-width="88"/><circle cx="584.5" cy="589.5" r="96" opacity=".45" filter="url(#shadow)"/><circle cx="575.5" cy="575.5" r="96" fill="url(#dot)"/><ellipse cx="560" cy="534" rx="44" ry="34" fill="#fff" opacity=".37" filter="url(#shine)"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 1024 1024"><defs>
<linearGradient id="bg" x2="0" y2="1"><stop stop-color="${ACID}"/><stop offset="1" stop-color="#bbe800"/></linearGradient>
<linearGradient id="ring" gradientUnits="userSpaceOnUse" x1="0" y1="15.5" x2="0" y2="703.5"><stop stop-color="#282a1e"/><stop offset="1" stop-color="#10100d"/></linearGradient>
<linearGradient id="dot" x2="0" y2="1"><stop stop-color="#f24a22"/><stop offset="1" stop-color="#cc280a"/></linearGradient>
<filter id="shadow" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="20"/></filter>
<filter id="shine" x="-1" y="-1" width="3" height="3"><feGaussianBlur stdDeviation="14"/></filter>
<mask id="gap" maskUnits="userSpaceOnUse" x="0" y="0" width="720" height="720"><rect width="720" height="720" fill="#fff"/><circle cx="575.5" cy="575.5" r="116"/></mask>
</defs>${bg ? `<rect width="1024" height="1024" rx="${bg === 'round' ? 229 : 0}" fill="url(#bg)"/>` : ''}${mark ? `<g transform="translate(${t} ${t}) scale(${s})">${front}</g>` : ''}</svg>`
}

/** ICO com PNG dentro (o formato que os navegadores leem desde o Vista). */
const ico = (pngs: { px: number; png: Buffer }[]) => {
  const head = Buffer.alloc(6 + 16 * pngs.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(pngs.length, 4)
  let offset = head.length
  pngs.forEach(({ px, png }, i) => {
    head.writeUInt8(px, 6 + 16 * i)
    head.writeUInt8(px, 7 + 16 * i)
    head.writeUInt16LE(1, 10 + 16 * i)
    head.writeUInt16LE(32, 12 + 16 * i)
    head.writeUInt32LE(png.length, 14 + 16 * i)
    head.writeUInt32LE(offset, 18 + 16 * i)
    offset += png.length
  })
  return Buffer.concat([head, ...pngs.map(({ png }) => png)])
}

const tile = (px: number): Art => ({ px, mark: MARK, bg: 'round' })
const OUT: [string, Art][] = [
  [join(images, 'icon.png'), { px: 1024, mark: MARK, bg: 'square' }],
  [join(images, 'android-icon-foreground.png'), { px: 1024, mark: ADAPTIVE }],
  [join(images, 'android-icon-background.png'), { px: 1024, bg: 'square' }],
  [
    join(images, 'android-icon-monochrome.png'),
    { px: 1024, mark: ADAPTIVE, mono: true }
  ],
  [join(web, 'onside-app-icon.png'), tile(1024)],
  // O iOS recorta o ícone do site sozinho: canto transparente vira preto.
  [join(web, 'apple-touch-icon.png'), { px: 180, mark: MARK, bg: 'square' }],
  ...[16, 32, 48, 96, 192].map((px): [string, Art] => [
    join(web, `favicon-${px}x${px}.png`),
    tile(px)
  ]),
  [join(web, 'icons/icon-192.png'), tile(192)],
  [join(web, 'icons/icon-512.png'), tile(512)],
  [
    join(web, 'icons/icon-maskable-512.png'),
    { px: 512, mark: MASKABLE, bg: 'square' }
  ]
]

const browser = await chromium.launch()
const page = await browser.newPage()
const shoot = async (a: Art, path?: string) => {
  await page.setContent(
    `<style>body{margin:0}svg{display:block}</style>${art(a)}`
  )
  return page.locator('svg').screenshot({ path, omitBackground: true })
}
for (const [path, a] of OUT) await shoot(a, path)
const favicon: { px: number; png: Buffer }[] = []
for (const px of [16, 32, 48, 64])
  favicon.push({ px, png: await shoot(tile(px)) })
await writeFile(join(web, 'favicon.ico'), ico(favicon))
await browser.close()
