import { useRouter } from 'expo-router'
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import {
  AccessibilityInfo,
  Image,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle
} from 'react-native'
import { Gesture, GestureDetector, State } from 'react-native-gesture-handler'
import Animated, {
  cubicBezier,
  interpolate,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated'
import { useSafeAreaFrame } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { initials } from '@/components/explore'
import { Glass, LIQUID } from '@/components/glass'
import { NAV, phoneBarBottom, useLayout, useNavKind } from '@/components/layout'
import { EASE, ScalePress } from '@/components/motion'
import {
  MenuContent,
  useLetter,
  useMenuGrow,
  YouMenu,
  type YouMenuProps
} from '@/components/tab-bar'
import { TAB_ICONS, TAB_RATIO, type YouIcon } from '@/components/tab-icons'
import { usePalette } from '@/components/theme'
import { ACID, Icon, INK, PAPER, Text, text } from '@/components/ui'
import { useWithAccount } from '@/lib/account'
import { authClient } from '@/lib/auth-client'
import { useSafeAreaInsets } from '@/lib/insets'
import type { NavKind } from '@/lib/layout'
import { LiquidTabs, type LiquidTabsRef } from '@/modules/liquid-tabs'

/*
 * A navegação do app, do torcedor e do dono do bar, no desenho do Visor (dono,
 * 28/12/2026): cápsula de vidro só com ícones, a pílula na largura da aba e o
 * círculo da IA (ou de Validar) ao lado. A última aba abre o menu: a cápsula
 * cresce e vira ele. Não vibra, como a barra do sistema (dono, 01/01/2027).
 *
 * No iPhone com iOS 26 a pílula é a lente do sistema (`modules/liquid-tabs`): vai
 * ao dedo no toque, estica com a velocidade e assenta na aba. No Android, no iOS
 * anterior, no Expo Go e com movimento reduzido ela é nossa (`TouchTabs`): esmaece
 * de uma aba para a outra e, arrastada, segue o dedo.
 *
 * Não é a barra do sistema: no iOS 27 a pílula dela é mais larga que a aba
 * (82 pt a cada 62, num iPhone de 390) e nenhuma API muda isso, então ela
 * invade o ícone do lado. As telas ficam em `TabScreens`, fora daqui: girar ou
 * abrir o dobrável não remonta nada.
 *
 * Deitada no pé (celular, iPad, dobrável aberto), em pé na faixa da direita
 * (iPhone Duo) e no rail à esquerda (Galaxy Tab).
 */

/** A lente do sistema só existe no vidro do iOS 26, e só em build. */
const LensTabs = LIQUID ? LiquidTabs : null

type IconName = Exclude<keyof typeof TAB_ICONS.light, 'qr' | 'jules'>
export type BarTab<K extends string = string> = {
  key: K
  label: string
  icon: IconName
  /** A aba do menu: ícone com setinhas, abre o menu em vez de uma tela. */
  menu?: boolean
}
export type NavTab = 'explore' | 'favoritos' | 'agenda' | 'voce'

export const fanTabs = (you: YouIcon = 'you'): BarTab<NavTab>[] => [
  { key: 'explore', label: 'Explorar', icon: 'map' },
  { key: 'favoritos', label: 'Bares', icon: 'fan' },
  { key: 'agenda', label: 'Minha agenda', icon: 'agenda' },
  { key: 'voce', label: 'Você, abre o menu', icon: you, menu: true }
]

/**
 * As medidas do Visor num iPhone de 402 pt: a barra a 20 das bordas, cápsula
 * de 292 x 62, círculo de 62 a 8 dela, e a pílula a 4 da borda, com 54 de
 * altura e a largura da aba (68 a 71). No celular a cápsula acompanha a tela.
 */
const BAR = { long: 280, thick: 62, lens: 54, inset: 4, gap: 8, side: 20 }
const TABS = 4
const V_STEP = 62
/** A cápsula em pé: 8 entre uma pílula e a outra. */
const V_LONG = 2 * BAR.inset + V_STEP * TABS - 8
/** Entre as peças do rail do Galaxy Tab. */
const RAIL_GAP = 12
const ACTIVATE = [{ name: 'activate' }]
/** Quanto o dedo pode sair da cápsula antes de o toque não valer mais. */
const SLOP = 48
/** Quanto o dedo anda até o toque virar arrasto. */
const DRAG = 4

type Props<K extends string> = {
  kind: Exclude<NavKind, 'none'>
  tabs: BarTab<K>[]
  current: K
  onTab: (tab: K) => void
  /** O círculo ao lado: a IA do torcedor, Validar do dono. */
  circle: { icon: 'jules' | 'qr'; label: string; onPress: () => void }
  menu?: YouMenuProps
  /** Atalhos do rail do torcedor (Galaxy Tab): Conquistas, Avisos, Perfil. */
  onShortcut?: (to: 'conquistas' | 'avisos' | 'perfil') => void
  initials?: string
  /** Com a tela dividida, a barra fica sobre o lado direito nas quatro abas. */
  left?: number
  /** Com um bar aberto ao lado da lista (a02), a barra fica sob a lista. */
  right?: number
}

/**
 * O rail do Galaxy Tab por cima de uma tela da pilha (a página do bar, a
 * busca com IA), como o design desenha (02q–02u, 03q–03u): as abas levam de
 * volta a elas.
 */
export function StackRail({ current }: { current: NavTab }) {
  const router = useRouter()
  const session = authClient.useSession()
  // Sem conta, como nas abas: só o Explorar abre; o resto leva ao "Entrar".
  const withAccount = useWithAccount()
  return (
    <TabRail
      kind="rail"
      tabs={fanTabs()}
      current={current}
      onTab={(tab) =>
        tab === 'explore'
          ? router.navigate('/explore')
          : withAccount(() =>
              router.navigate(tab === 'voce' ? '/voce/perfil' : `/${tab}`)
            )
      }
      circle={{
        icon: 'jules',
        label: 'Jules, a IA da Onside',
        onPress: () =>
          withAccount(() => router.push('/busca-ia'), {
            kind: 'conta',
            what: 'buscar com a IA'
          })
      }}
      onShortcut={(to) =>
        withAccount(() =>
          router.navigate(to === 'avisos' ? '/avisos' : `/voce/${to}`)
        )
      }
      initials={initials(session.data?.user.name ?? '')}
    />
  )
}

export function SideNav<K extends string>(props: Props<K>) {
  if (props.kind === 'tabs' || props.kind === 'float')
    return <FloatNav {...props} />
  // Em pé, o menu abre ao lado da barra: a aba dele fica acesa até ele fechar.
  const menuTab = props.tabs.find((tab) => tab.menu)
  const current = (props.menu?.open && menuTab?.key) || props.current
  const Rail = props.kind === 'rail' ? TabRail : DuoRail
  return (
    <>
      <Rail {...props} current={current} />
      {props.menu ? <YouMenu {...props.menu} /> : null}
    </>
  )
}

/** Onde a barra deitada fica: a ponta esquerda, o pé e a largura da cápsula. */
function useBarFrame(left = 0, right = 0) {
  const { width } = useSafeAreaFrame()
  const insets = useSafeAreaInsets()
  const nav = useNavKind()
  if (nav === 'tabs')
    return {
      left: BAR.side,
      bottom: phoneBarBottom(insets.bottom),
      long: width - 2 * BAR.side - BAR.gap - BAR.thick,
      scale: 1
    }
  // Na metade do mapa do Fold 8 aberto (352 dp) a barra não cabe: encolhe,
  // como no design (86%), com 12 de folga de cada lado.
  const full = BAR.long + BAR.gap + BAR.thick
  const room = width - left - right
  const scale = Math.min(1, (room - 24) / full)
  return {
    // Anda por `transform`, que não arredonda ao pixel como o layout.
    left: PixelRatio.roundToNearestPixel(left + (room - full * scale) / 2),
    bottom: insets.bottom + NAV.float.gap,
    long: BAR.long,
    scale
  }
}

/** No app do torcedor a barra fica sobre o lado direito; no do bar, no meio. */
function useMapLeft(overMap: boolean) {
  const { kind, split, gap } = useLayout()
  return overMap && kind === 'split' ? split + gap : 0
}

/** O centro do círculo (IA ou Validar), para o passeio guiado cercá-lo. */
export function useAiButtonCenter(overMap = true) {
  const { width, height } = useSafeAreaFrame()
  const insets = useSafeAreaInsets()
  const nav = useNavKind()
  const bar = useBarFrame(useMapLeft(overMap))
  const half = BAR.thick / 2
  if (nav === 'duoRail')
    return {
      x: width - 10 - half,
      y: height - insets.bottom - 24 - half,
      scale: 1
    }
  if (nav === 'rail') return { x: 10 + 42, y: insets.top + 8 + half, scale: 1 }
  return {
    x: bar.left + (bar.long + BAR.gap + half) * bar.scale,
    y: height - bar.bottom - half * bar.scale,
    scale: bar.scale
  }
}

/** O centro de uma aba da cápsula, para o passeio cercá-la. */
export function useTabCenter(index: number, overMap = true) {
  const { height } = useSafeAreaFrame()
  const nav = useNavKind()
  const ai = useAiButtonCenter(overMap)
  const bar = useBarFrame(useMapLeft(overMap))
  // Em pé: no Duo a cápsula fica acima do círculo; no rail, abaixo dele.
  if (nav === 'duoRail' || nav === 'rail') {
    const top =
      nav === 'rail'
        ? ai.y + BAR.thick / 2 + RAIL_GAP
        : ai.y - BAR.thick / 2 - BAR.gap - V_LONG
    return { x: ai.x, y: top + BAR.inset + index * V_STEP + BAR.lens / 2 }
  }
  const step = (bar.long - 2 * BAR.inset) / TABS
  return {
    x: bar.left + (BAR.inset + (index + 0.5) * step) * bar.scale,
    y: height - bar.bottom - (BAR.thick / 2) * bar.scale
  }
}

/** A troca de aba: a pílula apaga numa e acende na outra (Visor: 200 ms). */
const SWITCH = {
  duration: 200,
  easing: EASE,
  reduceMotion: ReduceMotion.Never
}
const PRESS = { duration: 120, easing: EASE }
/** A mesma `EASE`, para as transições em estilo. */
const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1)
const PILL = { light: 'rgba(18,18,15,.08)', dark: 'rgba(255,255,255,.12)' }
/** A pílula solta alcança o dedo e, ao soltar, assenta na aba. */
const CATCH = { duration: 220, dampingRatio: 1 }
const SETTLE = { duration: 300, dampingRatio: 0.8 }

