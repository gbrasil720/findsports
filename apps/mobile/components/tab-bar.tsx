import { type ReactNode, type RefObject, useEffect, useState } from 'react'
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import Animated, {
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
import { Glass } from '@/components/glass'
import { useLayout, useNavInsets } from '@/components/layout'
import { ScalePress } from '@/components/motion'
import { MAX_FONT_SCALE } from '@/components/text'
import { usePalette } from '@/components/theme'
import { ACID, Icon, INK, LIVE, Text, text } from '@/components/ui'
import { useSafeAreaInsets } from '@/lib/insets'

/*
 * O menu das abas "Você" e "Bar" (2c do design): vidro com a pessoa (ou o
 * bar) no topo e as telas da aba. Na barra deitada (celular, iPad), é a
 * própria cápsula que cresce e vira o menu, como no Visor (dono, 28/12/2026):
 * mesma largura, mesmo pé, os ícones somem e as linhas aparecem de cima para
 * baixo (`components/side-nav.tsx`). Nas barras em pé (Duo, Galaxy Tab), o
 * vidro nasce do canto de baixo, ao lado dela (`YouMenu`).
 */

/**
 * Espaço que a barra de abas ocupa no rodapé; nas faixas laterais (Duo, Galaxy Tab), só a área segura.
 */
export const useTabBarSpace = () => useNavInsets().bottom

// --- Menu "Você" (2c) --------------------------------------------------------

export type MenuItem = {
  key: string
  icon:
    | 'fan'
    | 'crew'
    | 'you'
    | 'medal'
    | 'ticket'
    | 'sparkle'
    | 'people'
    | 'ranking'
    | 'star'
    | 'sliders'
    | 'pin'
    | 'map'
    | 'doc'
    | 'calendar'
    | 'camera'
    | 'beer'
    | 'gear'
    | 'skin'
  label: string
  meta?: string
  /** A variação em acid ("▲ 32%", Desempenho do dono). */
  metaHot?: boolean
  /** A linha que o passeio do bar cerca (`useTourTarget`). */
  ref?: RefObject<View | null>
  /** Sem conta (rodada 2, tela 5): o item fica à vista com "com conta". */
  account?: boolean
  /** O selo acid do design ("5 novos"). */
  badge?: string
  /** O aviso enquanto a tela não existe. */
  soon: string
  /** A tela, quando ela existe. */
  open?: () => void
}

/** A mola do Visor, medida quadro a quadro: crítica, assenta em uns 370 ms. */
const GROW = { mass: 1, stiffness: 256, damping: 32 }
/** Fechar é resposta, não apresentação: mais rápido que abrir (uns 270 ms). */
const SHRINK = { mass: 1, stiffness: 484, damping: 44 }
const FADE = { duration: 150, reduceMotion: ReduceMotion.Never }
/** A folga entre o menu e a área segura, nas barras em pé. */
const GAP = 10

/**
 * O menu entre fechado (0) e aberto (1). `mounted` segura o conteúdo até o
 * vidro fechar. Com menos movimento, o tamanho pula e o conteúdo só esmaece.
 */
export function useMenuGrow(open: boolean) {
  const reduced = useReducedMotion()
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  const at = useSharedValue(0)
  // A altura do conteúdo; até medir, o vidro espera fechado.
  const [tall, setTall] = useState(0)
  const ready = mounted && tall > 0
  useEffect(() => {
    if (!ready) return
    const to = open ? 1 : 0
    const done = (finished?: boolean) => {
      'worklet'
      if (finished && !to) scheduleOnRN(setMounted, false)
    }
    at.set(
      reduced
        ? withTiming(to, FADE, done)
        : withSpring(to, to ? GROW : SHRINK, done)
    )
  }, [at, open, ready, reduced])
  const grown = useDerivedValue(() =>
    reduced ? (at.get() > 0 ? 1 : 0) : at.get()
  )
  return { at, grown, mounted, tall, setTall }
}

export type YouMenuProps = {
  /** Fechar anima: o menu fica montado até o vidro voltar à aba. */
  open: boolean
  name: string
  initials: string
  /** A foto do perfil (WEB-419), no lugar das iniciais. */
  image?: string | null
  items: MenuItem[]
  /** O item da tela aberta sob o menu. */
  current?: string
  onClose: () => void
  onItem: (item: MenuItem) => void
  onSettings: () => void
  /** Sem conta (rodada 2, tela 5): o cartão "Sua conta guarda tudo" no topo. */
  visitor?: { onCreate: () => void; onEnter: () => void }
  /** O nível da pessoa ("3 · Boleiro"), de `achievements.mine`. */
  level?: { level: number; name: string }
  /** O topo do menu no lugar do da pessoa (o do bar, rodada 10). */
  head?: ReactNode
}

/** O menu solto das barras em pé (Duo, Galaxy Tab). */
export function YouMenu(props: YouMenuProps) {
  const palette = usePalette()
  const nav = useNavInsets()
  const { nav: kind, width } = useLayout()
  const { at, grown, mounted, tall, setTall } = useMenuGrow(props.open)
  const free = width - nav.left - nav.right
  const menuWidth = Math.min(340 * useLetter(), free - 24)
  const side = kind === 'rail' ? { left: nav.left } : { right: nav.right }
  // Fechado, o vidro some: com um tamanho mínimo, sobrava um quadradinho dele na
  // tela até a mola acabar de assentar.
  const pane = useAnimatedStyle(() => ({
    width: menuWidth * grown.get(),
    height: tall * grown.get()
  }))
  if (!mounted) return null
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fechar menu"
        onPress={props.onClose}
        pointerEvents={props.open ? 'auto' : 'none'}
        style={[StyleSheet.absoluteFill, { left: nav.left, right: nav.right }]}
      />
      <Animated.View
        pointerEvents={props.open ? 'auto' : 'none'}
        style={[
          styles.pane,
          side,
          { bottom: nav.bottom + GAP, opacity: tall ? 1 : 0 },
          pane
        ]}
      >
        <Glass
          menu
          tone={palette.dark ? 'dark' : 'light'}
          style={[StyleSheet.absoluteFill, styles.glass]}
        />
        <View style={[StyleSheet.absoluteFill, styles.glass]}>
          <MenuContent {...props} at={at} width={menuWidth} onTall={setTall} />
        </View>
      </Animated.View>
    </>
  )
}

