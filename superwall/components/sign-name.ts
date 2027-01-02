/**
 * O nome que cabe na placa (122 de largura): até 15 letras no tamanho cheio,
 * até 21 no menor, e daí em diante cortado. SVG não quebra nem corta texto.
 */
export function signName(name: string) {
  const letters = [...name.trim()]
  if (letters.length <= 15) return { text: letters.join(''), size: 14 }
  if (letters.length <= 21) return { text: letters.join(''), size: 10.5 }
  return { text: `${letters.slice(0, 20).join('').trimEnd()}…`, size: 10.5 }
}