/** O "Reduzir Movimento" de agora: o do Reanimated só lê o ajuste ao abrir o app. */
function useReduceMotion() {
  const [on, setOn] = useState(useReducedMotion())
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setOn)
    const change = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setOn
    )
    return () => change.remove()
  }, [])
  return on
}

/** A cápsula com as quatro abas; deitada, é ela que cresce e vira o menu. */
function GlassTabs<K extends string>({
  tabs,
  current,
  onTab,
  vertical = false,
  long: along = BAR.long,
  menu
}: Pick<Props<K>, 'tabs' | 'current' | 'onTab' | 'menu'> & {
  vertical?: boolean
  long?: number
}) {
  const palette = usePalette()
  const tone = palette.dark ? 'dark' : 'light'
  const index = tabs.findIndex((tab) => tab.key === current)
  const long = vertical ? V_LONG : along
  const open = menu?.open ?? false
  const { at, grown, mounted, tall, setTall } = useMenuGrow(open)
  // Com a letra do sistema grande, o menu passa por cima do círculo.
  const wide = useLetter() > 1.1 ? along + BAR.gap + BAR.thick : along
  // Com movimento reduzido o sistema não solta a lente, e a pílula dele só anda
  // quando o dedo sai: fica a nossa, que o segue.
  const SystemTabs = useReduceMotion() ? null : LensTabs

  // A aba que não abriu (sem conta, vem o "Entrar"; a do menu): a pílula volta
  // para a de agora, em vez de ficar na tocada.
  const row = useRef<LiquidTabsRef>(null)
  const back = useRef<ReturnType<typeof setTimeout>>(undefined)
  const choose = (next: number) => {
    const tab = tabs[next]
    if (tab) onTab(tab.key)
    clearTimeout(back.current)
    back.current = setTimeout(() => row.current?.settle(), 400)
  }

  const pressed = useSharedValue(0)
  const box = useAnimatedStyle(() => ({
    width: vertical ? BAR.thick : long + (wide - long) * grown.get(),
    height: vertical
      ? long
      : BAR.thick + Math.max(0, tall - BAR.thick) * grown.get(),
    // O vidro do sistema cresce sozinho no toque.
    transform: [{ scale: LIQUID ? 1 : 1 + 0.02 * pressed.get() }]
  }))
  const glow = useAnimatedStyle(() => ({ opacity: pressed.get() }))
  const closed = useAnimatedStyle(() => ({
    opacity: interpolate(at.get(), [0.05, 0.5], [1, 0], 'clamp')
  }))
  const veil = useAnimatedStyle(() => ({ opacity: 0.25 * at.get() }))

  return (
    <Animated.View style={[LIQUID ? null : styles.shadow, box]}>
      {/* O conteúdo vai dentro do vidro: é o toque nele que acende a luz
          embaixo do dedo. Sem recorte no vidro, senão ele não estica. */}
      <Glass
        bar
        interactive
        tone={tone}
        style={[StyleSheet.absoluteFill, styles.round]}
      >
        {/* A sombra cresce com o vidro; por fora, ficava para trás no toque
            e desenhava uma segunda barra. */}
        {LIQUID ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.shadow]}
          />
        ) : null}
        <View
          pointerEvents={open ? 'box-none' : 'none'}
          style={[StyleSheet.absoluteFill, styles.clip]}
        >
          {/* O menu é lido por cima de mapa e lista: o vidro fecha com ele. */}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: palette.bg },
              veil
            ]}
          />
          {LIQUID ? null : (
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.glow, glow]}
            />
          )}
          {menu && mounted ? (
            <MenuContent {...menu} at={at} width={wide} onTall={setTall} />
          ) : null}
        </View>
        {/* Fora do recorte: segurada, a lente passa da cápsula. */}
        <Animated.View
          pointerEvents={open ? 'none' : 'auto'}
          // "tabbar" só existe no iOS: no Android derruba o app.
          accessibilityRole={Platform.OS === 'ios' ? 'tabbar' : undefined}
          accessibilityElementsHidden={open}
          importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
          style={[
            styles.row,
            vertical
              ? { width: BAR.thick, height: long }
              : { width: long, height: BAR.thick },
            closed
          ]}
        >
          {SystemTabs ? (
            <SystemTabs
              ref={row}
              tabs={tabs.map((tab) => {
                const icon = TAB_ICONS[tone][tab.icon]
                return {
                  label: tab.label,
                  off: Image.resolveAssetSource(icon.default),
                  on: Image.resolveAssetSource(icon.selected)
                }
              })}
              selected={index}
              covered={open}
              pill={PILL[tone]}
              vertical={vertical}
              onPick={(e) => choose(e.nativeEvent.index)}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <TouchTabs
              ref={row}
              tabs={tabs}
              index={index}
              vertical={vertical}
              long={long}
              pressed={pressed}
              onPick={choose}
              onTab={(k) => onTab(tabs[k].key)}
            />
          )}
        </Animated.View>
      </Glass>
    </Animated.View>
  )
}