/** Quanto a letra do sistema aumenta o menu, até o teto do `Text`. */
export const useLetter = () =>
  Math.min(Math.max(useWindowDimensions().fontScale, 1), MAX_FONT_SCALE)

/**
 * Uma linha do menu: aparece quando o vidro a descobre, de cima para baixo, e
 * some na ordem contrária ao fechar. `part` é a altura dela no menu (0 a 1).
 */
function Reveal({
  at,
  part,
  children
}: {
  at: SharedValue<number>
  part: number
  children: ReactNode
}) {
  const from = 0.1 + part * 0.75
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(at.get(), [from, from + 0.15], [0, 1], 'clamp')
  }))
  return <Animated.View style={style}>{children}</Animated.View>
}

/**
 * O que vai dentro do vidro, preso ao topo dele: sobe com a borda. Preso ao pé,
 * a borda passava por cima e cortava ao meio a linha acesa e o nome.
 */
export function MenuContent({
  at,
  width,
  onTall,
  name,
  initials,
  image,
  items,
  current,
  onItem,
  onSettings,
  visitor,
  level,
  head
}: YouMenuProps & {
  at: SharedValue<number>
  width: number
  onTall: (height: number) => void
}) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const { height } = useSafeAreaFrame()
  return (
    <ScrollView
      bounces={false}
      showsVerticalScrollIndicator={false}
      onLayout={(e) => onTall(e.nativeEvent.layout.height)}
      style={[
        styles.content,
        { width, maxHeight: height - insets.top - insets.bottom - 8 }
      ]}
      contentContainerStyle={styles.menu}
    >
      <Reveal at={at} part={0}>
        {visitor ? (
          <View style={styles.guard}>
            <Text style={styles.guardTitle}>SUA CONTA GUARDA TUDO</Text>
            <Text style={[text(14.5, 'Regular', 1.45), { color: '#c9c7c0' }]}>
              Bares salvos, o que você vai assistir, o código do balcão e as
              conquistas de cada visita.
            </Text>
            <View style={styles.guardActions}>
              <ScalePress
                accessibilityRole="button"
                onPress={visitor.onCreate}
                style={[
                  styles.guardButton,
                  styles.guardAcid,
                  { backgroundColor: ACID }
                ]}
              >
                <Text style={[text(14, 'Bold', 1.2), { color: INK }]}>
                  Criar conta grátis
                </Text>
              </ScalePress>
              <ScalePress
                accessibilityRole="button"
                onPress={visitor.onEnter}
                style={[styles.guardButton, styles.guardOutline]}
              >
                <Text style={[text(14, 'Bold', 1.2), { color: '#f1eee6' }]}>
                  Já tenho conta
                </Text>
              </ScalePress>
            </View>
          </View>
        ) : head ? (
          <View style={[styles.menuHead, { borderBottomColor: palette.line }]}>
            {head}
          </View>
        ) : (
          <View style={[styles.menuHead, { borderBottomColor: palette.line }]}>
            <View style={styles.menuAvatar}>
              {/* A foto cobre as iniciais quando carrega. */}
              <Text style={[text(16.5, 'Bold', 1.1), { color: INK }]}>
                {initials}
              </Text>
              {image ? (
                <Image
                  accessibilityIgnoresInvertColors
                  source={{ uri: image }}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text
                style={[text(15, 'Bold', 1.2), { color: palette.ink }]}
                numberOfLines={1}
              >
                {name}
              </Text>
              {level ? (
                <LevelChip level={level.level} name={level.name} />
              ) : null}
            </View>
            <ScalePress
              accessibilityRole="button"
              accessibilityLabel="Configurações"
              hitSlop={6}
              to={0.94}
              onPress={onSettings}
              style={[styles.gear, { backgroundColor: palette.line }]}
            >
              <Icon name="gear" size={20} color={palette.ink} />
            </ScalePress>
          </View>
        )}
      </Reveal>
      {items.map((item, k) => {
        const on = item.key === current
        return (
          <Reveal key={item.key} at={at} part={(k + 1) / items.length}>
            <Pressable
              ref={item.ref}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: on }}
              onPress={() => onItem(item)}
              style={({ pressed }) => [
                styles.menuItem,
                // A tela de agora em acid; o toque só clareia a linha.
                on
                  ? styles.menuItemOn
                  : pressed && { backgroundColor: palette.line }
              ]}
            >
              <Icon
                name={item.icon}
                size={22}
                color={on ? INK : palette.ink}
                accent={on ? LIVE : palette.accent}
              />
              <Text
                numberOfLines={1}
                style={[
                  text(14.5, on ? 'Bold' : 'SemiBold', 1.2),
                  { color: on ? INK : palette.ink, flex: 1 }
                ]}
              >
                {item.label}
              </Text>
              {item.account ? (
                <View
                  style={[styles.accountTag, { backgroundColor: palette.mark }]}
                >
                  <Text style={[styles.accountText, { color: palette.muted }]}>
                    COM CONTA
                  </Text>
                </View>
              ) : item.badge ? (
                <View style={[styles.badge, on && { backgroundColor: INK }]}>
                  <Text style={[styles.mono, { color: on ? ACID : INK }]}>
                    {item.badge}
                  </Text>
                </View>
              ) : item.meta ? (
                <Text
                  style={[
                    styles.mono,
                    {
                      color: on
                        ? INK
                        : item.metaHot
                          ? palette.dark
                            ? ACID
                            : '#5b6d0c'
                          : palette.muted
                    }
                  ]}
                >
                  {item.meta}
                </Text>
              ) : null}
            </Pressable>
          </Reveal>
        )
      })}
    </ScrollView>
  )
}

