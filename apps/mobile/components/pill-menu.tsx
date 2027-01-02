import type { RefObject } from 'react'
import { useState } from 'react'
import {
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import Animated, {
  type EntryExitAnimationFunction,
  withTiming
} from 'react-native-reanimated'
import { NAV, useLayout } from '@/components/layout'
import { EASE, haptic } from '@/components/motion'
import { Icon, Text, text } from '@/components/ui'

/*
 * A lista de uma pílula (o "select" da casa): abre logo abaixo dela, com o
 * valor atual marcado, e acima só quando embaixo não cabe (o campo do Jules
 * com o teclado). Usada pelas pílulas do Jules e pelo dia do Explorar.
 */

type Anchor = { x: number; y: number; width: number; height: number }

/** As cores que a lista lê: a tabela do app e a do Jules têm todas. */
type MenuPalette = {
  card: string
  line: string
  drop: string
  mark: string
  ink: string
  muted: string
}

export type MenuOption = { label: string; detail?: string }

const MENU_W = 236
const ROW = 44
const GAP = 8

// Cresce um pouco a partir da pílula e aparece, rápido: é resposta a um
// toque, não entrada de tela.
const IN_BELOW: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: {
      opacity: 0,
      transform: [{ scale: 0.94 }, { translateY: -6 }]
    },
    animations: {
      opacity: withTiming(1, { duration: 140, easing: EASE }),
      transform: [
        { scale: withTiming(1, { duration: 180, easing: EASE }) },
        { translateY: withTiming(0, { duration: 180, easing: EASE }) }
      ]
    }
  }
}
const IN_ABOVE: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: {
      opacity: 0,
      transform: [{ scale: 0.94 }, { translateY: 6 }]
    },
    animations: {
      opacity: withTiming(1, { duration: 140, easing: EASE }),
      transform: [
        { scale: withTiming(1, { duration: 180, easing: EASE }) },
        { translateY: withTiming(0, { duration: 180, easing: EASE }) }
      ]
    }
  }
}

/** Abre a lista medindo a pílula na janela; devolve o estado e o abrir. */
export function usePillMenu(anchor: RefObject<View | null>) {
  const [at, setAt] = useState<Anchor | null>(null)
  return {
    at,
    open: () => {
      haptic.select()
      anchor.current?.measureInWindow((x, y, width, height) =>
        setAt({ x, y, width, height })
      )
    },
    close: () => setAt(null)
  }
}

export function PillMenu({
  at,
  title,
  options,
  selected,
  palette,
  onSelect,
  onClose
}: {
  at: Anchor | null
  title: string
  options: MenuOption[]
  selected: number
  palette: MenuPalette
  onSelect: (index: number) => void
  onClose: () => void
}) {
  const win = useWindowDimensions()
  // No Duo fechado, fora da faixa da direita (o relógio e a rede).
  const strip = useLayout().kind === 'duoClosed' ? NAV.duoRail.width : 0
  if (!at) return null
  const height = 34 + options.length * ROW + 12
  // Com o teclado aberto, o chão é o topo dele (a lista ficaria por baixo).
  const floor = Keyboard.isVisible()
    ? (Keyboard.metrics()?.screenY ?? win.height)
    : win.height
  const below = at.y + at.height + GAP + height <= floor - 24
  const left = Math.max(12, Math.min(at.x, win.width - strip - MENU_W - 12))
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <Pressable
        accessibilityLabel="Fechar as opções"
        style={StyleSheet.absoluteFill}
        onPress={onClose}
      />
      {/* A caixa encosta na pílula pelo topo da janela. Presa por `bottom`, a
          lista dependeria da altura que o RN supõe para o Modal antes de medir
          a janela, e o `entering` a prenderia nela. */}
      <View
        pointerEvents="box-none"
        style={[
          styles.spot,
          { left },
          below
            ? { top: at.y + at.height + GAP }
            : { top: 0, height: at.y - GAP, justifyContent: 'flex-end' }
        ]}
      >
        <Animated.View
          entering={below ? IN_BELOW : IN_ABOVE}
          accessibilityRole="menu"
          accessibilityLabel={title}
          style={[
            styles.menu,
            {
              transformOrigin: below ? 'top left' : 'bottom left',
              backgroundColor: palette.card,
              borderColor: palette.line,
              shadowColor: palette.drop
            }
          ]}
        >
          <Text style={[styles.title, { color: palette.muted }]}>
            {title.toLocaleUpperCase('pt-BR')}
          </Text>
          {options.map((o, i) => {
            const on = i === selected
            return (
              <Pressable
                key={o.label}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  onClose()
                  if (i === selected) return
                  haptic.select()
                  onSelect(i)
                }}
                style={({ pressed }) => [
                  styles.row,
                  pressed || on ? { backgroundColor: palette.mark } : null
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    text(15, on ? 'Bold' : 'Regular', 1.3),
                    { color: palette.ink, flex: 1 }
                  ]}
                >
                  {o.label}
                </Text>
                {o.detail ? (
                  <Text style={[styles.detail, { color: palette.muted }]}>
                    {o.detail}
                  </Text>
                ) : null}
                <Icon
                  name="check"
                  size={15}
                  color={on ? palette.ink : 'transparent'}
                />
              </Pressable>
            )
          })}
        </Animated.View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  spot: { position: 'absolute', width: MENU_W },
  menu: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 6,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  title: {
    ...text(11, 'SemiBold', 1.3),
    letterSpacing: 0.8,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 6
  },
  row: {
    height: ROW,
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  detail: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5
  }
})
