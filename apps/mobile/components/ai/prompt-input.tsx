import { type RefObject, useEffect, useRef } from 'react'
import {
  ActionSheetIOS,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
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
  TextInput,
  text
} from '@/components/ui'
import { AiIcon } from './icons'
import type { AiPalette } from './theme'

/*
 * Campo (PromptInput): o texto em cima e, embaixo, o contexto em pílulas que
 * trocam a cada toque e nunca somem (TestFlight 13, opção 2: "Hoje" →
 * "Amanhã" → "Qualquer dia"; segurar abre a lista), e enviar, em tinta.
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

/**
 * Toque troca para o valor seguinte e a pílula acende em acid por um
 * instante; segurar abre a lista para ir direto a um valor.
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
  const pick = () => {
    haptic.select()
    if (Platform.OS === 'ios')
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: pill.name,
          options: [...pill.options, 'Cancelar'],
          cancelButtonIndex: pill.options.length
        },
        (i) => {
          if (i < pill.options.length) pill.onSelect(i)
        }
      )
    else
      Alert.alert(pill.name, undefined, [
        ...pill.options.map((o, i) => ({
          text: o,
          onPress: () => pill.onSelect(i)
        })),
        { text: 'Cancelar', style: 'cancel' as const }
      ])
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${pill.name}: ${label}`}
      accessibilityHint="Toque para trocar; segure para ver as opções"
      onPress={() => {
        haptic.select()
        pill.onSelect((pill.selected + 1) % pill.options.length)
      }}
      onLongPress={pick}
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
  )
}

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