/** O nível ("3 · Boleiro", `.lvc`): tinta e acid no claro, invertido no escuro. */
export function LevelChip({ level, name }: { level: number; name: string }) {
  const palette = usePalette()
  const bg = palette.dark ? ACID : INK
  const fg = palette.dark ? INK : ACID
  return (
    <View style={[styles.level, { backgroundColor: bg }]}>
      <View style={[styles.levelNumber, { backgroundColor: fg }]}>
        <Text style={[styles.levelText, { color: bg }]}>{level}</Text>
      </View>
      <Text style={[styles.levelText, { color: fg }]}>{name}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { position: 'absolute', left: 0, top: 0, flexGrow: 0 },
  // Sobre o papel, só a borda do vidro não separava o menu da tela.
  pane: {
    position: 'absolute',
    borderRadius: 28,
    boxShadow: '0 8px 28px rgba(18,18,15,.16)'
  },
  glass: { borderRadius: 28, overflow: 'hidden' },
  menu: { padding: 10 },
  // `.acc` do redesign: 26 de raio, 20 de respiro, 12 entre as linhas.
  guard: {
    backgroundColor: INK,
    borderRadius: 26,
    padding: 20,
    gap: 12,
    marginBottom: 6
  },
  guardTitle: {
    fontFamily: 'Anton',
    fontSize: 28,
    color: '#f1eee6',
    marginVertical: -6.8
  },
  // Um embaixo do outro: o menu tem a largura da barra.
  guardActions: { gap: 10 },
  guardButton: {
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center'
  },
  // `.b-acid`: a sombra oliva de 4.
  guardAcid: {
    shadowColor: '#7f9a12',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  guardOutline: { borderWidth: 1.5, borderColor: 'rgba(241,238,230,.3)' },
  accountTag: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 4 },
  accountText: { fontFamily: 'GeistMono-SemiBold', fontSize: 11 },
  menuHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 6,
    paddingHorizontal: 6,
    paddingBottom: 10,
    marginBottom: 4,
    borderBottomWidth: 1
  },
  menuAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  gear: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center'
  },
  level: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 24,
    paddingLeft: 3,
    paddingRight: 9,
    borderRadius: 12
  },
  levelNumber: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center'
  },
  levelText: { fontFamily: 'GeistMono-SemiBold', fontSize: 11.5 },
  mono: { fontFamily: 'GeistMono-SemiBold', fontSize: 11 },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  menuItem: {
    height: 42,
    paddingHorizontal: 8,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ACID
  },
  menuItemOn: { backgroundColor: ACID }
})