/**
 * As abas onde a lente do sistema não existe: a pílula esmaece de uma aba para a
 * outra e, arrastada, segue o dedo.
 */
function TouchTabs({
  ref,
  tabs,
  index,
  vertical,
  long,
  pressed,
  onPick,
  onTab
}: {
  ref: Ref<LiquidTabsRef>
  tabs: BarTab[]
  index: number
  vertical: boolean
  long: number
  /** 1 com o dedo na barra: a cápsula acende e cresce. */
  pressed: SharedValue<number>
  onPick: (tab: number) => void
  onTab: (tab: number) => void
}) {
  const tone = usePalette().dark ? 'dark' : 'light'
  const step = vertical ? V_STEP : (long - 2 * BAR.inset) / tabs.length
  const lit = useSharedValue(index)
  // A pílula solta: onde está e o quanto falta para alcançar o dedo.
  const loose = useSharedValue(0)
  const dragging = useSharedValue(false)
  const pos = useSharedValue(0)
  const behind = useSharedValue(0)
  /** Onde o dedo pegou a pílula, contado do meio dela. */
  const grab = useSharedValue(0)
  useEffect(() => lit.set(index), [lit, index])
  useImperativeHandle(
    ref,
    () => ({
      // Pegaram a pílula de novo antes disso: quem manda é o dedo.
      settle: async () => {
        if (!dragging.get()) lit.set(index)
      }
    }),
    [dragging, lit, index]
  )
  const menuAt = tabs.findIndex((tab) => tab.menu)

  const nearest = (pos: number) => {
    'worklet'
    return Math.max(
      0,
      Math.min(tabs.length - 1, Math.floor((pos - BAR.inset) / step))
    )
  }
  /** A ponta da pílula com o meio dela em `finger`; além das abas, resiste. */
  const follow = (finger: number) => {
    'worklet'
    const at = finger - BAR.inset - step / 2
    const end = step * (tabs.length - 1)
    const over = at < 0 ? at : at > end ? at - end : 0
    return at - over + (over * 0.55 * step) / (step + 0.55 * Math.abs(over))
  }
  /** Solta: a pílula assenta na aba `k` com a velocidade do dedo. */
  const land = (k: number, velocity: number) => {
    'worklet'
    if (!dragging.get()) return
    dragging.set(false)
    pos.set(pos.get() + behind.get())
    behind.set(0)
    pos.set(
      withSpring(k * step, { ...SETTLE, velocity }, (finished) => {
        // Pegaram de novo no caminho: quem manda é o arrasto novo.
        if (finished) loose.set(0)
      })
    )
  }
  const drag = Gesture.Pan()
    .minDistance(0)
    // O segundo dedo puxava a pílula para o meio dos dois.
    .maxPointers(1)
    .onBegin(() => {
      grab.set(0)
      pressed.set(withTiming(1, PRESS))
    })
    .onUpdate((e) => {
      const finger = vertical ? e.y : e.x
      if (!dragging.get()) {
        const moved = vertical ? e.translationY : e.translationX
        if (Math.abs(moved) <= DRAG) return
        // Sai de onde a pílula está, sem pular para o dedo.
        const from = loose.get() ? pos.get() + behind.get() : lit.get() * step
        const off = finger - moved - (from + BAR.inset + step / 2)
        dragging.set(true)
        if (Math.abs(off) <= step / 2) {
          // Pegou a própria pílula: ela anda junto desde já, presa no ponto em
          // que o dedo a pegou. Centrar no dedo dava um tranco na saída.
          grab.set(off + Math.sign(moved) * DRAG)
          behind.set(0)
        } else {
          behind.set(from - follow(finger))
          behind.set(withSpring(0, CATCH))
        }
        loose.set(1)
      }
      lit.set(nearest(finger - grab.get()))
      pos.set(follow(finger - grab.get()))
    })
    .onFinalize((e) => {
      pressed.set(withTiming(0, SWITCH))
      const away = vertical ? e.x : e.y
      // Toque parado termina como FAILED; não valem o que o sistema tomou e,
      // no Android, o segundo dedo antes do arraste (também FAILED).
      if (
        e.state === State.CANCELLED ||
        e.numberOfPointers > 1 ||
        away < -SLOP ||
        away > BAR.thick + SLOP
      ) {
        lit.set(index)
        land(index, 0)
        return
      }
      const middle = (vertical ? e.y : e.x) - grab.get()
      const next = nearest(middle)
      // Tocada, a do menu não acende: a cápsula cresce, e a tela é a mesma.
      // Arrastada, a pílula fica onde o dedo a largou, e o menu a cobre.
      const target = next === menuAt && !dragging.get() ? index : next
      lit.set(target)
      // Além das pontas a pílula mal anda: a velocidade é a dela, não a do dedo.
      const finger = middle - BAR.inset - step / 2
      const inside = finger >= 0 && finger <= step * (tabs.length - 1)
      land(target, inside ? (vertical ? e.velocityY : e.velocityX) : 0)
      scheduleOnRN(onPick, next)
    })
  const slide = useAnimatedStyle(() => {
    const to = pos.get() + behind.get()
    return {
      opacity: loose.get(),
      transform: [vertical ? { translateY: to } : { translateX: to }]
    }
  })
  /** O lugar da aba `k`; deitada ela vai de ponta a ponta, em pé sobram 8. */
  const place = (k: number): ViewStyle => ({
    position: 'absolute',
    left: BAR.inset + (vertical ? 0 : k * step),
    top: BAR.inset + (vertical ? k * step : 0),
    width: vertical ? BAR.lens : step,
    height: BAR.lens
  })

  return (
    <GestureDetector gesture={drag}>
      <View style={StyleSheet.absoluteFill}>
        <Animated.View
          style={[
            place(0),
            styles.pill,
            { backgroundColor: PILL[tone] },
            slide
          ]}
        />
        {tabs.map((tab, k) => (
          <View
            key={tab.key}
            accessible
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: k === index }}
            // O gesto é da cápsula: o toque duplo do VoiceOver vem pelo
            // `onAccessibilityTap`, e o do TalkBack, pela ação.
            onAccessibilityTap={() => onTab(k)}
            accessibilityActions={ACTIVATE}
            onAccessibilityAction={() => onTab(k)}
            style={place(k)}
          >
            <Slot tab={tab} k={k} lit={lit} loose={loose} />
          </View>
        ))}
      </View>
    </GestureDetector>
  )
}

