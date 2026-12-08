import { type RefObject, useEffect, useRef, useState } from 'react'
import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import Animated, {
  type EntryExitAnimationFunction,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming
} from 'react-native-reanimated'
import { EASE, haptic, ScalePress } from '@/components/motion'
import {
  ACID,
  DISPLAY_FONT_SCALE,
  Icon,
  INK,
  Text,
  TextInput,
  text
} from '@/components/ui'
import { AiIcon } from './icons'
import type { AiPalette } from './theme'

/*
 * Campo (PromptInput): o texto em cima e, embaixo, o contexto em pílulas que
 * nunca somem (TestFlight 13, opção 2); o toque abre a lista dos valores
 * logo acima da pílula. E enviar, em tinta.
 * Enquanto a resposta chega, enviar vira o X de parar. Os gostos vão sempre.
 * O ditado é o do teclado do sistema.
 */

// O ícone troca crescendo, sem passar do ponto: é troca de estado, não gesto.
const ICON_IN: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: { transform: [{ scale: 0.6 }] },
    animations: {
      transform: [{ scale: withTiming(1, { duration: 180, easing: EASE }) }]
    }
  }
}

/** Uma pílula de contexto: o valor é `options[selected]`. */
export type ContextPill = {
  key: string
  /** Para o leitor de tela e o título da lista ("Distância", "Dia"). */
  name: string
  options: string[]
  selected: number
  onSelect: (index: number) => void
}

export function PromptInput({
  inputRef,
  draft,
  onDraft,
  placeholder,
  busy,
  editable = true,
  pills,
  sendEmpty = false,
  palette,
  onSend,
  onStop
}: {
  inputRef: RefObject<TextInput | null>
  draft: string
  onDraft: (value: string) => void
  placeholder: string
  busy: boolean
  editable?: boolean
  pills: ContextPill[]
  /** Sem texto, enviar manda o exemplo do placeholder. */
  sendEmpty?: boolean
  palette: AiPalette
  onSend: () => void
  onStop: () => void
}) {
  const ready = !busy && (draft.trim().length > 0 || sendEmpty)
  return (
    <View
      style={[
        styles.field,
        {
          backgroundColor: palette.card,
          borderColor: palette.line,
          shadowColor: palette.drop
        }
      ]}
    >
      <TextInput
        ref={inputRef}
        value={draft}
        onChangeText={onDraft}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={palette.muted}
        multiline
        submitBehavior="submit"
        returnKeyType="send"
        onSubmitEditing={onSend}
        maxLength={300}
        style={[styles.input, { color: palette.ink }]}
      />
      <View style={styles.controls}>
        {pills.map((p) => (
          <CyclePill key={p.key} pill={p} palette={palette} />
        ))}
        <View style={{ flex: 1 }} />
        {/* Ocupado, o botão vira o parar (o X sobre cinza, `.go.stop`). */}
        <ScalePress
          accessibilityRole="button"
          accessibilityLabel={busy ? 'Parar' : 'Enviar'}
          disabled={!busy && !ready}
          accessibilityState={{ disabled: !busy && !ready }}
          to={0.92}
          onPress={busy ? onStop : onSend}
          style={[
            styles.send,
            { backgroundColor: busy ? palette.mark : palette.ink }
          ]}
        >
          <Animated.View key={busy ? 'stop' : 'send'} entering={ICON_IN}>
            <Icon
              name={busy ? 'close' : 'arrowUp'}
              size={busy ? 16 : 18}
              color={busy ? palette.ink : palette.bg}
            />
          </Animated.View>
        </ScalePress>
      </View>
    </View>
  )
}

