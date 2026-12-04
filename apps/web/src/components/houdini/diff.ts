export type DiffPart = { text: string; kind: 'same' | 'out' | 'in' }

/**
 * O que muda de uma descrição para a outra, palavra a palavra (o espaço vai
 * junto da palavra). LCS simples: a descrição tem até 1.000 caracteres.
 */
export function diffWords(before: string, after: string): DiffPart[] {
  const a = before.match(/\S+\s*/g) ?? []
  const b = after.match(/\S+\s*/g) ?? []
  const same = (i: number, j: number) => a[i]?.trim() === b[j]?.trim()
  // lcs[i * w + j]: tamanho da maior sequência comum de a[i..] e b[j..].
  const w = b.length + 1
  const lcs = new Int32Array((a.length + 1) * w)
  const at = (i: number, j: number) => lcs[i * w + j] ?? 0
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] = same(i, j)
        ? at(i + 1, j + 1) + 1
        : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }
  const parts: DiffPart[] = []
  const push = (text = '', kind: DiffPart['kind']) => {
    const last = parts.at(-1)
    if (last?.kind === kind) {
      last.text += text
      return
    }
    // Palavra riscada não gruda na vizinha ("doistrês"): o espaço que
    // faltar vai no riscado, e o texto novo (mesmo + entra) fica intacto.
    const glued = last && !/\s$/.test(last.text)
    if (glued && kind === 'out') text = ` ${text}`
    if (glued && last.kind === 'out') last.text += ' '
    parts.push({ text, kind })
  }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (same(i, j)) {
      push(b[j], 'same')
      i++
      j++
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      push(a[i++], 'out')
    } else {
      push(b[j++], 'in')
    }
  }
  while (i < a.length) push(a[i++], 'out')
  while (j < b.length) push(b[j++], 'in')
  return parts
}
