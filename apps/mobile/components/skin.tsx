import { useRouter } from 'expo-router'
import { setStatusBarStyle } from 'expo-status-bar'
import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  AppState,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView
} from 'react-native-gesture-handler'
import Animated, {
  type EntryAnimationsValues,
  type ExitAnimationsValues,
  FadeIn,
  interpolate,
  type LayoutAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated'
// A do aparelho, sem a faixa: é ela que a faixa cobre.
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { FullWindowOverlay } from 'react-native-screens'
import { scheduleOnRN } from 'react-native-worklets'
import { AiIcon } from '@/components/ai/icons'
import { initials } from '@/components/explore'
import { useColumn } from '@/components/layout'
import { EASE, haptic, SWAP } from '@/components/motion'
import { INK_ON_DARK, usePalette } from '@/components/theme'
import {
  ACID,
  authErrorMessage,
  Icon,
  INK,
  PAPER,
  Text,
  text
} from '@/components/ui'
import type { AuthFailure } from '@/lib/auth-attempt'
import { authClient } from '@/lib/auth-client'
import {
  clearSkinNotice,
  endSkin,
  enterSkin,
  leaveSkin,
  setSkinMode,
  useSkin,
  useSkinNotice
} from '@/lib/skin'
import { firstName, minutesLeft, SKIN_BAND } from '@/lib/skin-rules'

/*
 * "Entrar na pele" por cima de tudo (folhas e modais inclusive): a faixa que
 * diz de quem é a conta e se dá para gravar, a folha de controle dela e os
 * avisos. As telas descem o que a faixa ocupa por `@/lib/insets`.
 */

type Skin = NonNullable<ReturnType<typeof useSkin>>

/** Letra maior cabe até aqui na faixa de 36. */
const BAND_FONT_SCALE = 1.15
/** O tom da tinta sobre o fundo de tinta do tema escuro. */
const INK_UP = '#26261f'

export const roleLabel = (role?: string | null) =>
  role === 'pub' ? 'bar' : role === 'admin' ? 'admin' : 'torcedor'

/** O bar é um quadrado de tinta; o torcedor, um círculo acid. */
export function SkinAvatar({
  name,
  role,
  size
}: {
  name: string
  role?: string | null
  size: number
}) {
  const palette = usePalette()
  const pub = role === 'pub'
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: pub ? size * 0.27 : size / 2,
        backgroundColor: pub ? palette.ink : ACID,
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <Text
        maxFontSizeMultiplier={1}
        style={[
          text(Math.round(size * 0.34), 'Bold', 1.2),
          { color: pub ? palette.bg : INK }
        ]}
      >
        {initials(name)}
      </Text>
    </View>
  )
}

/** `true` se deu certo; senão avisa por que não. */
export function settled(title: string, error: AuthFailure | null) {
  if (!error) return true
  haptic.error()
  Alert.alert(title, authErrorMessage(error, 'Tente de novo em instantes.'))
  return false
}

const LEAVE_FAILED = 'Não foi possível voltar para a sua conta'

