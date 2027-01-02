import { View } from 'react-native'
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg'
import { PlanMedal } from '@/components/plan-medal'
import { usePalette } from '@/components/theme'
import type { Plan } from '@/lib/owner'

/*
 * A fachada do bar em traço, com o nome dele na placa e o ícone do plano no
 * telhado. O plano enche o bar: Starter vazio, Pro com a TV ligada e gente
 * dentro e na porta, Elite com a calçada cheia. É o mesmo desenho dos paywalls
 * (`superwall/components/BarFront.tsx`): mudou lá, muda aqui.
 */

const Person = ({ x, up = 0 }: { x: number; up?: number }) => (
  <>
    <Circle cx={x} cy={122 - up} r={7} />
    <Path d={`M${x - 11} 176v-${30 + up}q0-10 11-10t11 10v${30 + up}`} />
  </>
)

const Seat = ({ x }: { x: number }) => (
  <>
    <Circle cx={x} cy={153.5} r={4.2} />
    <Path d={`M${x - 8.5} 166q0-6 8.5-6t8.5 6`} />
  </>
)

/** O nome que cabe na placa: a mesma regra de `superwall/components/sign-name.ts`. */
function signName(name: string) {
  const letters = [...name.trim()]
  if (letters.length <= 15) return { label: letters.join(''), size: 14 }
  if (letters.length <= 21) return { label: letters.join(''), size: 10.5 }
  return { label: `${letters.slice(0, 20).join('').trimEnd()}…`, size: 10.5 }
}

export function BarFront({
  name,
  plan,
  height = 214
}: {
  name: string
  plan: Plan
  height?: number
}) {
  const palette = usePalette()
  const { label, size } = signName(name || 'Seu bar')
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height, alignItems: 'center' }}
    >
      <Svg width="100%" height={height} viewBox="0 -42 358 222">
        <G
          fill="none"
          stroke={palette.ink}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <Path d="M4 176h350M95 176v-63M263 176v-63" />
          <Path d="M112 84V60h134v24" />
          <Path d="M95 84h168l10 18H85zM85 102a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.86 0a13.43 11 0 0 0 26.84 0M119 84l-7 18M143 84l-4 18M167 84l-2 18M191 84l2 18M215 84l4 18M239 84l7 18" />
          <Rect x={105} y={119} width={92} height={47} rx={3} />
          <Path d="M211 176v-50q0-4 4-4h30q4 0 4 4v50M241 150v5" />
          {plan === 'starter' ? null : (
            <>
              <Rect x={127} y={124} width={48} height={21} rx={2} />
              <Path d="M151 124v21M127 130h5v9h-5M175 130h-5v9h5" />
              <Circle cx={151} cy={134.5} r={3.5} />
              <Seat x={130} />
              <Seat x={151} />
              <Seat x={172} />
              <Person x={288} />
              <Person x={314} up={5} />
            </>
          )}
          {plan === 'elite' ? (
            <>
              <Person x={18} />
              <Person x={44} up={6} />
              <Person x={70} up={1} />
              <Person x={340} up={1} />
            </>
          ) : null}
        </G>
        <SvgText
          x={179}
          y={77}
          fill={palette.ink}
          fontFamily="Archivo-SemiBold"
          fontSize={size}
          textAnchor="middle"
        >
          {label}
        </SvgText>
      </Svg>
      {/* A placa começa a 46% da altura; a coroa não vai até o fim do quadro dela. */}
      <View
        style={{
          position: 'absolute',
          bottom: height * (plan === 'elite' ? 0.525 : 0.545)
        }}
      >
        <PlanMedal plan={plan} size={height * 0.475} />
      </View>
    </View>
  )
}
