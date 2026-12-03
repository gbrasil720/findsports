/**
 * Planilha em CSV que o Excel em português abre direto: `;` como separador
 * e BOM para os acentos. Célula que começa com `=`, `+`, `-`, `@` ganha um
 * `'` na frente, senão o Excel a roda como fórmula (nome de bar é texto do
 * dono).
 */
export function toCsv(rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  return `﻿${rows.map((row) => row.map(cell).join(';')).join('\r\n')}`
}

function cell(value: unknown): string {
  let text = value == null ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
