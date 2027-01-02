declare module 'qr.js' {
  function qr(
    text: string,
    options?: { typeNumber?: number; errorCorrectLevel?: 1 | 2 | 3 }
  ): { modules: boolean[][] }
  export default qr
}
