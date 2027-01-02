import * as SecureStore from 'expo-secure-store'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming
} from 'react-native-reanimated'
import Svg, { Defs, Mask, Rect } from 'react-native-svg'
import { MascotStill } from '@/components/ai/mascot'
import { NAV, useLayout } from '@/components/layout'
import { haptic } from '@/components/motion'
import { useAiButtonCenter, useTabCenter } from '@/components/side-nav'
import { usePalette } from '@/components/theme'
import { ACID, Icon, INK, PAPER, PillButton, Text, text } from '@/components/ui'

/*
 * Passeio guiado (rodada 5, tela 3b), no lugar do aviso só da IA (4o): o
 * resto da tela escurece, um recorte com anel acid mostra a peça de verdade
 * (com os dados da pessoa) e o cartão explica em uma frase. Cinco passos:
 * os jogos de hoje, a folha de bares, filtros e atalhos, a busca com IA e a
 * aba Você. Oferecido, nunca forçado; tocar fora do cartão não fecha, só
 * "Pular". O recorte anda de uma peça para a outra numa mola (300 ms, sem
 * balanço); com menos movimento, pula. O escuro entra uma vez (240 ms) e o
 * cartão troca o texto em 150 ms.
 *
 * As peças da tela se registram com `useTourTarget`; as da barra saem da conta
 * dela (`useAiButtonCenter`, `useTabCenter`).
 */

const SEEN_KEY = 'onside.passeio'

// As do torcedor ('jogos', 'folha', 'filtros') e as do dono (`bar-tour.tsx`).
type Target = string
// O Explorar pode estar montado duas vezes (a volta ao app por cima da
// anterior): cada montagem guarda a sua `ref`.
const targets = new Map<Target, Set<RefObject<View | null>>>()
// A montagem mais recente é a que está na tela (vinda do onboarding ou das
// Configurações, a anterior ainda pode estar montada por baixo).
export const targetOf = (key: Target) =>
  [...(targets.get(key) ?? [])].reverse().find((ref) => ref.current)?.current ??
  null

/** A peça que o passeio pode cercar; devolve a `ref` para pôr nela. */
export function useTourTarget(key: Target) {
  const ref = useRef<View>(null)
  useEffect(() => {
    const set = targets.get(key) ?? new Set()
    set.add(ref)
    targets.set(key, set)
    return () => {
      set.delete(ref)
    }
  }, [key])
  return ref
}

/** O passeio já foi visto ou dispensado neste aparelho. */
export async function tourSeen() {
  return (await SecureStore.getItemAsync(SEEN_KEY).catch(() => null)) !== null
}
export const markTourSeen = () =>
  SecureStore.setItemAsync(SEEN_KEY, '1').catch(() => {})

type Step = {
  target: Target
  title: string
  body: string
  /** No tablet e no dobrável aberto, onde a lista não é uma folha de puxar. */
  wide?: string
  /** O recorte: o arredondado e a folga em volta da peça. */
  radius: number
  pad: number
}

const STEPS: Step[] = [
  {
    target: 'jogos',
    title: 'Comece pelo que vai passar',
    body: 'Escolha o dia e, logo abaixo, o que quer ver. O mapa mostra só os bares que vão passar.',
    radius: 20,
    pad: 6
  },
  {
    target: 'folha',
    title: 'Quem vai passar',
    body: 'Puxe a folha para ver a lista. Cada bar diz se tem telão, som e quantas pessoas vão.',
    wide: 'Cada bar diz se tem telão, som e quantas pessoas vão.',
    radius: 30,
    pad: 0
  },
  {
    target: 'filtros',
    title: 'Filtros e atalhos',
    body: 'Telão, área externa, Pix… Fixe os que você mais usa e eles ficam nesta fileira.',
    radius: 24,
    pad: 6
  },
  {
    target: 'ia',
    // O Jules se apresenta com nome e papel juntos (WEB-547).
    title: 'Este é o Jules',
    body: 'A IA da Onside. Pergunte do seu jeito: ele acha o que passa, o bar e explica por que escolheu cada um.',
    radius: 39,
    pad: 0
  },
  {
    target: 'voce',
    title: 'O que é seu fica em Você',
    body: 'Minha agenda, o código do balcão, a carteirinha e as conquistas de cada visita.',
    radius: 35,
    pad: 0
  }
]

export type Box = { x: number; y: number; w: number; h: number }

