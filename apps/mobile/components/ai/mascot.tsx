import { Asset } from 'expo-asset'
import { useEffect, useRef, useState } from 'react'
import { AppState, type StyleProp, View, type ViewStyle } from 'react-native'
import Animated, {
  cubicBezier,
  useReducedMotion
} from 'react-native-reanimated'
import { SvgXml } from 'react-native-svg'
import { WebView } from 'react-native-webview'
import { haptic } from '@/components/motion'
import type { MascotState } from '@/lib/mascot'
import { useFindJules } from './find-jules'
import { TACA_SVG } from './mascot-still'
import type { AiPalette } from './theme'

/*
 * A taça, a mascote da busca com IA. O palco (`scripts/mascot/stage.ts`,
 * gerado em `assets/mascot/stage.html`) roda numa WebView transparente, como
 * a medalha: o `open-bot-avatar` desenha no canvas do navegador. A tela só diz
 * o estado; o palco entra nele a partir do que estiver mostrando.
 *
 * Decorativa para o leitor de tela: o status do cabeçalho já diz o mesmo.
 */
export function Mascot({
  state,
  palette,
  style,
  onStamp
}: {
  state: MascotState
  palette: AiPalette
  style?: StyleProp<ViewStyle>
  /** O carimbo da cena `going` desceu (a vibração de sucesso sai aí). */
  onStamp?: () => void
}) {
  const reduced = useReducedMotion()
  const findJules = useFindJules()
  const uri = useStage()
  const web = useRef<WebView>(null)
  const [ready, setReady] = useState(false)
  const config = JSON.stringify({
    state,
    dark: palette.dark,
    reduced,
    paperEyes: true
  })
  // A primeira vai antes de a página carregar; as seguintes trocam no lugar.
  // O que mudar antes de a página ficar pronta segue no "ready": o chat
  // anda mais rápido que o carregamento da WebView.
  // Compara com o último enviado: voltar ao estado do início (pensando,
  // escrevendo, pensando de novo) também tem de chegar ao palco.
  const first = useRef(config)
  const sent = useRef(config)
  const latest = useRef(config)
  latest.current = config
  const send = (value: string) => {
    if (value === sent.current) return
    sent.current = value
    web.current?.injectJavaScript(`window.setMascot(${value});true`)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: send só lê refs
  useEffect(() => {
    if (ready) send(config)
  }, [config, ready])
  // De volta do segundo plano, o palco confere se a animação não parou (o iOS
  // pode perder o quadro pendente da WebView suspensa).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active')
        web.current?.injectJavaScript('window.mascotWake&&mascotWake();true')
    })
    return () => sub.remove()
  }, [])

  return (
    <View
      style={style}
      pointerEvents="box-none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {uri ? (
        // Some até o primeiro quadro: sem isso aparece o branco do carregamento.
        <Animated.View
          style={{
            flex: 1,
            opacity: ready ? 1 : 0,
            // Fade puro numa peça grande pisca; a escala dá corpo à entrada.
            transform: [{ scale: ready || reduced ? 1 : 0.97 }],
            transitionProperty: ['opacity', 'transform'],
            transitionDuration: 200,
            transitionTimingFunction: EASE_OUT
          }}
        >
          <WebView
            ref={web}
            source={{ uri }}
            // Sem isto a WebView devolve a cor da barra de status de quando
            // nasceu a cada janela que o iOS mostra ou esconde (teclado, o
            // "Salvar Senha?"): o relógio ficava branco no Explorar claro.
            autoManageStatusBarEnabled={false}
            originWhitelist={['*']}
            allowFileAccess
            allowingReadAccessToURL={uri}
            injectedJavaScriptBeforeContentLoaded={`window.MASCOT=${first.current};true`}
            // O iOS pode encerrar o processo da WebView em segundo plano: a
            // página volta, e o "ready" manda o estado de agora.
            onContentProcessDidTerminate={() => {
              // A página recarrega com a configuração da montagem.
              sent.current = first.current
              web.current?.reload()
            }}
            onMessage={(e) => {
              if (e.nativeEvent.data === 'trick') {
                haptic.select()
                // O truque é o segredo: a medalha "Achou o Jules" (WEB-558).
                return findJules()
              }
              if (e.nativeEvent.data === 'stamp') return void onStamp?.()
              if (e.nativeEvent.data !== 'ready') return
              send(latest.current)
              setReady(true)
            }}
            style={{ backgroundColor: 'transparent' }}
            containerStyle={{ backgroundColor: 'transparent' }}
            scrollEnabled={false}
            bounces={false}
            overScrollMode="never"
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            allowsBackForwardNavigationGestures={false}
            javaScriptEnabled
          />
        </Animated.View>
      ) : null}
    </View>
  )
}

const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1)

/*
 * A taça parada segue a superfície, como o palco: sobre fundo escuro, acid
 * com olhos tinta (`TACA_SVG`); sobre fundo claro, tinta com olhos de
 * papel (`ink`, escolha do dono: o olho acid no claro ficava esquisito). Ladrilho escuro numa tela clara não: o Jules mudava de cor entre
 * o cabeçalho e o palco (TestFlight 13).
 */
const TACA_ASLEEP = TACA_SVG.replace('#c9f135', '#55554f')
const TACA_INK = TACA_SVG.replaceAll('#12120f', '#f1eee6').replaceAll(
  '#c9f135',
  '#12120f'
)

/** A taça parada; `asleep`, cinza (o Jules fora do ar, TestFlight 13). */
export function MascotStill({
  size,
  asleep,
  ink
}: {
  size: number
  asleep?: boolean
  /** Sobre fundo claro: tinta com olhos de papel. */
  ink?: boolean
}) {
  return (
    <SvgXml
      xml={asleep ? TACA_ASLEEP : ink ? TACA_INK : TACA_SVG}
      width={size}
      height={size}
    />
  )
}

/** O arquivo do palco no aparelho (`file://`), que a WebView abre. */
let stageUri: Promise<string> | null = null
function useStage() {
  const [uri, setUri] = useState<string | null>(null)
  useEffect(() => {
    stageUri ??= Asset.fromModule(require('@/assets/mascot/stage.html'))
      .downloadAsync()
      .then((asset) => asset.localUri ?? asset.uri)
    // Falhou: sem taça desta vez, e a próxima montagem tenta de novo.
    stageUri.then(setUri, () => {
      stageUri = null
    })
  }, [])
  return uri
}