export function Skin() {
  const router = useRouter()
  const skin = useSkin()
  const notice = useSkinNotice()
  const [open, setOpen] = useState(false)
  // "Entrar em outra conta": volta à do admin e abre a lista.
  const toList = useRef(false)

  // Conta trocada (entrou, saiu, venceu): o que estava aberto era da outra.
  const { data, isPending } = authClient.useSession()
  const id = isPending && !data ? undefined : (skin?.id ?? null)
  const shown = useRef(id)
  useEffect(() => {
    if (id === undefined) return
    const before = shown.current
    shown.current = id
    if (before === undefined || before === id) return
    setOpen(false)
    if (router.canDismiss()) router.dismissAll()
    router.replace('/')
    if (toList.current && !id) router.push('/entrar-na-pele')
    toList.current = false
  }, [id, router])

  // A sessão da pele dura 1 h: no fim dela, volta sozinha.
  const expiresAt = skin?.expiresAt
  useEffect(() => {
    if (!expiresAt) return
    const timer = setTimeout(endSkin, Math.max(0, expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [expiresAt])

  const layer = (
    <>
      {skin ? <Band skin={skin} onOpen={() => setOpen(true)} /> : null}
      {skin && open ? (
        <Control
          skin={skin}
          onClose={() => setOpen(false)}
          onOther={() => {
            toList.current = true
          }}
        />
      ) : null}
      {notice && !(open && skin) ? (
        <Notice key={notice.kind} notice={notice} skin={skin} />
      ) : null}
    </>
  )
  return Platform.OS === 'ios' ? (
    <FullWindowOverlay>
      {/* Janela própria: o arraste da folha precisa da raiz de gestos dela. */}
      <GestureHandlerRootView
        pointerEvents="box-none"
        style={StyleSheet.absoluteFill}
      >
        {layer}
      </GestureHandlerRootView>
    </FullWindowOverlay>
  ) : (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {layer}
    </View>
  )
}

const BAND_IN = (values: EntryAnimationsValues): LayoutAnimation => {
  'worklet'
  return {
    initialValues: { transform: [{ translateY: -values.targetHeight }] },
    animations: {
      transform: [
        { translateY: withTiming(0, { duration: 240, easing: EASE }) }
      ]
    }
  }
}
const BAND_OUT = (values: ExitAnimationsValues): LayoutAnimation => {
  'worklet'
  return {
    initialValues: { transform: [{ translateY: 0 }] },
    animations: {
      transform: [
        {
          translateY: withTiming(-values.currentHeight, {
            duration: 180,
            easing: EASE
          })
        }
      ]
    }
  }
}

function Band({ skin, onOpen }: { skin: Skin; onOpen: () => void }) {
  const insets = useSafeAreaInsets()
  const palette = usePalette()
  const [leaving, setLeaving] = useState(false)
  const act = skin.mode === 'act'
  const fg = act ? INK : PAPER
  const mode = act ? 'Pode agir' : 'Só olhar'
  // Nem toda tela usa o `useStatusBar` (a foto em tela cheia, a manutenção).
  useEffect(() => setStatusBarStyle(act ? 'dark' : 'light'), [act])
  const leave = async () => {
    setLeaving(true)
    settled(LEAVE_FAILED, await leaveSkin())
    setLeaving(false)
  }
  return (
    <Animated.View
      entering={BAND_IN}
      exiting={BAND_OUT}
      style={[
        styles.band,
        {
          height: insets.top + SKIN_BAND,
          paddingLeft: insets.left + 16,
          paddingRight: insets.right + 8,
          backgroundColor: act ? ACID : palette.dark ? INK_UP : INK,
          transitionProperty: 'backgroundColor',
          transitionDuration: 200
        }
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Na pele de ${skin.name}, ${mode}. Abrir controle`}
        hitSlop={{ top: 4, bottom: 6 }}
        onPress={() => {
          Keyboard.dismiss()
          onOpen()
        }}
        style={({ pressed }) => [styles.who, pressed && { opacity: 0.7 }]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={BAND_FONT_SCALE}
          style={[
            text(13.5, 'Regular', 1.2),
            { color: fg, flexShrink: 1, minWidth: 0 }
          ]}
        >
          Na pele de{' '}
          <Text style={[text(13.5, 'Bold', 1.2), { color: fg }]}>
            {skin.name}
          </Text>
        </Text>
        <View
          style={[
            styles.chip,
            {
              backgroundColor: act
                ? 'rgba(18,18,15,.12)'
                : 'rgba(241,238,230,.14)'
            }
          ]}
        >
          <Icon name={act ? 'pen' : 'eye'} size={13} color={fg} accent={fg} />
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={BAND_FONT_SCALE}
            style={[text(12, 'SemiBold', 1.2), { color: fg }]}
          >
            {mode}
          </Text>
          <AiIcon name="chevron" size={10} color={fg} />
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Sair da pele"
        accessibilityState={{ busy: leaving }}
        disabled={leaving}
        hitSlop={{ top: 4, bottom: 6 }}
        onPress={leave}
        style={({ pressed }) => [styles.leave, pressed && { opacity: 0.7 }]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={BAND_FONT_SCALE}
          style={[text(13.5, 'Bold', 1.2), { color: fg }]}
        >
          {leaving ? 'Saindo…' : 'Sair'}
        </Text>
      </Pressable>
    </Animated.View>
  )
}

function Control({
  skin,
  onClose,
  onOther
}: {
  skin: Skin
  onClose: () => void
  onOther: () => void
}) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const reduced = useReducedMotion()
  const [busy, setBusy] = useState<'leave' | 'other' | null>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  // 0 aberta, `height` fechada. Nasce fora da tela até ser medida.
  const height = useSharedValue(window.height)
  const y = useSharedValue(window.height)
  const start = useSharedValue(0)
  const measured = useRef(false)
  const close = () => {
    y.set(
      withTiming(height.get(), { duration: 200, easing: EASE }, (finished) => {
        if (finished) scheduleOnRN(onClose)
      })
    )
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: um ouvinte por folha
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close()
      return true
    })
    return () => back.remove()
  }, [])
  const pan = Gesture.Pan()
    .activeOffsetY([-8, 8])
    .maxPointers(1)
    .onBegin(() => start.set(y.get()))
    .onUpdate((event) => {
      const next = start.get() + event.translationY
      // Para cima, resiste: não há mais folha.
      y.set(next < 0 ? next * 0.15 : next)
    })
    .onEnd((event, ok) => {
      if (ok && y.get() + event.velocityY * 0.15 > height.get() / 2)
        y.set(
          withSpring(
            height.get(),
            {
              duration: 260,
              dampingRatio: 1,
              velocity: event.velocityY,
              overshootClamping: true
            },
            (finished) => {
              if (finished) scheduleOnRN(onClose)
            }
          )
        )
      else
        y.set(
          withSpring(0, {
            duration: 300,
            dampingRatio: 1,
            velocity: event.velocityY
          })
        )
    })
  const panel = useAnimatedStyle(() =>
    reduced
      ? { opacity: interpolate(y.get(), [0, height.get()], [1, 0], 'clamp') }
      : { transform: [{ translateY: y.get() }] }
  )
  const dim = useAnimatedStyle(() => ({
    opacity: interpolate(y.get(), [0, height.get()], [1, 0], 'clamp')
  }))

  const name = firstName(skin.name)
  const leave = async (other: boolean) => {
    setBusy(other ? 'other' : 'leave')
    if (other) onOther()
    // Deu certo: a troca de conta fecha a folha (`Skin`).
    settled(LEAVE_FAILED, await leaveSkin())
    setBusy(null)
  }

  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={close}
      style={[styles.sheetSpot, { top: insets.top + SKIN_BAND }]}
    >
      <Animated.View style={[styles.dim, dim]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar"
          onPress={close}
          style={{ flex: 1 }}
        />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          onLayout={(event) => {
            height.set(event.nativeEvent.layout.height)
            if (measured.current) return
            measured.current = true
            y.set(event.nativeEvent.layout.height)
            y.set(withSpring(0, { duration: 320, dampingRatio: 1 }))
          }}
          style={[
            styles.panel,
            {
              backgroundColor: palette.sheet,
              paddingBottom: Math.max(insets.bottom, 20)
            },
            panel
          ]}
        >
          <View
            style={[styles.grabber, { backgroundColor: palette.grabber }]}
          />
          <View style={styles.person}>
            <SkinAvatar name={skin.name} role={skin.role} size={52} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text
                accessibilityRole="header"
                style={[text(19, 'Bold', 1.25), { color: palette.ink }]}
              >
                {skin.name}
              </Text>
              <Text
                style={[text(14, 'Regular', 1.3), { color: palette.muted }]}
              >
                {skin.email} · {roleLabel(skin.role)}
              </Text>
            </View>
          </View>
          <View style={{ gap: 10 }}>
            <ModeSwitch mode={skin.mode} />
            {/* Duas linhas sempre: a folha não muda de altura na troca. */}
            <Text
              style={[
                text(14, 'Regular', 1.45),
                { color: palette.muted, minHeight: 41, paddingHorizontal: 4 }
              ]}
            >
              {skin.mode === 'act'
                ? `O que você fizer vale de verdade na conta de ${name} e fica no Grimório.`
                : `Você vê tudo como ${name}. Nada é gravado.`}
            </Text>
          </View>
          <View style={[styles.until, { borderTopColor: palette.line }]}>
            <Text
              style={[
                text(14, 'Regular', 1.3),
                { color: palette.ink, flexShrink: 1 }
              ]}
            >
              Volta sozinha para a sua conta
            </Text>
            <Text style={[styles.mono, { color: palette.ink }]}>
              em {minutesLeft(skin.expiresAt, now)} min
            </Text>
          </View>
          <View style={{ gap: 12 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy: busy === 'leave' }}
              disabled={busy !== null}
              onPress={() => leave(false)}
              style={({ pressed }) => [
                styles.back,
                {
                  backgroundColor: palette.ink,
                  shadowColor: palette.dark ? 'rgba(241,238,230,.35)' : '#000'
                },
                pressed && styles.pressed
              ]}
            >
              <Icon
                name="back"
                size={18}
                color={palette.bg}
                accent={palette.bg}
              />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.2}
                style={[
                  text(16, 'Bold', 1.2),
                  { color: palette.bg, flexShrink: 1 }
                ]}
              >
                {busy === 'leave' ? 'Voltando…' : 'Voltar para a minha conta'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy: busy === 'other' }}
              disabled={busy !== null}
              onPress={() => leave(true)}
              style={({ pressed }) => [
                styles.other,
                pressed && { opacity: 0.6 }
              ]}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
                style={[text(15, 'SemiBold', 1.2), { color: palette.ink }]}
              >
                {busy === 'other' ? 'Voltando…' : 'Entrar em outra conta'}
              </Text>
            </Pressable>
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  )
}

const MODES = [
  { key: 'look', label: 'Só olhar', icon: 'eye' },
  { key: 'act', label: 'Pode agir', icon: 'pen' }
] as const

/** Troca o modo no toque; se o servidor recusar, volta e avisa. */
function ModeSwitch({ mode }: { mode: Skin['mode'] }) {
  const palette = usePalette()
  const [asked, setAsked] = useState<Skin['mode'] | null>(null)
  const [width, setWidth] = useState(0)
  const on = asked ?? mode
  const cell = width / 2
  const pick = async (next: Skin['mode']) => {
    if (asked || next === mode) return
    haptic.select()
    setAsked(next)
    settled('Não foi possível trocar o modo', await setSkinMode(next))
    setAsked(null)
  }
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width - 8)}
      style={[styles.track, { backgroundColor: palette.mark }]}
    >
      <Animated.View
        style={[
          styles.thumb,
          {
            width: cell,
            backgroundColor: on === 'act' ? ACID : palette.ink,
            transform: [{ translateX: on === 'act' ? cell : 0 }],
            transitionProperty: ['transform', 'backgroundColor'],
            transitionDuration: 200
          }
        ]}
      />
      {MODES.map((item) => {
        const color =
          item.key !== on ? palette.ink : item.key === 'act' ? INK : palette.bg
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: item.key === on, busy: !!asked }}
            onPress={() => pick(item.key)}
            style={styles.mode}
          >
            <Icon name={item.icon} size={16} color={color} accent={color} />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={[text(15, 'SemiBold', 1.2), { color }]}
            >
              {item.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const NOTICE_IN = (): LayoutAnimation => {
  'worklet'
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 24 }] },
    animations: {
      opacity: withTiming(1, { duration: 160 }),
      transform: [
        { translateY: withTiming(0, { duration: 240, easing: EASE }) }
      ]
    }
  }
}
const NOTICE_OUT = (): LayoutAnimation => {
  'worklet'
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: {
      opacity: withTiming(0, { duration: 160 }),
      transform: [
        { translateY: withTiming(16, { duration: 160, easing: EASE }) }
      ]
    }
  }
}
const FADE = FadeIn.duration(160)

function Notice({
  notice,
  skin
}: {
  notice: NonNullable<ReturnType<typeof useSkinNotice>>
  skin: Skin | null
}) {
  const insets = useSafeAreaInsets()
  const palette = usePalette()
  const column = useColumn(460)
  const reduced = useReducedMotion()
  const [busy, setBusy] = useState(false)
  const blocked = notice.kind === 'blocked'
  // A volta sozinha costuma vir com o app fora da tela: o tempo do aviso só
  // corre com ele à vista.
  const [active, setActive] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const change = AppState.addEventListener('change', (next) =>
      setActive(next === 'active')
    )
    return () => change.remove()
  }, [])
  useEffect(() => {
    if (busy || !active) return
    if (notice.kind === 'blocked') {
      Keyboard.dismiss()
      haptic.warning()
    }
    const timer = setTimeout(
      clearSkinNotice,
      notice.kind === 'blocked' ? 5000 : 8000
    )
    return () => clearTimeout(timer)
  }, [notice, busy, active])
  if (blocked && !skin) return null
  const act = async () => {
    setBusy(true)
    const done = blocked
      ? settled('Não foi possível trocar o modo', await setSkinMode('act'))
      : settled('Não foi possível entrar', await enterSkin(notice.target))
    if (done) clearSkinNotice()
    else setBusy(false)
  }
  return (
    <Animated.View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      entering={reduced ? FADE : NOTICE_IN}
      exiting={reduced ? undefined : NOTICE_OUT}
      pointerEvents="box-none"
      style={[column(12), { position: 'absolute', bottom: insets.bottom + 78 }]}
    >
      <View style={[styles.notice, palette.dark && INK_ON_DARK]}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={[text(15, 'Bold', 1.25), { color: PAPER }]}>
            {blocked ? 'Você está só olhando' : 'De volta à sua conta'}
          </Text>
          <Text style={[text(13.5, 'Regular', 1.35), { color: '#aaa9a4' }]}>
            {blocked
              ? `Isso não foi salvo na conta de ${firstName(skin?.name ?? '')}.`
              : notice.line}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ busy }}
          disabled={busy}
          onPress={act}
          style={({ pressed }) => [
            styles.noticeButton,
            blocked ? styles.acid : styles.ghost,
            pressed && styles.pressed
          ]}
        >
          <Animated.View key={busy ? 'busy' : 'idle'} entering={SWAP}>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
              style={[
                text(14.5, 'Bold', 1.2),
                { color: blocked ? INK : PAPER }
              ]}
            >
              {blocked
                ? busy
                  ? 'Trocando…'
                  : 'Pode agir'
                : busy
                  ? 'Entrando…'
                  : 'Entrar de novo'}
            </Text>
          </Animated.View>
        </Pressable>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  band: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8
  },
  who: {
    flex: 1,
    minWidth: 0,
    height: SKIN_BAND,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  chip: {
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5
  },
  leave: { height: SKIN_BAND, paddingHorizontal: 8, justifyContent: 'center' },
  sheetSpot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    overflow: 'hidden'
  },
  dim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(18,18,15,.45)'
  },
  panel: {
    width: '100%',
    // Até a borda nos celulares e no Duo fechado (466).
    maxWidth: 480,
    alignSelf: 'center',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingTop: 10,
    paddingHorizontal: 20,
    gap: 18
  },
  grabber: { width: 36, height: 5, borderRadius: 3, alignSelf: 'center' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  until: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: 1,
    paddingTop: 14
  },
  mono: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 13,
    fontVariant: ['tabular-nums']
  },
  back: {
    height: 56,
    borderRadius: 28,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  other: { height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { transform: [{ scale: 0.97 }] },
  track: { flexDirection: 'row', padding: 4, borderRadius: 26 },
  thumb: {
    position: 'absolute',
    top: 4,
    left: 4,
    height: 44,
    borderRadius: 22
  },
  mode: {
    flex: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7
  },
  notice: {
    borderRadius: 20,
    backgroundColor: INK,
    paddingVertical: 12,
    paddingLeft: 16,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 },
    elevation: 10
  },
  noticeButton: {
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  acid: {
    backgroundColor: ACID,
    shadowColor: '#7f9a12',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  ghost: { backgroundColor: 'rgba(241,238,230,.14)' }
})
