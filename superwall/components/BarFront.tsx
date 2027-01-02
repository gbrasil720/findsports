import { signName } from './sign-name'

/*
 * A fachada do bar em traço, com o nome dele na placa. `data-plan` em quem a
 * contém decide a cena (`.bar-front` em design/base.css): no Starter só o bar,
 * no Pro a TV ligada e gente dentro e na porta, no Elite a calçada cheia.
 * O telhado fica vazio: o ícone do plano pousa em cima da placa.
 */
const Person = ({ x, up = 0 }: { x: number; up?: number }) => (
  <>
    <circle cx={x} cy={122 - up} r={7} />
    <path d={`M${x - 11} 176v-${30 + up}q0-10 11-10t11 10v${30 + up}`} />
  </>
)

const Seat = ({ x }: { x: number }) => (
  <>
    <circle cx={x} cy={153.5} r={4.2} />
    <path d={`M${x - 8.5} 166q0-6 8.5-6t8.5 6`} />
  </>
)

export function BarFront({ name }: { name: string }) {
  const { text, size } = signName(name)
  return (
    <svg className="bar-front" viewBox="0 -42 358 222" aria-hidden="true">
      <path d="M4 176h350M95 176v-63M263 176v-63" />
      <path d="M112 84V60h134v24" />
      <text x={179} y={77} fontSize={size}>
        {text}
      </text>
      <path d="M95 84h168l10 18H85zM85 102a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.84 0M119 84l-7 18M143 84l-4 18M167 84l-2 18M191 84l2 18M215 84l4 18M239 84l7 18" />
      <rect x={105} y={119} width={92} height={47} rx={3} />
      <path d="M211 176v-50q0-4 4-4h30q4 0 4 4v50M241 150v5" />
      <g data-from="pro">
        <rect x={127} y={124} width={48} height={21} rx={2} />
        <path d="M151 124v21M127 130h5v9h-5M175 130h-5v9h5" />
        <circle cx={151} cy={134.5} r={3.5} />
        <Seat x={130} />
        <Seat x={151} />
        <Seat x={172} />
        <Person x={288} />
        <Person x={314} up={5} />
      </g>
      <g data-from="elite">
        <Person x={18} />
        <Person x={44} up={6} />
        <Person x={70} up={1} />
        <Person x={340} up={1} />
      </g>
    </svg>
  )
}