/**
 * Um ícone da barra: apagado e aceso um sobre o outro, com a pílula atrás. A
 * troca sai no toque, sem esperar a tela nova.
 */
function Slot({
  tab,
  k,
  lit,
  loose
}: {
  tab: BarTab
  k: number
  lit: SharedValue<number>
  /** 1 com a pílula solta, seguindo o dedo: a da aba some. */
  loose: SharedValue<number>
}) {
  const tone = usePalette().dark ? 'dark' : 'light'
  const source = TAB_ICONS[tone][tab.icon]
  const size = {
    height: 30,
    width: 30 * (tab.menu ? TAB_RATIO.menu : TAB_RATIO.icon)
  }
  const glow = useDerivedValue(() =>
    withTiming(lit.get() === k ? 1 : 0, SWITCH)
  )
  const on = useAnimatedStyle(() => ({ opacity: glow.get() }))
  const off = useAnimatedStyle(() => ({ opacity: 1 - glow.get() }))
  const pill = useAnimatedStyle(() => ({
    opacity: glow.get() * (1 - loose.get())
  }))
  return (
    <View style={[StyleSheet.absoluteFill, styles.center]}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          styles.pill,
          { backgroundColor: PILL[tone] },
          pill
        ]}
      />
      <Animated.Image source={source.default} style={[size, off]} />
      <Animated.Image
        source={source.selected}
        style={[styles.over, size, on]}
      />
    </View>
  )
}

