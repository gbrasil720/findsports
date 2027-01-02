import { useQuery } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, Share, StyleSheet, View } from 'react-native'
import Animated, {
  type EntryExitAnimationFunction,
  FadeIn,
  useReducedMotion,
  withTiming
} from 'react-native-reanimated'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'
import { useColumn, useRoomy } from '@/components/layout'
import { Ladder } from '@/components/levels'
import { MedalImage } from '@/components/medal'
import { EASE, haptic } from '@/components/motion'
import { useOnline } from '@/components/offline-banner'
import {
  ACID,
  ErrorState,
  Icon,
  INK,
  PAPER,
  PillButton,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { amountLine } from '@/lib/achievements'
import { useSafeAreaInsets } from '@/lib/insets'
import type { MedalId } from '@/lib/medals'
import { trpc } from '@/lib/trpc'

/*
 * Subiu de nível (rodada 6, tela 2 à direita): o momento raro. O número novo
 * grande, a escada atualizada acendendo até ele e a medalha que fechou a
 * conta. Abre no lugar da medalha nova quando ela sobe o nível
 * (`components/achievement-watcher`). O círculo assenta (.9 → 1 e opacidade,
 * 300 ms) e os nós acendem um a um; com menos movimento, tudo parado.
 */

const CIRCLE_IN: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.9 }] },
    animations: {
      opacity: withTiming(1, { duration: 300, easing: EASE }),
      transform: [{ scale: withTiming(1, { duration: 300, easing: EASE }) }]
    }
  }
}
const TEXT_IN = FadeIn.delay(120).duration(240)

export default function LevelUp() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  // No tablet a comemoração e o botão ficam juntos, no meio da tela.
  const roomy = useRoomy()
  const reduced = useReducedMotion()
  useStatusBar('light')
  const { medalha } = useLocalSearchParams<{ medalha?: string }>()
  const online = useOnline()
  const mine = useQuery(trpc.achievements.mine.queryOptions())
  const level = mine.data?.level
  const medal = mine.data?.achievements.find((a) => a.id === medalha)
  useEffect(() => {
    if (level) haptic.success()
  }, [level])
  const close = () =>
    router.canGoBack() ? router.back() : router.replace('/voce/conquistas')
  const closeButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Fechar"
      hitSlop={8}
      onPress={close}
      style={styles.round}
    >
      <Icon name="close" size={20} color={PAPER} />
    </Pressable>
  )
  if (!level) {
    // Sem rede a consulta nem sai: é falha também, como na medalha.
    const failed = !mine.data && (mine.isError || !online)
    if (!failed) return <View style={styles.screen} />
    return (
      <View
        style={[
          styles.screen,
          // Sem rede, o X desce para a faixa "Sem internet" não o cobrir.
          {
            ...column(20),
            paddingTop: insets.top + (online ? 8 : 72)
          }
        ]}
      >
        <View style={styles.top}>{closeButton}</View>
        <ErrorState
          title="Não deu para abrir suas conquistas."
          error={mine.error}
          onRetry={mine.refetch}
          retrying={mine.isFetching}
          style={styles.failed}
        />
      </View>
    )
  }
  return (
    <View
      style={[
        styles.screen,
        {
          paddingTop: insets.top + 8,
          paddingBottom: insets.bottom + 24,
          ...column(20)
        }
      ]}
    >
      <View style={styles.top}>
        {closeButton}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Compartilhar"
          hitSlop={8}
          onPress={() =>
            Share.share({
              message: `Subi para o nível ${level.level} da Onside: ${level.name}. https://onside.sh`
            })
          }
          style={styles.round}
        >
          <Icon name="share" size={20} color={PAPER} />
        </Pressable>
      </View>
      <Text style={[styles.kicker, roomy && { marginTop: 'auto' }]}>
        SUBIU DE NÍVEL
      </Text>
      <View style={styles.glow}>
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <RadialGradient id="brilho" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={ACID} stopOpacity={0.25} />
              <Stop offset="0.68" stopColor={ACID} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#brilho)" />
        </Svg>
        <Animated.View
          entering={reduced ? undefined : CIRCLE_IN}
          style={styles.circle}
        >
          <Text style={styles.number}>{level.level}</Text>
        </Animated.View>
      </View>
      <Animated.View
        entering={reduced ? undefined : TEXT_IN}
        style={styles.copy}
      >
        <Text style={styles.name} numberOfLines={1} adjustsFontSizeToFit>
          {level.name}
        </Text>
        <Text style={[text(15, 'Regular', 1.45), styles.line]}>
          {level.unlocked} {level.unlocked === 1 ? 'conquista' : 'conquistas'}.
          {medal
            ? ` A ${medal.name} fechou a conta${medal.where ? (/^No /.test(medal.where) ? `, n${medal.where.slice(1)}` : `, no ${medal.where}`) : ''}.`
            : ''}
        </Text>
      </Animated.View>
      <View style={{ alignSelf: 'stretch' }}>
        <Ladder current={level.level} light />
      </View>
      {medal ? (
        <View style={styles.closer}>
          <MedalImage id={medal.id as MedalId} size={56} />
          <View>
            <Text style={styles.small}>A QUE FECHOU</Text>
            <Text style={[text(16, 'Bold', 1.25), { color: PAPER }]}>
              {medal.name}
            </Text>
            <Text style={styles.small}>{amountLine(medal)}</Text>
          </View>
        </View>
      ) : null}
      <View
        style={[styles.cta, roomy && { marginTop: 20, marginBottom: 'auto' }]}
      >
        <PillButton
          label="Ver minhas conquistas"
          onPress={() => router.dismissTo('/voce/conquistas')}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: INK,
    alignItems: 'center',
    gap: 12
  },
  top: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#26261f',
    alignItems: 'center',
    justifyContent: 'center'
  },
  kicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12,
    letterSpacing: 1.44,
    color: ACID,
    marginTop: 10
  },
  glow: {
    width: 170,
    height: 170,
    borderRadius: 85,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 6
  },
  circle: {
    width: 118,
    height: 118,
    borderRadius: 59,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#7f9a12',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 6 }
  },
  // Anton 72/1: margem negativa no lugar do entrelinha curto.
  number: {
    fontFamily: 'Anton',
    fontSize: 72,
    color: INK,
    marginVertical: -17.5
  },
  copy: { alignItems: 'center', gap: 8, alignSelf: 'stretch' },
  name: {
    fontFamily: 'Anton',
    fontSize: 54,
    textTransform: 'uppercase',
    color: PAPER,
    marginVertical: -13
  },
  line: { color: '#aaa9a4', textAlign: 'center', maxWidth: 300 },
  closer: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(241,238,230,.1)',
    backgroundColor: '#1f1f1a'
  },
  small: { fontFamily: 'GeistMono-SemiBold', fontSize: 11, color: '#aaa9a4' },
  cta: { alignSelf: 'stretch', marginTop: 'auto' },
  failed: { alignSelf: 'stretch', marginTop: 12 }
})