/**
 * A largura e o lado do cartão: de margem a margem no celular (no Duo fechado,
 * fora da faixa do relógio); no tablet, 420 no eixo da peça cercada, sem sair
 * da tela.
 */
export function useCardSpot(box: Box | null) {
  const { width: screen } = useWindowDimensions()
  const room =
    screen - (useLayout().kind === 'duoClosed' ? NAV.duoRail.width : 0)
  const width = Math.min(room - 32, 420)
  const center = box ? box.x + box.w / 2 : room / 2
  const left = Math.min(center - width / 2, room - 16 - width)
  return { width, left: Math.max(16, left) }
}

const AnimatedRect = Animated.createAnimatedComponent(Rect)
const SPRING = { duration: 300, dampingRatio: 1 }
const DIM_IN = FadeIn.duration(240)
const CARD_IN = FadeIn.duration(150)
const CARD_OUT = FadeOut.duration(150)

/**
 * O escuro com o recorte e o anel acid em volta da peça (sem peça, só o
 * escuro). O recorte anda numa mola de 300 ms sem balanço; com menos
 * movimento, pula. `breathe`: o anel respira (1 → 0,55 em 2,4 s), o passeio
 * do bar. Tocar no escuro não fecha.
 */
export function Spotlight({
  box,
  radius,
  pad,
  breathe
}: {
  box: Box | null
  radius: number
  pad: number
  breathe?: boolean
}) {
  const reduced = useReducedMotion()
  const { width, height } = useWindowDimensions()
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const w = useSharedValue(0)
  const h = useSharedValue(0)
  const glow = useSharedValue(1)
  const placed = useRef(false)
  useEffect(() => {
    if (!box) {
      placed.current = false
      w.set(0)
      h.set(0)
      return
    }
    const to = {
      x: box.x - pad,
      y: box.y - pad,
      w: box.w + pad * 2,
      h: box.h + pad * 2
    }
    const move = (v: typeof x, value: number) =>
      v.set(placed.current && !reduced ? withSpring(value, SPRING) : value)
    move(x, to.x)
    move(y, to.y)
    move(w, to.w)
    move(h, to.h)
    placed.current = true
  }, [box, pad, reduced, x, y, w, h])
  useEffect(() => {
    if (!breathe || reduced) return glow.set(1)
    glow.set(
      withRepeat(
        withTiming(0.55, { duration: 1200, easing: Easing.inOut(Easing.sin) }),
        -1,
        true
      )
    )
    return () => cancelAnimation(glow)
  }, [breathe, reduced, glow])

  const hole = useAnimatedProps(() => ({
    x: x.get(),
    y: y.get(),
    width: w.get(),
    height: h.get()
  }))
  const ring = useAnimatedProps(() => ({
    x: x.get() - 1.5,
    y: y.get() - 1.5,
    width: w.get() + 3,
    height: h.get() + 3,
    strokeOpacity: glow.get()
  }))
  return (
    <Pressable style={StyleSheet.absoluteFill} accessible={false}>
      <Svg width={width} height={height}>
        <Defs>
          <Mask id="tour-hole">
            <Rect width={width} height={height} fill="#fff" />
            <AnimatedRect
              animatedProps={hole}
              rx={radius}
              ry={radius}
              fill="#000"
            />
          </Mask>
        </Defs>
        <Rect
          width={width}
          height={height}
          fill="rgba(5,5,4,.74)"
          mask="url(#tour-hole)"
        />
        {box ? (
          <AnimatedRect
            animatedProps={ring}
            rx={radius + 1.5}
            ry={radius + 1.5}
            fill="none"
            stroke={ACID}
            strokeWidth={3}
          />
        ) : null}
      </Svg>
    </Pressable>
  )
}