/** O círculo de vidro ao lado da cápsula: a IA ou Validar. */
function Circle({ icon, label, onPress }: Props<string>['circle']) {
  const palette = usePalette()
  const tone = palette.dark ? 'dark' : 'light'
  return (
    <ScalePress
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      // O vidro do sistema cresce no toque; encolher junto brigava com ele.
      to={LIQUID ? 1 : 0.94}
    >
      <Glass
        bar
        tone={tone}
        interactive
        style={[
          styles.clip,
          styles.center,
          { width: BAR.thick, height: BAR.thick }
        ]}
      >
        <Image source={TAB_ICONS[tone][icon]} style={styles.mark} />
      </Glass>
    </ScalePress>
  )
}

/** Celular, iPad e dobrável aberto: a barra deitada no pé. */
function FloatNav<K extends string>({
  tabs,
  current,
  onTab,
  circle,
  menu,
  left,
  right
}: Props<K>) {
  const bar = useBarFrame(left, right)
  const still = useReduceMotion()
  return (
    <>
      {menu?.open ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar menu"
          onPress={menu.onClose}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.floatWrap,
          {
            bottom: bar.bottom,
            width: bar.long + BAR.gap + BAR.thick,
            transform: [{ translateX: bar.left }, { scale: bar.scale }],
            // A tela que muda o lugar da barra a leva deslizando, sem salto.
            transitionProperty: 'transform',
            transitionDuration: still ? 0 : 300,
            transitionTimingFunction: EASE_OUT
          }
        ]}
      >
        <View style={styles.floatCircle}>
          <Circle {...circle} />
        </View>
        <GlassTabs
          tabs={tabs}
          current={current}
          onTab={onTab}
          long={bar.long}
          menu={menu}
        />
      </Animated.View>
    </>
  )
}

