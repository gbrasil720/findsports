import * as ScreenOrientation from 'expo-screen-orientation'
import * as SystemUI from 'expo-system-ui'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState
} from 'react'
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native'
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets as useDeviceInsets,
  useSafeAreaFrame
} from 'react-native-safe-area-context'
import Svg, { type SvgProps } from 'react-native-svg'
import { INK, PAPER, useDark } from '@/components/theme'
import { useSafeAreaInsets } from '@/lib/insets'
import { classify, type Layout, locksPortrait } from '@/lib/layout'
import { usePosture } from '@/modules/fold-posture'

/*
 * O layout do aparelho (WEB-486): as classes de `lib/layout.ts` pela janela
 * atual. Dobrar, abrir ou girar só muda a largura: as telas continuam
 * montadas, e o estado (mapa, folha, conversa da IA) fica onde estava.
 */

const IS_PAD = Platform.OS === 'ios' && Platform.isPad

/**
 * Pela área do app, não pela janela: no Android em tela grande a barra de
 * tarefas fixa fica fora da área do app, e a janela a conta (883 contra 801
 * dp no Fold aberto).
 */
export function useLayout() {
  const { width, height } = useSafeAreaFrame()
  const posture = usePosture()
  const inner = useContext(InnerLayout)
  return (
    inner ??
    classify({ width, height, os: Platform.OS, isPad: IS_PAD, posture })
  )
}

/**
 * Um quadro que já resolveu o aparelho (o do onboarding põe o passo numa
 * coluna, ao lado do painel ou na metade da mesa) diz às telas de dentro em
 * que layout elas estão, para não aplicarem de novo a faixa do Duo ou a mesa.
 */
export const InnerLayout = createContext<Layout | null>(null)

/**
 * A tela em cartão (modal, ou empilhada sobre um): o iPad e o Duo aberto a
 * mostram numa folha menor que a janela. Ali ela é uma coluna na medida da
 * folha. Pela janela, a foto das telas de entrar cobria o formulário e a lista
 * de Avisos espremia. O cartão não chega à barra de status: em vez da altura
 * dela, no topo fica só o respiro do canto redondo.
 */
export function SheetLayout({ children }: { children: ReactNode }) {
  const window = useLayout()
  const insets = useDeviceInsets()
  const [sheet, setSheet] = useState({
    width: window.width,
    height: window.height
  })
  const wide = window.kind === 'split' || window.kind === 'stack'
  return (
    <View
      style={{ flex: 1 }}
      onLayout={({ nativeEvent: { layout } }) =>
        setSheet({ width: layout.width, height: layout.height })
      }
    >
      <InnerLayout.Provider
        value={
          wide
            ? {
                ...window,
                ...sheet,
                kind: 'stack',
                nav: 'none',
                split: sheet.width,
                gap: 0,
                sheet: true
              }
            : null
        }
      >
        <SafeAreaInsetsContext.Provider value={{ ...insets, top: 10 }}>
          {children}
        </SafeAreaInsetsContext.Provider>
      </InnerLayout.Provider>
    </View>
  )
}

/** Medidas da navegação de cada aparelho, as do design (gen/adapt-dev.js). */
export const NAV = {
  /** A barra flutuante do iPad e do dobrável aberto. */
  float: { height: 62, gap: 4 },
  /** A faixa da direita do Duo: 62 de largura a 10 da borda. */
  duoRail: { width: 84 },
  /** O rail dos Galaxy Tab: 84 de largura a 10 da borda. */
  rail: { width: 100 }
}

/**
 * O pé da barra do celular: 21 nos iPhone com a barra de início, onde o
 * sistema põe a dele. No Android, acima dos gestos ou dos três botões.
 */
export const phoneBarBottom = (safe: number) =>
  Platform.OS === 'ios' ? Math.max(safe - 13, 12) : safe + 8

/**
 * A barra também na tela de fora do Flip, que no torcedor não tem navegação.
 * ponytail: o painel do bar usa a do celular ali; ganha a dela quando o app
 * sair no Android.
 */
export const BarOnCover = createContext(false)

/** A navegação que está na tela: a barra e a folga das telas saem daqui. */
export function useNavKind() {
  const { nav } = useLayout()
  const onCover = useContext(BarOnCover)
  return nav === 'none' && onCover ? 'tabs' : nav
}

/**
 * O que a navegação tira da tela: embaixo (a barra) e
 * dos lados (as faixas do Duo e do Galaxy Tab). As telas das abas somam isso
 * ao próprio respiro.
 */