export function Tour({
  fan,
  onClose,
  onSignup
}: {
  /** Sem conta, o último passo fala do que a conta guarda. */
  fan: boolean
  onClose: () => void
  onSignup: () => void
}) {
  const palette = usePalette()
  const { width, height } = useWindowDimensions()
  const { kind } = useLayout()
  const pulls = kind === 'phone' || kind === 'duoClosed'
  const [index, setIndex] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const spot = useCardSpot(box)
  const step = STEPS[index] as Step
  const last = index === STEPS.length - 1

  // A IA é o círculo da barra; "Você", a última aba da cápsula ao lado.
  const ai = useAiButtonCenter()
  const you = useTabCenter(3)
  const tabBox = (target: 'ia' | 'voce'): Box => {
    if (target === 'ia') return { x: ai.x - 39, y: ai.y - 39, w: 78, h: 78 }
    return { x: you.x - 42, y: you.y - 35, w: 84, h: 70 }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: mede a cada passo e quando a tela muda de tamanho
  useEffect(() => {
    const place = (next: Box) =>
      setBox((prev) =>
        prev &&
        Math.abs(prev.x - next.x) < 1 &&
        Math.abs(prev.y - next.y) < 1 &&
        Math.abs(prev.w - next.w) < 1 &&
        Math.abs(prev.h - next.h) < 1
          ? prev
          : next
      )
    const measureOne = (key: Target, done: (box: Box | null) => void) => {
      const view = targetOf(key)
      if (!view) return done(null)
      // Sem altura: a peça ainda não montou, ou está vazia (dia sem jogo, a
      // fileira de jogos some).
      view.measureInWindow((x, y, w, h) => done(h < 8 ? null : { x, y, w, h }))
    }
    const measure = () => {
      if (step.target === 'ia' || step.target === 'voce')
        return place(tabBox(step.target))
      // "Comece pelo jogo" cerca o dia e os jogos dele juntos: sem jogo no
      // dia, só a fileira dos dias, e o texto vale nos dois casos.
      const keys: Target[] =
        step.target === 'jogos' ? ['dias', 'jogos'] : [step.target]
      const boxes: Box[] = []
      let left = keys.length
      for (const key of keys)
        measureOne(key, (box) => {
          if (box) boxes.push(box)
          if (--left || !boxes.length) return
          const x = Math.min(...boxes.map((b) => b.x))
          const y = Math.min(...boxes.map((b) => b.y))
          const right = Math.max(...boxes.map((b) => b.x + b.w))
          const bottom = Math.max(...boxes.map((b) => b.y + b.h))
          // Peça maior que a tela (a folha aberta): o recorte vai até o pé.
          place({ x, y, w: right - x, h: Math.min(bottom, height) - y })
        })
    }
    measure()
    // A tela pode ainda estar chegando (transição, jogos carregando, a
    // folha assentando): segue medindo enquanto o passo está aberto.
    const timer = setInterval(measure, 300)
    return () => clearInterval(timer)
  }, [step.target, width, height, ai.x, ai.y, you.x, you.y])

  const close = () => {
    haptic.select()
    markTourSeen()
    onClose()
  }
  const next = () => {
    if (!last) {
      haptic.select()
      setIndex(index + 1)
      return
    }
    haptic.success()
    markTourSeen()
    onClose()
    if (!fan) onSignup()
  }

  // O cartão fica do lado livre da peça: abaixo dela, se ela está em cima.
  const above = box ? box.y + box.h / 2 > height / 2 : false
  const cardPos = !box
    ? { top: height / 3 }
    : above
      ? { bottom: height - box.y + step.pad + 16 }
      : { top: box.y + box.h + step.pad + 16 }

  return (
    <Animated.View entering={DIM_IN} style={StyleSheet.absoluteFill}>
      <Spotlight box={box} radius={step.radius} pad={step.pad} />
      <Animated.View
        key={index}
        entering={CARD_IN}
        exiting={CARD_OUT}
        accessibilityViewIsModal
        style={[
          tourStyles.card,
          spot,
          cardPos,
          { backgroundColor: palette.bg },
          palette.dark && tourStyles.cardDark
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pular o passeio"
          hitSlop={10}
          onPress={close}
          style={tourStyles.kicker}
        >
          <Text style={[tourStyles.mono, { color: palette.muted }]}>
            {index + 1} DE {STEPS.length}
          </Text>
          <Text style={[tourStyles.mono, { color: palette.muted }]}>PULAR</Text>
        </Pressable>
        <View style={tourStyles.titleRow}>
          {step.target === 'ia' ? (
            <View
              style={[
                tourStyles.jules,
                !palette.dark && { backgroundColor: palette.mark }
              ]}
            >
              <MascotStill size={40} ink={!palette.dark} />
            </View>
          ) : null}
          <Text style={[tourStyles.title, { color: palette.ink, flex: 1 }]}>
            {last && !fan ? 'Sua conta guarda tudo' : step.title}
          </Text>
        </View>
        <Text
          style={[
            text(14.5, 'Regular', 1.45),
            { color: palette.dark ? '#c9c7c0' : '#3a3a35' }
          ]}
        >
          {last && !fan
            ? 'Com a conta, sua agenda, o código do balcão e as conquistas ficam em Você.'
            : (!pulls && step.wide) || step.body}
        </Text>
        <View style={tourStyles.foot}>
          <View style={tourStyles.dots}>
            {STEPS.map((s, i) => (
              <View
                key={s.target}
                style={[
                  tourStyles.dot,
                  i === index
                    ? { width: 24, backgroundColor: palette.ink }
                    : { backgroundColor: palette.mark }
                ]}
              />
            ))}
          </View>
          <PillButton
            label={
              last ? (fan ? 'Bora pro jogo' : 'Criar conta grátis') : 'Próximo'
            }
            height={40}
            onPress={next}
          />
        </View>
      </Animated.View>
    </Animated.View>
  )
}

export const tourStyles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  // A taça é acid: o ladrilho de tinta a mostra nos dois temas.
  jules: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center'
  },
  card: {
    position: 'absolute',
    borderRadius: 22,
    padding: 16,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 12 }
  },
  cardDark: { borderWidth: 1, borderColor: 'rgba(241,238,230,.12)' },
  kicker: { flexDirection: 'row', justifyContent: 'space-between' },
  mono: { fontFamily: 'GeistMono-SemiBold', fontSize: 11, letterSpacing: 0.88 },
  // Anton 26/1: margem negativa no lugar do entrelinha curto.
  title: {
    fontFamily: 'Anton',
    fontSize: 26,
    textTransform: 'uppercase',
    marginVertical: -6.3
  },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4
  },
  dots: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  invite: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: INK,
    shadowColor: '#000',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  inviteMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  inviteText: { color: PAPER, flex: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 }
})

