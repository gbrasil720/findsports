import {
  type GlassEffectStyleConfig,
  GlassView,
  isLiquidGlassAvailable
} from 'expo-glass-effect'
import { StyleSheet, View, type ViewProps } from 'react-native'
import Animated, {
  type SharedValue,
  useAnimatedProps
} from 'react-native-reanimated'
import { PALETTE } from '@/components/theme'

/*
 * O liquid glass do design (o que flutua: "Pular", cards sobre mapa e foto).
 * No iOS 26 é o vidro do sistema, pelo `expo-glass-effect`, tingido com a
 * cor do design. Onde ele não existe (Android, iOS anterior) é a mesma cor,
 * mais opaca, já que sem o desfoque a translúcida some no fundo.
 */

export const LIQUID = isLiquidGlassAvailable()

const TINT = {
  light: 'rgba(255,255,255,.34)',
  dark: 'rgba(36,36,32,.40)'
}
// O menu das abas é lido por cima de mapa e lista: papel e tinta mais
// fechados que os do vidro dos botões.
const MENU_TINT = {
  light: 'rgba(241,238,230,.62)',
  dark: 'rgba(18,18,15,.62)'
}

type GlassProps = ViewProps & {
  tone: 'light' | 'dark'
  /** Responde ao toque (botão). */
  interactive?: boolean
  /** Cor do vidro no lugar da do tom: o vermelho de "Ao vivo", o acid do Elite. */
  tint?: string
  /** O vidro de menu: sempre "regular" (desfoca o fundo) e mais fechado. */
  menu?: boolean
  /** O vidro da barra de abas: desfoca o fundo como o de menu, com a cor do tom. */
  bar?: boolean
}

export function Glass({
  tone,
  interactive,
  tint,
  menu,
  bar,
  style,
  ...props
}: GlassProps) {
  if (LIQUID) {
    return (
      <GlassView
        // Claro em "regular": o "clear" some sobre o papel liso (o voltar
        // ficava só a seta); o escuro fica "clear", sobre foto e mapa.
        glassEffectStyle={tone === 'light' || menu || bar ? 'regular' : 'clear'}
        colorScheme={tone}
        tintColor={tint ?? (menu ? MENU_TINT : TINT)[tone]}
        isInteractive={interactive}
        style={style}
        {...props}
      />
    )
  }
  return (
    <View
      style={[
        fallback[tone],
        // Sem desfoque, menu translúcido não se lê.
        (menu || bar) && { backgroundColor: PALETTE[tone].card },
        tint ? { backgroundColor: tint } : null,
        style
      ]}
      {...props}
    />
  )
}

const AnimatedGlass = Animated.createAnimatedComponent(GlassView)
const LENS_ON: GlassEffectStyleConfig = {
  style: 'clear',
  animate: true,
  animationDuration: 0.15
}
const LENS_OFF: GlassEffectStyleConfig = {
  style: 'none',
  animate: true,
  animationDuration: 0.2
}

/**
 * A lente que segue o dedo (barra de abas): o vidro do sistema, que dobra a luz
 * do que está embaixo. Entra e sai pelo próprio efeito, nunca por opacidade,
 * que o vidro não desenha. Sem vidro no sistema, não existe.
 */
export function Lens({
  on,
  tone,
  style
}: {
  on: SharedValue<boolean>
  tone: 'light' | 'dark'
  style?: ViewProps['style']
}) {
  // Sem estado do React: soltar numa tela pesada segurava a lente até ela montar.
  const effect = useAnimatedProps(() => ({
    glassEffectStyle: on.get() ? LENS_ON : LENS_OFF
  }))
  if (!LIQUID) return null
  return (
    <AnimatedGlass
      animatedProps={effect as object}
      colorScheme={tone}
      style={style}
    />
  )
}

const fallback = StyleSheet.create({
  light: {
    backgroundColor: 'rgba(255,255,255,.78)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,.9)',
    shadowColor: '#12120f',
    shadowOpacity: 0.25,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6
  },
  dark: {
    backgroundColor: 'rgba(30,30,27,.62)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,.24)'
  }
})
