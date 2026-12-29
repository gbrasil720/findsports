import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { usePathname } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import * as SplashScreen from 'expo-splash-screen'
import { createContext, useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  Easing,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { ACID, INK, LIVE, PALETTE, PAPER, usePalette } from '@/components/theme'
import { Text } from '@/components/ui'
import {
  ICON,
  LOCKUP,
  type SplashKind,
  type SplashPlan,
  sample,
  splashPlan,
  type Track
} from '@/lib/splash-timeline'

/**
 * Se a splash já saiu. A tela de baixo espera por isso para animar a
 * entrada, que senão tocaria escondida (`app/hoje.tsx`). Fora do provedor,
 * vale como saída.
 */
export const SplashDone = createContext(true)

/*
 * A splash do app, "bola em jogo" (dono, 29/12/2026): começa igual ao ícone,
 * no lugar da splash nativa (`app.json`), e termina com o anel abrindo como
 * janela para a primeira tela. A coreografia está em `lib/splash-timeline.ts`;
 * aqui só o desenho e o relógio, no thread de UI.
 */

/** O dia (de Brasília) da última completa: a primeira abertura do dia. */
const DAY_KEY = 'onside.splash-dia'

function todayKind(): SplashKind {
  const today = brasiliaDay(Date.now())
  try {
    if (SecureStore.getItem(DAY_KEY) === today) return 'curta'
  } catch {}
  SecureStore.setItemAsync(DAY_KEY, today).catch(() => {})
  return 'completa'
}

/** Para o navegador DEV: escolhe o que a próxima abertura mostra. */
export function nextSplash(kind: 'completa' | 'curta') {
  return (
    kind === 'completa'
      ? SecureStore.deleteItemAsync(DAY_KEY)
      : SecureStore.setItemAsync(DAY_KEY, brasiliaDay(Date.now()))
  ).catch(() => {})
}

/** Quanto a janela espera a primeira tela antes de abrir assim mesmo. */
const MAX_WAIT = 2500

/*
 * O relógio anda em linha reta e sempre: com menos movimento a coreografia
 * já é a calma (só esmaece), e o Reanimated, que por padrão segue o sistema,
 * pularia direto para o fim.
 */
const tick = (duration: number) => ({
  duration,
  easing: Easing.linear,
  reduceMotion: ReduceMotion.Never
})

/*
 * O nome sobe de trás de uma linha. Na marca, ONSIDE tem `line-height: .9`;
 * no iOS a Anton não leva `lineHeight` menor que a natural (corta o topo),
 * então a letra fica na altura natural e a máscara corta: a base cai no
 * mesmo ponto da marca, (0,9 em + subida − descida) / 2 abaixo do topo da
 * linha. A subida e a descida são as da tabela `hhea` da fonte.
 */
const ASCENT = 2409 / 2048
const DESCENT = 674 / 2048
const BASELINE = (0.9 + ASCENT - DESCENT) / 2
/** A máscara passa um pouco acima da linha, para o O, que sobe além das outras. */
const OVER = 0.16
/** De onde cada letra sobe: 112% da linha, abaixo da máscara. */
const RISE = 1.12 * LOCKUP.line

export function Splash({
  onDone,
  appScale
}: {
  onDone: () => void
  /** A escala da primeira tela, que assenta enquanto a janela abre. */
  appScale: SharedValue<number>
}) {
  const window = useWindowDimensions()
  const palette = usePalette()
  const reduced = useReducedMotion()
  // Qual splash sai é escolhido uma vez, na abertura. O desenho acompanha a
  // tela: girar o iPad no meio refaz o centro e a janela, não o relógio.
  const [kind] = useState(() => (reduced ? 'calma' : todayKind()))
  const plan = useMemo(
    () => splashPlan(kind, window.width, window.height),
    [kind, window.width, window.height]
  )
  const clock = useSharedValue(0)
  const pathname = usePathname()
  const [held, setHeld] = useState(false)
  const [late, setLate] = useState(false)
  // A primeira tela chegou quando a abertura (`app/index.tsx`) já levou a
  // pessoa para ela.
  const landed = pathname !== '/' || late
  const started = useRef(false)
  const opened = useRef(false)

  const colors = palette.dark
    ? { bg: INK, fg: ACID, ball: PALETTE.dark.live, text: PAPER }
    : { bg: ACID, fg: INK, ball: LIVE, text: INK }

  // O mesmo quadro da splash nativa já está na tela: ela pode sair, e o
  // relógio anda até a espera do gol.
  const start = () => {
    if (started.current) return
    started.current = true
    SplashScreen.hideAsync()
      .catch(() => {})
      .finally(() => {
        if (plan.hold === 0) setHeld(true)
        else
          clock.set(
            withTiming(plan.hold, tick(plan.hold), (finished) => {
              if (finished) scheduleOnRN(setHeld, true)
            })
          )
      })
  }

  useEffect(() => {
    const timer = setTimeout(() => setLate(true), MAX_WAIT)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!held || !landed || opened.current) return
    opened.current = true
    clock.set(
      withTiming(plan.end, tick(plan.end - plan.hold), (finished) => {
        if (finished) scheduleOnRN(onDone)
      })
    )
  }, [held, landed, clock, plan, onDone])

  useAnimatedReaction(
    () => sample(plan.app, 's', clock.get()),
    (scale) => appScale.set(scale)
  )

  const stage = useAnimatedStyle(() => ({
    opacity: sample(plan.stage, 'o', clock.get())
  }))
  const group = useAnimatedStyle(() => {
    const ms = clock.get()
    return {
      transform: [
        { translateY: sample(plan.group, 'y', ms) },
        { scale: sample(plan.group, 's', ms) }
      ]
    }
  })
  const fill = useAnimatedStyle(() => ({
    opacity: sample(plan.fill, 'o', clock.get())
  }))
  const wrap = useAnimatedStyle(() => {
    const ms = clock.get()
    const x = sample(plan.wrap, 'x', ms)
    return {
      transform: [
        { translateX: x },
        { translateY: x },
        { scale: sample(plan.wrap, 's', ms) }
      ]
    }
  })
  const ring = useAnimatedStyle(() => ({
    opacity: sample(plan.ring, 'o', clock.get())
  }))
  const ripple = useAnimatedStyle(() => {
    const ms = clock.get()
    return {
      opacity: sample(plan.ripple, 'o', ms),
      transform: [{ scale: sample(plan.ripple, 's', ms) }]
    }
  })
  // A bola: o lugar na assinatura, a diagonal (para fora no quique, para o
  // centro no gol), a profundidade do mergulho e o sumiço.
  const ball = useAnimatedStyle(() => {
    const ms = clock.get()
    const d = sample(plan.dive, 'd', ms) / Math.SQRT2
    return {
      opacity: sample(plan.fade, 'o', ms),
      transform: [
        { translateX: sample(plan.glide, 'x', ms) },
        { translateY: sample(plan.glide, 'y', ms) },
        { scale: sample(plan.glide, 's', ms) },
        { translateX: d },
        { translateY: d },
        { scale: sample(plan.depth, 's', ms) }
      ]
    }
  })
  // Amassa na mesma diagonal: `a` ao longo dela, `c` de través, a partir do
  // lado da bola virado para o centro do anel.
  const squash = useAnimatedStyle(() => {
    const ms = clock.get()
    return {
      transform: [
        { rotate: '45deg' },
        { scaleX: sample(plan.squash, 'a', ms) },
        { scaleY: sample(plan.squash, 'c', ms) },
        { rotate: '-45deg' }
      ]
    }
  })

  const { x: cx, y: cy } = plan.center
  const outer = ICON.hole + plan.iris
  const hole = ICON.hole + 1
  const r = ICON.ball
  return (
    <Animated.View
      accessible
      accessibilityLabel="Onside"
      onLayout={start}
      style={[StyleSheet.absoluteFill, stage]}
    >
      {/* O ícone em tela cheia, montado como uma íris: a borda na cor do
          fundo tem um furo do tamanho do miolo do anel, que o disco tampa até
          a janela abrir. */}
      <Animated.View style={[styles.anchor, { left: cx, top: cy }, group]}>
        <View
          style={{
            position: 'absolute',
            left: -outer,
            top: -outer,
            width: 2 * outer,
            height: 2 * outer,
            borderRadius: outer,
            borderWidth: plan.iris,
            borderColor: colors.bg
          }}
        />
        <Animated.View
          style={[
            {
              position: 'absolute',
              left: -hole,
              top: -hole,
              width: 2 * hole,
              height: 2 * hole,
              borderRadius: hole,
              backgroundColor: colors.bg
            },
            fill
          ]}
        />
        <Animated.View style={[styles.anchor, wrap]}>
          <Animated.View
            style={[
              {
                position: 'absolute',
                left: -ICON.outer,
                top: -ICON.outer,
                width: 2 * ICON.outer,
                height: 2 * ICON.outer,
                borderRadius: ICON.outer,
                borderWidth: ICON.stroke,
                borderColor: colors.fg
              },
              ring
            ]}
          />
        </Animated.View>
      </Animated.View>
      {/* A onda do toque, atrás da bola. */}
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: cx + ICON.offset - r,
            top: cy + ICON.offset - r,
            width: 2 * r,
            height: 2 * r,
            borderRadius: r,
            borderWidth: 1.6,
            borderColor: colors.fg
          },
          ripple
        ]}
      />
      <View
        style={[
          styles.anchor,
          { left: cx + ICON.offset, top: cy + ICON.offset }
        ]}
      >
        <Animated.View style={[styles.anchor, ball]}>
          <Animated.View
            style={[
              {
                position: 'absolute',
                left: -r,
                top: -r,
                width: 2 * r,
                height: 2 * r,
                borderRadius: r,
                backgroundColor: colors.ball,
                transformOrigin: '14.64% 14.64%'
              },
              squash
            ]}
          />
        </Animated.View>
      </View>
      {plan.kind === 'completa' ? (
        <Word plan={plan} clock={clock} colors={colors} />
      ) : null}
    </Animated.View>
  )
}