/** iPhone Duo: a mesma barra em pé, na faixa da direita, e o círculo embaixo (01). */
function DuoRail<K extends string>({ tabs, current, onTab, circle }: Props<K>) {
  const insets = useSafeAreaInsets()
  return (
    <View
      pointerEvents="box-none"
      style={[styles.duoWrap, { bottom: insets.bottom + 24 }]}
    >
      <GlassTabs tabs={tabs} current={current} onTab={onTab} vertical />
      <Circle {...circle} />
    </View>
  )
}

/**
 * Galaxy Tab: o rail à esquerda (04), com a IA no topo, a barra do celular em
 * pé no meio e os atalhos, avisos e perfil embaixo.
 */
function TabRail<K extends string>({
  tabs,
  current,
  onTab,
  circle,
  onShortcut,
  initials
}: Props<K>) {
  const insets = useSafeAreaInsets()
  const palette = usePalette()
  const small = (
    to: 'conquistas' | 'avisos',
    icon: 'medal' | 'bell',
    label: string
  ) => (
    <ScalePress
      key={to}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onShortcut?.(to)}
      to={0.94}
      style={styles.railSmall}
    >
      <Icon name={icon} size={20} color={palette.ink} />
      <Text style={[text(10.5, 'SemiBold', 1.15), { color: palette.muted }]}>
        {label}
      </Text>
    </ScalePress>
  )
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.rail,
        { top: insets.top + 8, bottom: Math.max(insets.bottom, 16) }
      ]}
    >
      <Circle {...circle} />
      <GlassTabs tabs={tabs} current={current} onTab={onTab} vertical />
      {onShortcut ? (
        <>
          <View style={[styles.railLine, { backgroundColor: palette.line }]} />
          {small('conquistas', 'medal', 'Conquistas')}
          <View style={{ flex: 1 }} />
          {small('avisos', 'bell', 'Avisos')}
          <ScalePress
            accessibilityRole="button"
            accessibilityLabel="Perfil"
            onPress={() => onShortcut?.('perfil')}
            to={0.94}
            style={[
              styles.avatar,
              { borderColor: palette.dark ? 'rgba(241,238,230,.2)' : PAPER }
            ]}
          >
            <Text style={[text(15, 'Bold', 1), { color: INK }]}>
              {initials}
            </Text>
          </ScalePress>
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  round: { borderRadius: BAR.thick / 2 },
  clip: { borderRadius: BAR.thick / 2, overflow: 'hidden' },
  // Sobre o papel, só a borda do vidro não separava a barra da tela.
  shadow: {
    borderRadius: BAR.thick / 2,
    boxShadow: '0 8px 28px rgba(18,18,15,.16)'
  },
  glow: { backgroundColor: 'rgba(255,255,255,.1)' },
  row: { position: 'absolute', left: 0, bottom: 0 },
  center: { alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: BAR.lens / 2 },
  over: { position: 'absolute' },
  mark: { width: 28, height: 28 },
  floatWrap: {
    position: 'absolute',
    left: 0,
    alignItems: 'flex-start',
    transformOrigin: 'left bottom'
  },
  floatCircle: { position: 'absolute', right: 0, bottom: 0 },
  duoWrap: {
    position: 'absolute',
    right: 10,
    width: BAR.thick,
    alignItems: 'center',
    gap: BAR.gap
  },
  rail: {
    position: 'absolute',
    left: 10 + (84 - BAR.thick) / 2,
    width: BAR.thick,
    alignItems: 'center',
    gap: RAIL_GAP
  },
  railLine: { width: 40, height: 1, marginVertical: 4 },
  railSmall: { alignItems: 'center', gap: 3, width: 84 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: ACID,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
