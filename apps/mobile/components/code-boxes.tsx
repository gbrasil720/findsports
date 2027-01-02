import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import { AppState, Pressable, StyleSheet, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { useBlink, type useShake } from '@/components/motion'
import { usePalette } from '@/components/theme'
import {
  ACID,
  FG,
  FIELD,
  LINE_STRONG,
  PAPER,
  Text,
  TextInput,
  themed
} from '@/components/ui'

/*
 * As seis caixas do código do autenticador (11s do design). O login (11s) é
 * escuro fixo; ligar a verificação nas Configurações segue o tema, com a
 * caixa ativa como o campo focado: borda de tinta e sombra acid.
 */

export const DIGITS = 6

const DARK = {
  box: '#1c1c18',
  border: 'rgba(241,238,230,.14)',
  active: ACID,
  shadow: '#000',
  glow: 'rgba(201,241,53,.3)',
  digit: PAPER,
  caret: ACID
}
const THEMED = {
  box: FIELD,
  border: LINE_STRONG,
  active: FG,
  shadow: themed('rgba(18,18,15,.05)', 'rgba(0,0,0,.5)'),
  glow: ACID,
  digit: FG,
  caret: FG
}

function refocus(field: TextInput | null) {
  if (field?.isFocused()) field.blur()
  field?.focus()
}

/** O cursor da caixa ativa, piscando. */
function Caret({ color }: { color: string }) {
  const blink = useBlink()
  return (
    <Animated.View
      style={[styles.caret, { backgroundColor: color }, blink.style]}
    />
  )
}

/** Caixas que tremem no erro: `useShake` de quem usa, em `shake`. */
export const CodeBoxes = forwardRef<
  TextInput,
  {
    code: string
    onChange: (digits: string) => void
    /** `sheet`: as caixas da folha de entrar (`.boxes` da rodada 2). */
    tone: 'dark' | 'theme' | 'sheet'
    shake: ReturnType<typeof useShake>
    /** O login (11s) abre com o teclado; ligar a verificação, não. */
    autoFocus?: boolean
  }
>(function CodeBoxes({ code, onChange, tone, shake, autoFocus = true }, ref) {
  const [focused, setFocused] = useState(autoFocus)
  const palette = usePalette()
  const sheet = tone === 'sheet'
  const c =
    tone === 'dark'
      ? DARK
      : sheet
        ? {
            box: palette.card,
            border: palette.line,
            active: palette.ink,
            shadow: palette.drop,
            glow: palette.drop,
            digit: palette.ink,
            caret: palette.ink
          }
        : THEMED
  // Ref próprio: quem não passa `ref` (a folha de entrar) também refoca ao
  // tocar nas caixas depois de o teclado fechar.
  const input = useRef<TextInput>(null)
  useImperativeHandle(ref, () => input.current as TextInput)
  // Depois de o app voltar do segundo plano o iOS já tirou o teclado, mas o
  // React Native ainda dá o campo como focado, e `focus()` não faz nada:
  // tira o foco antes para o pedido chegar ao campo.
  const focus = () => refocus(input.current)
  // Na tela que abre com o teclado, voltar ao app o traz de volta.
  const codeLength = useRef(code.length)
  codeLength.current = code.length
  useEffect(() => {
    if (!autoFocus) return
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && codeLength.current < DIGITS)
        refocus(input.current)
    })
    return () => sub.remove()
  }, [autoFocus])
  return (
    <Animated.View style={shake.style}>
      <Pressable
        accessibilityLabel="Código de 6 dígitos"
        onPress={focus}
        style={styles.boxes}
      >
        {Array.from({ length: DIGITS }, (_, index) => {
          const active = focused && index === Math.min(code.length, DIGITS - 1)
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: posição fixa
            <View key={index} style={{ flex: 1 }}>
              <View
                style={[
                  styles.shadow,
                  sheet && styles.sheetShadow,
                  { backgroundColor: active ? c.glow : c.shadow }
                ]}
              />
              <View
                style={[
                  styles.box,
                  sheet && styles.sheetBox,
                  { backgroundColor: c.box, borderColor: c.border },
                  active && {
                    borderWidth: sheet ? 2.5 : 2,
                    borderColor: c.active
                  }
                ]}
              >
                {code[index] ? (
                  <Text style={[styles.digit, { color: c.digit }]}>
                    {code[index]}
                  </Text>
                ) : active ? (
                  <Caret color={c.caret} />
                ) : null}
              </View>
            </View>
          )
        })}
        <TextInput
          ref={input}
          autoFocus={autoFocus}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={DIGITS}
          value={code}
          onChangeText={(value) =>
            onChange(value.replace(/\D/g, '').slice(0, DIGITS))
          }
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          caretHidden
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.hidden]}
        />
      </Pressable>
    </Animated.View>
  )
})

const styles = StyleSheet.create({
  boxes: { flexDirection: 'row', gap: 8 },
  box: {
    height: 60,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1
  },
  shadow: {
    position: 'absolute',
    top: 3,
    left: 3,
    right: -3,
    bottom: -3,
    borderRadius: 6
  },
  sheetBox: { borderRadius: 16, borderWidth: 1.5 },
  sheetShadow: { left: 0, right: 0, top: 3, bottom: -3, borderRadius: 16 },
  digit: { fontFamily: 'GeistMono-SemiBold', fontSize: 26 },
  caret: { width: 2, height: 26 },
  // O teclado digita aqui; as caixas só mostram. Do tamanho delas, com folga
  // embaixo: é o campo que o iOS rola para acima do teclado.
  hidden: { bottom: -16, opacity: 0 }
})
