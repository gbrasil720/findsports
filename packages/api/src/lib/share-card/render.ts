import type {
  ShareCardFormat,
  ShareCardOptions
} from '@findsports_oficial/db/share-card'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import satori, { init as initSatori } from 'satori/standalone'

import {
  buildShareCard,
  type CardMetrics,
  type Node,
  type ShareCardData
} from './card'
import { FONT_BASE64 } from './fonts.generated'
import { readFontMetrics } from './metrics'
import { currentShareCardWasm } from './wasm-slot'

function bytes(base64: string) {
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

type Loaded = {
  fonts: { name: string; data: ArrayBuffer; weight: 400 | 600 | 700 }[]
  metrics: CardMetrics
}

let ready: Promise<Loaded> | null = null

async function load(): Promise<Loaded> {
  const wasm = currentShareCardWasm()
  if (wasm) {
    await initSatori(wasm.yoga)
    await initWasm(wasm.resvg)
  } else {
    // `vite dev`, testes e o build em Node (o do E2E): os módulos vêm do
    // disco. No build empacotado o `import.meta.url` é o do bundle; o pacote
    // da API, a partir de onde o servidor roda, acha os mesmos arquivos.
    const { readFile } = await import('node:fs/promises')
    const { createRequire } = await import('node:module')
    const { join } = await import('node:path')
    const require = createRequire(import.meta.url)
    const cwd = process.cwd()
    const paths = [
      cwd,
      join(cwd, '../../packages/api'),
      join(cwd, 'packages/api')
    ]
    const resolve = (id: string) => {
      try {
        return require.resolve(id)
      } catch {
        return require.resolve(id, { paths })
      }
    }
    await initSatori(await readFile(resolve('satori/yoga.wasm')))
    await initWasm(await readFile(resolve('@resvg/resvg-wasm/index_bg.wasm')))
  }
  const raw = Object.fromEntries(
    Object.entries(FONT_BASE64).map(([key, value]) => [key, bytes(value)])
  ) as Record<keyof typeof FONT_BASE64, Uint8Array>
  const buffer = (data: Uint8Array) =>
    data.buffer.slice(
      data.byteOffset,
      data.byteOffset + data.byteLength
    ) as ArrayBuffer
  return {
    fonts: [
      { name: 'Anton', data: buffer(raw.anton), weight: 400 },
      { name: 'Archivo', data: buffer(raw.archivo400), weight: 400 },
      { name: 'Archivo', data: buffer(raw.archivo600), weight: 600 },
      { name: 'Archivo', data: buffer(raw.archivo700), weight: 700 },
      { name: 'Geist Mono', data: buffer(raw.mono600), weight: 600 }
    ],
    metrics: {
      anton: readFontMetrics(raw.anton),
      archivo: readFontMetrics(raw.archivo700),
      mono: readFontMetrics(raw.mono600)
    }
  }
}

/** Um cartaz em PNG, no dobro das medidas do desenho (1080 de largura). */
export async function renderPoster(
  build: (metrics: CardMetrics) => {
    width: number
    height: number
    node: Node
  }
): Promise<Uint8Array> {
  ready ??= load().catch((error) => {
    ready = null
    throw error
  })
  const { fonts, metrics } = await ready
  const card = build(metrics)
  const svg = await satori(card.node as never, {
    width: card.width,
    height: card.height,
    fonts
  })
  // O desenho e a imagem moram na memória do wasm até o `free`: sem ele, a do
  // Worker cresce a cada cartaz.
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: card.width * 2 }
  })
  try {
    const png = resvg.render()
    try {
      return png.asPng()
    } finally {
      png.free()
    }
  } finally {
    resvg.free()
  }
}

/** O cartão de um jogo em PNG. */
export const renderShareCard = (
  data: ShareCardData,
  options: ShareCardOptions,
  format: ShareCardFormat
) => renderPoster((metrics) => buildShareCard(data, options, format, metrics))