export function useNavInsets() {
  const insets = useSafeAreaInsets()
  const nav = useNavKind()
  if (nav === 'duoRail')
    return { bottom: insets.bottom, left: 0, right: NAV.duoRail.width }
  if (nav === 'rail')
    return { bottom: insets.bottom, left: NAV.rail.width, right: 0 }
  // A tela de fora do Flip não tem navegação.
  if (nav === 'none') return { bottom: insets.bottom, left: 0, right: 0 }
  if (nav === 'float')
    return {
      bottom: insets.bottom + NAV.float.gap + NAV.float.height,
      left: 0,
      right: 0
    }
  // A barra do celular, com 13 de respiro até o conteúdo.
  return {
    bottom: phoneBarBottom(insets.bottom) + NAV.float.height + 13,
    left: 0,
    right: 0
  }
}

/** A coluna das telas que são uma lista só, no tablet e no dobrável aberto. */
const COLUMN = 640

/**
 * A coluna da tela que é uma lista só. `column(16)` é a margem de 16 no
 * celular, a coluna no meio do tablet e, no Duo fechado, fora da faixa da
 * direita (o relógio e a rede). Pela largura de onde a tela está, não da
 * janela: empilhada num modal, o iPad a mostra numa folha de 700. Vai no
 * `contentContainerStyle`, para a margem também rolar, e no que é preso por
 * cima (cabeçalho, rodapé), sem `left` nem `right`, para alinhar.
 */
export function useColumn(max = COLUMN) {
  // Aberto, a coluna fica no meio e não chega ao relógio.
  const strip = useLayout().kind === 'duoClosed' ? NAV.duoRail.width : 0
  return (gutter: number) =>
    ({
      width: '100%',
      maxWidth: max + strip,
      alignSelf: 'center',
      paddingLeft: gutter,
      paddingRight: gutter + strip
    }) as const
}

/** A mesma coluna, em números, nas telas com a barra à vista: soma a folga da navegação. */
export function useColumnInsets(max = COLUMN) {
  const nav = useNavInsets()
  const { width } = useLayout()
  const side = Math.max(0, (width - nav.left - nav.right - max) / 2)
  return { ...nav, left: nav.left + side, right: nav.right + side }
}

/** Tablet e dobrável aberto: numa tela curta sobra altura. */
export function useRoomy() {
  const { kind } = useLayout()
  return kind === 'stack' || kind === 'split'
}

/**
 * Desce o botão até o rodapé no celular. Com altura de sobra não desce: o
 * botão fica junto do conteúdo, sem um vão de meia tela no meio.
 */
export function Push() {
  return <View style={!useRoomy() && { flex: 1 }} />
}

/**
 * O `Svg` com medidas em % (tracejado de lado a lado, trama de pontos). No iOS
 * o react-native-svg guarda o traçado feito no primeiro tamanho: sem nascer de
 * novo ao girar o tablet ou abrir o dobrável, ficava na medida antiga. A
 * janela muda primeiro; as colunas, com a área do app, um instante depois.
 */
export function FluidSvg(props: SvgProps) {
  const window = useWindowDimensions().width
  const app = useSafeAreaFrame().width
  return <Svg key={`${window} ${app}`} {...props} />
}

/** O fundo que enche a tela. */
export function BackdropSvg({ children }: { children: ReactNode }) {
  return (
    <FluidSvg style={StyleSheet.absoluteFill} pointerEvents="none">
      {children}
    </FluidSvg>
  )
}

/**
 * O fundo da janela na cor do app: no Android em tela grande, a faixa da barra
 * de tarefas fixa mostra a janela, que era cinza.
 */
export function useWindowBackground() {
  const dark = useDark()
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(dark ? INK : PAPER).catch(() => {})
  }, [dark])
}

/**
 * No Android, o celular e a capa do dobrável ficam em retrato; o tablet e o
 * dobrável aberto giram. No iPhone quem segura é o Info.plist (`app.json`):
 * travado daqui, o Duo continuava preso em retrato depois de aberto.
 */
export function usePortraitLock() {
  const lock = locksPortrait(useWindowDimensions())
  useEffect(() => {
    if (Platform.OS !== 'android') return
    ScreenOrientation.lockAsync(
      lock
        ? ScreenOrientation.OrientationLock.PORTRAIT_UP
        : ScreenOrientation.OrientationLock.DEFAULT
    ).catch(() => {})
  }, [lock])
}