// A lista abre de baixo para cima, a partir da pílula: cresce um pouco e
// aparece, rápido (é resposta a um toque, não entrada de tela).
const MENU_IN: EntryExitAnimationFunction = () => {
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

/**
 * Pílula de contexto: o toque abre a lista dos valores logo acima dela, com o
 * atual marcado (TestFlight 13: trocar a cada toque não mostrava as opções).
 * A escolha acende a pílula em acid por um instante.
 */
function CyclePill({
  pill,
  palette
}: {
  pill: ContextPill
  palette: AiPalette
}) {
  const glow = useSharedValue(0)
  const shown = useRef(pill.selected)
  const anchor = useRef<View>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const win = useWindowDimensions()
  useEffect(() => {
    if (shown.current === pill.selected) return
    shown.current = pill.selected
    glow.set(1)
    glow.set(withDelay(260, withTiming(0, { duration: 420, easing: EASE })))
  }, [pill.selected, glow])
  const fill = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(glow.get(), [0, 1], [palette.mark, ACID])
  }))
  const ink = useAnimatedStyle(() => ({
    color: interpolateColor(glow.get(), [0, 1], [palette.ink, INK])
  }))
  const label = pill.options[pill.selected] ?? ''
  const open = () => {
    haptic.select()
    anchor.current?.measureInWindow((x, y) => setAt({ x, y }))
  }
  const choose = (i: number) => {
    setAt(null)
    if (i !== pill.selected) {
      haptic.select()
      pill.onSelect(i)
    }
  }
  return (
    <>
      <Pressable
        ref={anchor}
        accessibilityRole="button"
        accessibilityLabel={`${pill.name}: ${label}`}
        accessibilityHint="Abre as opções"
        accessibilityState={{ expanded: !!at }}
        onPress={open}
      >
        <Animated.View style={[styles.pill, fill]}>
          {/* Animated.Text não passa pelo `Text` da casa: o teto vai à mão. */}
          <Animated.Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            numberOfLines={1}
            style={[text(13, 'SemiBold', 1.2), ink]}
          >
            {label}
          </Animated.Text>
          <AiIcon name="chevron" size={11} color={palette.muted} />
        </Animated.View>
      </Pressable>
      <Modal
        transparent
        visible={!!at}
        animationType="none"
        onRequestClose={() => setAt(null)}
      >
        <Pressable
          accessibilityLabel="Fechar as opções"
          style={StyleSheet.absoluteFill}
          onPress={() => setAt(null)}
        />
        {at ? (
          <Animated.View
            entering={MENU_IN}
            accessibilityRole="menu"
            accessibilityLabel={pill.name}
            style={[
              styles.menu,
              {
                left: Math.min(at.x, win.width - MENU_W - 12),
                bottom: win.height - at.y + 8,
                backgroundColor: palette.card,
                borderColor: palette.line,
                shadowColor: palette.drop,
                transformOrigin: 'bottom left'
              }
            ]}
          >
            <Text style={[styles.menuTitle, { color: palette.muted }]}>
              {pill.name.toLocaleUpperCase('pt-BR')}
            </Text>
            {pill.options.map((o, i) => {
              const on = i === pill.selected
              return (
                <Pressable
                  key={o}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: on }}
                  onPress={() => choose(i)}
                  style={({ pressed }) => [
                    styles.menuRow,
                    pressed ? { backgroundColor: palette.mark } : null
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      text(15, on ? 'Bold' : 'Regular', 1.3),
                      { color: palette.ink, flex: 1 }
                    ]}
                  >
                    {o}
                  </Text>
                  {on ? (
                    <Icon name="check" size={15} color={palette.ink} />
                  ) : null}
                </Pressable>
              )
            })}
          </Animated.View>
        ) : null}
      </Modal>
    </>
  )
}

const MENU_W = 220

const styles = StyleSheet.create({
  field: {
    marginHorizontal: 12,
    borderRadius: 26,
    borderWidth: 1.5,
    paddingTop: 12,
    paddingBottom: 10,
    paddingLeft: 12,
    paddingRight: 12,
    gap: 10,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  input: {
    ...text(15.5, 'Regular', 1.4),
    paddingHorizontal: 4,
    paddingTop: 0,
    paddingBottom: 0,
    maxHeight: 22 * 4
  },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  menu: {
    position: 'absolute',
    width: MENU_W,
    borderRadius: 18,
    borderWidth: 1,
    padding: 6,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  menuTitle: {
    ...text(11, 'SemiBold', 1.3),
    letterSpacing: 0.8,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 4
  },
  menuRow: {
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  pill: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5
  },
  send: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
