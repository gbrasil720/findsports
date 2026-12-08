import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming
} from 'react-native-reanimated'
import { enterAt, ScalePress } from '@/components/motion'
import {
  DISPLAY_FONT_SCALE,
  PillButton,
  Text,
  text
} from '@/components/ui'
import { type Recent, recentMeta } from '@/lib/ai-chat'
import { AiIcon } from './icons'
import { MascotStill } from './mascot'
import type { AiPalette } from './theme'

/*
 * Início da conversa (TestFlight 13, "D simples"): o Jules, "Pergunta que eu
 * acho" e o campo logo abaixo, no meio da folha. Os exemplos trocam no
 * placeholder do campo (`STARTERS`), sem cartões; a última conversa fica numa
 * linha discreta embaixo do campo (`Resume`).
 */

const STARTERS = [
  'Corinthians hoje com telão perto',
  'Lugar tranquilo pra F1 domingo cedo',
  'Bar com oferta da casa até 3 km',
  'Onde a galera vai ver o jogo hoje',
  'Bar com área externa pra ver futebol'
]

/** Os exemplos do campo; com time no perfil, o primeiro é com ele. */
export function startExamples(team: string | null) {
  return team
    ? [`${team} hoje com telão perto`, ...STARTERS.slice(1)]
    : STARTERS
}

// Entradas como constante de módulo: a tela renderiza a cada letra digitada.
const START_IN = Array.from({ length: 3 }, (_, i) => enterAt(i, false))

export function StartTitle({
  notice,
  palette
}: {
  /** Limite: a frase embaixo do título. */
  notice: string | null
  palette: AiPalette
}) {
  return (
    <Animated.View entering={START_IN[1]} style={styles.startText}>
      <View accessible accessibilityRole="header">
        <Text
          maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
          style={[styles.asleepTitle, { color: palette.ink }]}
        >
          Pergunta
        </Text>
        <Text
          maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
          style={[styles.asleepTitle, { color: palette.ink }]}
        >
          que eu <Text style={{ color: palette.hot }}>acho</Text>
        </Text>
      </View>
      {notice ? (
        <Text
          style={[
            text(14.5, 'Regular', 1.45),
            { color: palette.ink, textAlign: 'center' }
          ]}
        >
          {notice}
        </Text>
      ) : null}
    </Animated.View>
  )
}

/** A última conversa, para retomar: uma linha, sem lista. */
export function Resume({
  recent,
  now,
  palette,
  onPress
}: {
  recent: Recent
  now: number
  palette: AiPalette
  onPress: () => void
}) {
  return (
    <ScalePress
      to={0.98}
      accessibilityRole="button"
      accessibilityLabel={`Retomar: ${recent.title}`}
      onPress={onPress}
      style={styles.resume}
    >
      <AiIcon
        name="talk"
        size={16}
        color={palette.muted}
        accent={palette.accent}
      />
      <Text
        numberOfLines={1}
        style={[
          text(13, 'Regular', 1.4),
          { color: palette.muted, flexShrink: 1 }
        ]}
      >
        Retomar · <Text style={{ color: palette.ink }}>{recent.title}</Text> ·{' '}
        {recentMeta(recent, now)}
      </Text>
    </ScalePress>
  )
}

/**
 * O Jules fora do ar (TestFlight 13, opção A, "O Jules dormindo"): a taça
 * cinza com "zz" e o aviso em letra grande; o botão para a busca normal
 * fica no rodapé (`AsleepAction`). Sem campo nem chips: nada ali funcionaria.
 */
export function Asleep({
  palette,
  minHeight
}: {
  palette: AiPalette
  /** A altura livre entre o cabeçalho e o botão: o conjunto fica no meio. */
  minHeight: number
}) {
  // Dormindo: a taça respira devagar (3,2 s) e os "z" sobem e somem um
  // depois do outro. Com menos movimento, tudo parado.
  const reduced = useReducedMotion()
  const breath = useSharedValue(0)
  useEffect(() => {
    if (reduced) return
    breath.set(
      withRepeat(
        withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.sin) }),
        -1,
        true
      )
    )
  }, [reduced, breath])
  const body = useAnimatedStyle(() => ({
    transform: [
      { translateY: breath.get() * 3 },
      { scaleY: 1 - breath.get() * 0.025 }
    ]
  }))
  return (
    <View style={[styles.asleep, { minHeight }]}>
      <Animated.View entering={START_IN[0]} style={styles.asleepFace}>
        <Animated.View style={body}>
          <MascotStill size={150} asleep />
        </Animated.View>
        <Z delay={0} size={22} x={-4} color={palette.muted} still={reduced} />
        <Z
          delay={1100}
          size={30}
          x={14}
          color={palette.muted}
          still={reduced}
        />
      </Animated.View>
      <Animated.View entering={START_IN[1]} style={styles.asleepText}>
        <View accessible accessibilityRole="header">
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[styles.asleepTitle, { color: palette.ink }]}
          >
            O Jules está
          </Text>
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[
              styles.asleepTitle,
              { color: palette.dark ? '#ff5a36' : '#e8320c' }
            ]}
          >
            fora do ar
          </Text>
        </View>
        <Text style={[text(16, 'Regular', 1.4), { color: palette.muted }]}>
          A busca normal funciona.
        </Text>
      </Animated.View>
    </View>
  )
}

/**
 * Um "z" do sono: nasce perto da taça, sobe 22 pt e some (2,2 s, linear na
 * subida para não parecer que cai). Parado, fica no meio do caminho.
 */
function Z({
  delay,
  size,
  x,
  color,
  still
}: {
  delay: number
  size: number
  x: number
  color: string
  still: boolean
}) {
  const t = useSharedValue(still ? 0.5 : 0)
  useEffect(() => {
    if (still) return
    t.set(
      withDelay(
        delay,
        withRepeat(
          withTiming(1, { duration: 2200, easing: Easing.linear }),
          -1,
          false
        )
      )
    )
  }, [still, delay, t])
  const style = useAnimatedStyle(() => {
    const v = t.get()
    return {
      opacity: still ? 1 : v < 0.25 ? v / 0.25 : 1 - (v - 0.25) / 0.75,
      transform: [{ translateX: x + v * 6 }, { translateY: -v * 22 }]
    }
  })
  return (
    <Animated.Text
      importantForAccessibility="no"
      accessibilityElementsHidden
      maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
      style={[styles.zz, { color, fontSize: size }, style]}
    >
      z
    </Animated.Text>
  )
}

/** O botão do rodapé no Jules fora do ar: a busca normal. */
export function AsleepAction({ onPress }: { onPress: () => void }) {
  return (
    <Animated.View entering={START_IN[2]} style={styles.asleepAction}>
      <PillButton label="Buscar bares" leading="search" onPress={onPress} />
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  // Um pouco acima do meio: o centro ótico, com o botão pesando embaixo.
  asleep: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 28,
    paddingBottom: 32
  },
  asleepFace: { width: 150, height: 150 },
  asleepText: { alignItems: 'center', gap: 14 },
  // Anton: margem negativa no lugar de `lineHeight` menor (corta o topo).
  asleepTitle: {
    fontFamily: 'Anton',
    fontSize: 46,
    letterSpacing: -0.9,
    marginVertical: -11,
    textAlign: 'center',
    textTransform: 'uppercase'
  },
  asleepAction: { paddingHorizontal: 16, paddingBottom: 10 },
  zz: {
    position: 'absolute',
    right: -14,
    top: 8,
    fontFamily: 'Anton',
    textTransform: 'uppercase'
  },
  startText: { alignItems: 'center', gap: 22 },
  resume: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 24
  }
})
