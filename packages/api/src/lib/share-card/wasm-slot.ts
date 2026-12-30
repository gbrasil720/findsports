/**
 * Onde o `worker.ts` deixa os módulos WebAssembly do cartão de compartilhar
 * (o layout do satori e o resvg). O Worker não compila WebAssembly a partir
 * de bytes: os módulos chegam prontos pelo import `.wasm` do bundle. Fora do
 * Worker (`vite dev`, testes) o renderizador lê os arquivos do disco.
 */

export type ShareCardWasm = {
  yoga: WebAssembly.Module
  resvg: WebAssembly.Module
}

let modules: ShareCardWasm | null = null

export function setShareCardWasm(wasm: ShareCardWasm) {
  modules = wasm
}

export function currentShareCardWasm(): ShareCardWasm | null {
  return modules
}