const OPENS_KEY = 'onside.aberturas'
// Conta uma abertura por vez que o app sobe, não por montagem da tela.
let counted: Promise<number> | null = null
const countOpen = () => {
  counted ??= SecureStore.getItemAsync(OPENS_KEY)
    .then((raw) => {
      const opens = (Number(raw) || 0) + 1
      SecureStore.setItemAsync(OPENS_KEY, String(opens)).catch(() => {})
      return opens
    })
    .catch(() => 1)
  return counted
}

/**
 * O convite do passeio no topo do Explorar: a partir da segunda abertura,
 * para quem ainda não viu nem dispensou (quem entra pela folha de uma ação
 * não o vê na hora). Fica até tocar ou dispensar.
 */
export function TourInvite({
  top,
  onOpen
}: {
  top: number
  onOpen: () => void
}) {
  const palette = usePalette()
  const [show, setShow] = useState(false)
  useEffect(() => {
    let alive = true
    Promise.all([countOpen(), tourSeen()]).then(([opens, seen]) => {
      if (alive && opens >= 2 && !seen) setShow(true)
    })
    return () => {
      alive = false
    }
  }, [])
  // Logo abaixo da fileira de jogos; sem jogo perto ela some, e o convite
  // sobe para baixo dos dias em vez de ficar solto no meio do mapa.
  const [below, setBelow] = useState<number | null>(null)
  useEffect(() => {
    if (!show) return
    const place = (key: Target, fallback?: Target): void => {
      const view = targetOf(key)
      if (!view) return void (fallback && place(fallback))
      view.measureInWindow((_x, y, _w, h) => {
        if (h < 8) return void (fallback && place(fallback))
        // O botão do dia fica 7 pt dentro da busca: conta dela, não dele.
        setBelow(y + h + (fallback ? 10 : 17))
      })
    }
    const measure = () => place('jogos', 'dias')
    measure()
    // Os jogos chegam depois do convite: segue a fileira enquanto ele está.
    const timer = setInterval(measure, 500)
    return () => clearInterval(timer)
  }, [show])
  if (!show) return null
  return (
    <Animated.View
      entering={CARD_IN}
      exiting={CARD_OUT}
      style={[
        tourStyles.invite,
        { top: below ?? top },
        palette.dark && { backgroundColor: '#26261f' }
      ]}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptic.select()
          setShow(false)
          onOpen()
        }}
        style={tourStyles.inviteMain}
      >
        <Icon name="sparkle" size={18} color={ACID} accent={ACID} />
        <Text style={[text(14, 'SemiBold', 1.25), tourStyles.inviteText]}>
          Novo por aqui? Ver como funciona · 30 s
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dispensar o passeio"
        hitSlop={10}
        onPress={() => {
          haptic.select()
          markTourSeen()
          setShow(false)
        }}
      >
        <Icon name="close" size={14} color="#aaa9a4" />
      </Pressable>
    </Animated.View>
  )
}
