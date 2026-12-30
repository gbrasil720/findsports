/*
 * O desenho da oferta da casa: acompanha o que o dono escreve. Quatro ofertas
 * prontas, as palavras mais comuns, o número de "10%" e "2 por 1", e um
 * presente para o resto.
 */

const DESENHOS = {
  chopp:
    '<g transform="translate(25 45) rotate(9) scale(-.92 .92)"><path d="M-11-9h22v23a5 5 0 0 1-5 5H-6a5 5 0 0 1-5-5z" fill="#c9f135"/><path d="M11-3h4a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-4" fill="none"/><path d="M-12-8a6 6 0 0 1 1-11 8 8 0 0 1 14-3 6.5 6.5 0 0 1 9 7 5 5 0 0 1 0 7z" fill="var(--esp)"/></g><g transform="translate(55 45) rotate(-9) scale(.92)"><path d="M-11-9h22v23a5 5 0 0 1-5 5H-6a5 5 0 0 1-5-5z" fill="#c9f135"/><path d="M11-3h4a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-4" fill="none"/><path d="M-12-8a6 6 0 0 1 1-11 8 8 0 0 1 14-3 6.5 6.5 0 0 1 9 7 5 5 0 0 1 0 7z" fill="var(--esp)"/></g><path d="M40 12v6M31 15l3 4M49 15l-3 4"/>',
  caipirinha:
    '<path d="M23 27h32l-3.5 33a5 5 0 0 1-5 4.5h-15a5 5 0 0 1-5-4.5z" fill="var(--esp)"/><path d="M25.3 39h27.4l-2.4 20.5a3.5 3.5 0 0 1-3.5 3h-15.6a3.5 3.5 0 0 1-3.5-3z" fill="#c9f135" stroke="none"/><path d="M23 27h32l-3.5 33a5 5 0 0 1-5 4.5h-15a5 5 0 0 1-5-4.5zM36 27l-4-13"/><path d="m33 45 7-2 2 7-7 2z" fill="var(--esp)" stroke-width="2"/><circle cx="55" cy="25" r="10" fill="#c9f135"/><path d="M55 18v14M49 21.5l12 7M61 21.5l-12 7" stroke-width="1.8"/>',
  batata:
    '<g fill="#c9f135"><path d="M26 24h6v24h-6z" transform="rotate(-8 29 40)"/><path d="M32 17h6v28h-6z" transform="rotate(-2 35 40)"/><path d="M39 21h6v26h-6z" transform="rotate(3 42 40)"/><path d="M46 17h6v28h-6z" transform="rotate(9 49 40)"/></g><path d="M22 37q18 9 36 0l-4 25a4 4 0 0 1-4 3H30a4 4 0 0 1-4-3z" fill="#12120f"/>',
  caneca:
    '<g transform="translate(37 47) scale(1.08)"><path d="M-11-9h22v23a5 5 0 0 1-5 5H-6a5 5 0 0 1-5-5z" fill="#c9f135"/><path d="M11-3h4a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-4" fill="none"/><path d="M-12-8a6 6 0 0 1 1-11 8 8 0 0 1 14-3 6.5 6.5 0 0 1 9 7 5 5 0 0 1 0 7z" fill="var(--esp)"/></g><path d="M60 17l4-5M66 25l6-2M52 13l1-6"/>',
  presente:
    '<path d="M26 41h28v18a5 5 0 0 1-5 5H31a5 5 0 0 1-5-5z" fill="#c9f135"/><rect x="22" y="31" width="36" height="11" rx="4" fill="var(--esp)"/><path d="M40 31v33M40 31c-3-10-15-12-15-5 0 5 9 5 15 5zM40 31c3-10 15-12 15-5 0 5-9 5-15 5z"/>',
  lapis: '<path d="m27 53 2-10 22-22 8 8-22 22zM45 27l8 8"/>',
  nada: '<path d="M28 28 52 52M52 28 28 52"/>'
} as const

type Desenho = keyof typeof DESENHOS

/** As ofertas prontas, com o desenho de cada uma. */
export const OFERTAS_PRONTAS: readonly (readonly [string, string])[] = [
  ['Chopp em dobro', 'chopp'],
  ['Caipirinha pela metade', 'caipirinha'],
  ['Porção de batata grátis', 'batata'],
  ['10% no primeiro pedido', '10%']
]

export const ofertaPronta = (texto: string | null) =>
  OFERTAS_PRONTAS.find(([oferta]) => oferta === texto)?.[1]

/** O desenho do texto, ou o número que ele traz ("10%", "2×1"). */
export function desenhoDaOferta(texto: string | null): string {
  const t = texto?.trim() ?? ''
  if (!t) return 'nada'
  const pronta = ofertaPronta(t)
  if (pronta) return pronta
  const porcento = t.match(/(\d{1,3}) ?%/)
  if (porcento) return `${porcento[1]}%`
  const leve = t.match(/\b(\d) ?(?:por|x) ?(\d)\b/i)
  if (leve) return `${leve[1]}×${leve[2]}`
  if (/(chop|cerveja).*(dobro|dupl)/i.test(t)) return 'chopp'
  if (/chop|cerveja|rodada|balde/i.test(t)) return 'caneca'
  if (/caip|drink|dose|gin\b/i.test(t)) return 'caipirinha'
  if (/batata|frita/i.test(t)) return 'batata'
  return 'presente'
}

/** `desenho` é a chave de um desenho ou um texto curto, que vai em Anton. */
export function DesenhoDaOferta({ desenho }: { desenho: string }) {
  const traco = DESENHOS[desenho as Desenho]
  const base = {
    className: 'pm-desenho',
    viewBox: '0 0 80 80',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true
  } as const
  return traco ? (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: traço fixo da lista acima
    <svg {...base} dangerouslySetInnerHTML={{ __html: traco }} />
  ) : (
    <svg {...base}>
      <text
        x="40"
        y="51"
        textAnchor="middle"
        fontSize="30"
        fill="currentColor"
        stroke="none"
        style={{ fontFamily: 'var(--display)' }}
      >
        {desenho}
      </text>
    </svg>
  )
}
