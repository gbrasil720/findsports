import { type ReactNode, useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming
} from 'react-native-reanimated'
import { SWAP } from '@/components/motion'
import {
  ACID,
  Icon,
  INK,
  LIVE,
  MAX_FONT_SCALE,
  Text,
  text
} from '@/components/ui'
import { AiIcon } from './icons'
import { MascotStill } from './mascot'
import type { AiPalette } from './theme'

/*
 * Cabeçalho da busca com IA (rodada 5, `.iah`): o ícone num ladrilho de
 * tinta, "Busca com IA" e o status em mono com o ponto (oliva no claro, acid
 * no escuro; pulsando enquanto pensa). "+" começa outra conversa, o relógio
 * abre as anteriores, "×" fecha a folha. Os botões são sólidos: vidro só no que é do sistema.
 */
export function AiHeader({
  status,
  busy,
  quiet,
  down,
  palette,
  onNew,
  onHistory,
  onClose
}: {
  status: string
  busy: boolean
  /** Fora do ar: a pílula vermelha no lugar do status (TestFlight 13). */
  down?: boolean
  /** Limite ou fora do ar: o ponto apaga. */
  quiet?: boolean
  palette: AiPalette
  onNew?: () => void
  /** Nova conversa: só com uma conversa na tela (TestFlight 14, 0A). */
  /** Conversas anteriores (TestFlight 13, opção A). */
  onHistory?: () => void
  onClose: () => void
}) {
  return (
    <View style={styles.head}>
      <View
        style={[
          styles.tile,
          { backgroundColor: palette.dark ? '#26261f' : palette.mark }
        ]}
      >
        <MascotStill size={36} asleep={down} ink={!palette.dark} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
          style={[text(17, 'Bold', 1.3), { color: palette.ink }]}
        >
          Jules, a IA da Onside
        </Text>
        {down ? (
          <View
            accessibilityLabel="Fora do ar"
            style={[
              styles.down,
              {
                backgroundColor: palette.downBg
              }
            ]}
          >
            <View style={styles.downDot} />
            <Text
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[styles.downText, { color: palette.downText }]}
            >
              FORA DO AR
            </Text>
          </View>
        ) : (
          <View style={styles.status}>
            <StatusDot busy={busy} quiet={quiet} dark={palette.dark} />
            {/* A frase troca com um esmaecer curto. */}
            <Animated.Text
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              key={status}
              entering={SWAP}
              numberOfLines={1}
              style={[styles.statusText, { color: palette.muted }]}
            >
              {status}
            </Animated.Text>
          </View>
        )}
      </View>
      {/* Botões a 8 um do outro e 38 de lado (TestFlight 14, 0A): com o
          "+" e o relógio juntos, o título ainda respira. */}
      <View style={styles.buttons}>
        {onNew ? (
          <RoundButton
            icon="plus"
            label="Nova conversa"
            palette={palette}
            size={38}
            onPress={onNew}
          />
        ) : null}
        {onHistory ? (
          <RoundButton
            icon="history"
            label="Conversas"
            palette={palette}
            size={38}
            onPress={onHistory}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar"
          hitSlop={6}
          onPress={onClose}
        >
          <Round palette={palette} size={38}>
            <Icon name="close" size={19} color={palette.ink} />
          </Round>
        </Pressable>
      </View>
    </View>
  )
}

/** O ponto do status; pensando, pulsa (1,2 s). Com menos movimento, parado. */
function StatusDot({
  busy,
  quiet,
  dark
}: {
  busy: boolean
  quiet?: boolean
  dark: boolean
}) {
  const reduced = useReducedMotion()
  const fade = useSharedValue(1)
  useEffect(() => {
    if (!busy || reduced) {
      cancelAnimation(fade)
      fade.set(1)
      return
    }
    fade.set(
      withRepeat(
        withTiming(0.35, { duration: 600, easing: Easing.inOut(Easing.ease) }),
        -1,
        true
      )
    )
  }, [busy, reduced, fade])
  const style = useAnimatedStyle(() => ({ opacity: fade.get() }))
  return (
    <Animated.View
      style={[
        styles.dot,
        {
          backgroundColor: quiet
            ? 'transparent'
            : busy || dark
              ? ACID
              : '#7f9a12'
        },
        quiet && { borderWidth: 1, borderColor: '#aaa9a4' },
        style
      ]}
    />
  )
}

/**
 * O cabeçalho da busca com IA em tela cheia (Adaptativo 03, chatHead):
 * voltar, o ícone com "Busca com IA" e "+". O status do celular não entra.
 */
export function AiTopBar({
  palette,
  onBack,
  onNew
}: {
  palette: AiPalette
  onBack?: () => void
  onNew?: () => void
}) {
  return (
    <View style={styles.bar}>
      {onBack ? (
        <RoundButton
          icon="back"
          label="Voltar"
          palette={palette}
          onPress={onBack}
        />
      ) : null}
      <View style={styles.barTitle}>
        <View
          style={[
            styles.barFace,
            !palette.dark && { backgroundColor: palette.mark }
          ]}
        >
          <MascotStill size={22} ink={!palette.dark} />
        </View>
        <Text style={[text(17, 'Bold', 1.3), { color: palette.ink }]}>
          Jules
        </Text>
      </View>
      {onNew ? (
        <RoundButton
          icon="plus"
          label="Nova conversa"
          palette={palette}
          onPress={onNew}
        />
      ) : null}
    </View>
  )
}

/** Voltar ou "+" no vidro redondo (40 no design; 56 na faixa do Duo). */
export function RoundButton({
  icon,
  label,
  palette,
  size = 40,
  onPress
}: {
  icon: 'back' | 'plus' | 'history'
  label: string
  palette: AiPalette
  size?: number
  onPress: () => void
}) {
  const glyph = Math.round(size * 0.45)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
    >
      <Round palette={palette} size={size}>
        {icon === 'plus' ? (
          <AiIcon name="plus" size={glyph} color={palette.ink} />
        ) : icon === 'history' ? (
          <AiIcon
            name="history"
            size={glyph}
            color={palette.ink}
            accent={palette.accent}
          />
        ) : (
          <Icon name="back" size={glyph} color={palette.ink} />
        )}
      </Round>
    </Pressable>
  )
}

/** O botão redondo do cabeçalho: sólido, na cor de chip (`.rb` sem sombra). */
export function Round({
  palette,
  size = 40,
  children
}: {
  palette: AiPalette
  size?: number
  children: ReactNode
}) {
  return (
    <View
      style={[
        styles.round,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: palette.mark
        }
      ]}
    >
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // A taça é acid: no claro, precisa do ladrilho de tinta para aparecer.
  barFace: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center'
  },
  barTitle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 14,
    paddingBottom: 8,
    paddingHorizontal: 16
  },
  tile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center'
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12.5,
    flexShrink: 1
  },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  down: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 22,
    marginTop: 3,
    paddingHorizontal: 9,
    borderRadius: 11
  },
  downDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: LIVE
  },
  downText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.9
  },
  round: { alignItems: 'center', justifyContent: 'center' }
})