/** ONSIDE e o quadrado vermelho, como na assinatura da marca. */
function Word({
  plan,
  clock,
  colors
}: {
  plan: SplashPlan
  clock: SharedValue<number>
  colors: { text: string; ball: string }
}) {
  const exit = useAnimatedStyle(() => {
    const ms = clock.get()
    return {
      opacity: sample(plan.word, 'o', ms),
      transform: [{ translateY: sample(plan.word, 'y', ms) }]
    }
  })
  const square = useAnimatedStyle(() => {
    const ms = clock.get()
    return {
      opacity: sample(plan.square, 'o', ms),
      transform: [{ scale: sample(plan.square, 's', ms) }]
    }
  })
  return (
    <Animated.View
      style={[
        styles.word,
        {
          top: plan.wordTop - OVER * LOCKUP.font,
          height: LOCKUP.line + OVER * LOCKUP.font
        },
        exit
      ]}
    >
      {[...'ONSIDE'].map((letter, i) => (
        <Letter
          key={letter}
          letter={letter}
          rise={plan.letters[i] as Track}
          clock={clock}
          color={colors.text}
        />
      ))}
      <Animated.View
        style={[styles.square, { backgroundColor: colors.ball }, square]}
      />
    </Animated.View>
  )
}

function Letter({
  letter,
  rise,
  clock,
  color
}: {
  letter: string
  rise: Track
  clock: SharedValue<number>
  color: string
}) {
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: sample(rise, 'y', clock.get()) * RISE }]
  }))
  return (
    <View style={styles.mask}>
      <Animated.View style={[styles.glyph, style]}>
        <Text maxFontSizeMultiplier={1} style={[styles.letter, { color }]}>
          {letter}
        </Text>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  // Um ponto: as peças se desenham em volta dele, e a escala é em volta dele.
  anchor: { position: 'absolute', left: 0, top: 0, width: 0, height: 0 },
  word: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end'
  },
  mask: { height: LOCKUP.line + OVER * LOCKUP.font, overflow: 'hidden' },
  glyph: { marginTop: (OVER + BASELINE - ASCENT) * LOCKUP.font },
  letter: {
    fontFamily: 'Anton',
    fontSize: LOCKUP.font,
    includeFontPadding: false
  },
  square: {
    width: LOCKUP.square,
    height: LOCKUP.square,
    marginLeft: LOCKUP.squareGap,
    marginBottom: LOCKUP.squareLift
  }
})
