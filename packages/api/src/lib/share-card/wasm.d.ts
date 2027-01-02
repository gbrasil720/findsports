// O import `.wasm` do bundle do Worker (`wasm.worker.ts`).
declare module '*.wasm' {
  const module: WebAssembly.Module
  export default module
}
