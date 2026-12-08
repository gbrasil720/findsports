import type { ColorValue } from 'react-native'
import Svg, { Circle } from 'react-native-svg'

/**
 * A marca da Onside (o anel e a bola) com as medidas do ícone oficial
 * (`apps/web/public/onside-icone-preto.png`, o mesmo do app e do favicon):
 * anel de 88 em 688 de diâmetro e a bola na linha do anel, a 45°. As cópias
 * desenhadas à mão saíam com o anel grosso (TestFlight 12, 08/12/2026).
 * `size` é a caixa inteira, anel e bola.
 */
export function OnsideMark({
  size,
  color,
  dot
}: {
  size: number
  color: ColorValue
  dot: ColorValue
}) {
  return (
    <Svg width={size} height={size} viewBox="15.5 15.5 688 688">
      <Circle
        cx={359.5}
        cy={359.5}
        r={300}
        fill="none"
        stroke={color}
        strokeWidth={88}
      />
      <Circle cx={575.5} cy={575.5} r={96} fill={dot} />
    </Svg>
  )
}
