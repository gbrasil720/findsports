import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming
} from 'react-native-reanimated'
import { HardShadow } from '@/components/explore'
import { enterAt, ScalePress, usePress } from '@/components/motion'
import {
  DISPLAY_FONT_SCALE,
  Icon,
  PillButton,
  Text,
  Title,
  text
} from '@/components/ui'
import { type Recent, recentMeta } from '@/lib/ai-chat'
import { MascotStill } from './mascot'
import type { AiPalette } from './theme'

/*
 * Início da conversa (ConversationEmptyState, 24a): o título, os quatro
 * cartões de sugestão (tocar envia a pergunta) e os recentes guardados no
 * aparelho (tocar reabre a conversa).
 */

export const STARTERS = [
  {
    icon: 'tv',
    question: 'Corinthians hoje com telão perto',
    tag: 'Jogo + lugar'
  },
  {
    icon: 'outdoor',
    question: 'Lugar tranquilo pra F1 domingo cedo',
    tag: 'Clima'
  },
  { icon: 'crew', question: 'Onde a Resenha da Firma vai hoje', tag: 'Amigos' },
  {
    icon: 'ticket',
    question: 'Bar com oferta da casa até 3 km',
    tag: 'Vantagem'
  }
] as const

// Entradas como constante de módulo: a tela renderiza a cada letra digitada.
const START_IN = Array.from({ length: 6 }, (_, i) => enterAt(i, false))

export function Start({
  recents,
  now,
  notice,
  palette,
  onAsk,
  onRecent
}: {
  recents: Recent[]
  now: number
  /** Limite ou fora do ar: a frase no lugar do subtítulo, sem cartões. */
  notice: string | null
  palette: AiPalette
  onAsk: (question: string) => void
  onRecent: (recent: Recent) => void
}) {
  return (
    <View style={{ gap: 14 }}>
      <Animated.View entering={START_IN[0]} style={styles.intro}>
        <Title
          lines={[['O que você'], ['quer ', 'assistir?']]}
          size={38}
          color={palette.ink}
          accentColor={palette.hot}
        />
        <Text
          style={[
            text(14.5, 'Regular', 1.45),
            { color: notice ? palette.ink : palette.muted }
          ]}
        >
          {notice ??
            'Fale do jeito que falaria com um amigo. Eu procuro, comparo e explico.'}
        </Text>
      </Animated.View>
      {notice ? null : (
        <View style={styles.grid}>
          {STARTERS.map((s, i) => (
            <Animated.View
              key={s.question}
              entering={START_IN[1 + i]}
              style={styles.cell}
            >
              <Starter
                starter={s}
                palette={palette}
                onPress={() => onAsk(s.question)}
              />
            </Animated.View>
          ))}
        </View>
      )}
      {recents.length ? (
        <Animated.View entering={START_IN[5]}>
          <Text style={[text(13, 'SemiBold', 1.4), { color: palette.muted }]}>
            Recentes
          </Text>
          {recents.map((r, i) => (
            <ScalePress
              key={r.id}
              to={0.98}
              accessibilityRole="button"
              accessibilityLabel={`Reabrir: ${r.title}`}
              onPress={() => onRecent(r)}
              style={[
                styles.recent,
                i
                  ? {
                      borderTopWidth: 1,
                      borderTopColor: palette.dark
                        ? palette.line
                        : palette.outline
                    }
                  : null
              ]}
            >
              <Icon name="chat" size={18} color={palette.muted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={[text(14, 'SemiBold', 1.4), { color: palette.ink }]}
                  numberOfLines={1}
                >
                  {r.title}
                </Text>
                <Text
                  style={[text(12, 'Regular', 1.4), { color: palette.muted }]}
                >
                  {recentMeta(r, now)}
                </Text>
              </View>
              <Icon name="next" size={12} color={palette.muted} />
            </ScalePress>
          ))}
        </Animated.View>
      ) : null}
    </View>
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

/** Cartão de sugestão: afunda até cobrir a sombra dura, que fica parada. */
function Starter({
  starter,
  palette,
  onPress
}: {
  starter: (typeof STARTERS)[number]
  palette: AiPalette
  onPress: () => void
}) {
  const press = usePress(4, 4)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={starter.question}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={{ flex: 1 }}
    >
      <HardShadow color={palette.shadow} offset={4} radius={7} />
      <Animated.View
        style={[
          styles.starter,
          { backgroundColor: palette.card, borderColor: palette.ring },
          press.style
        ]}
      >
        <Icon
          name={starter.icon}
          size={22}
          color={palette.ink}
          accent={palette.accent}
        />
        <Text style={[text(14, 'SemiBold', 1.3), { color: palette.ink }]}>
          {starter.question}
        </Text>
        <Text
          style={[
            text(11.5, 'Regular', 1.4),
            { color: palette.muted, marginTop: 'auto' }
          ]}
        >
          {starter.tag}
        </Text>
      </Animated.View>
    </Pressable>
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
  intro: { gap: 6, marginTop: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // Duas colunas: (largura − 8) / 2; o flexGrow fecha a conta.
  cell: { width: '48%', flexGrow: 1 },
  starter: {
    flex: 1,
    gap: 10,
    padding: 13,
    borderRadius: 7,
    borderWidth: 1
  },
  recent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11
  }
})
