/// <reference path="./wasm.d.ts" />
// Só o `worker.ts` importa este arquivo: o import `.wasm` vira
// `WebAssembly.Module` no bundle do Worker (`@cloudflare/vite-plugin`).
import resvg from '@resvg/resvg-wasm/index_bg.wasm'
import yoga from 'satori/yoga.wasm'

export const SHARE_CARD_WASM = { yoga, resvg }
