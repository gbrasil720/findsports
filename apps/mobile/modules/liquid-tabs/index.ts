import { requireNativeView, requireOptionalNativeModule } from 'expo'
import type { Ref } from 'react'
import type {
  ColorValue,
  ImageResolvedAssetSource,
  ViewProps
} from 'react-native'

/*
 * As abas com a lente do sistema (iOS 26): o `UISegmentedControl`, que usa a
 * mesma lente da barra de abas, com a pílula na largura da aba. Só existe no
 * iPhone e em build (de loja ou de desenvolvimento): no Expo Go e no Android é
 * nulo.
 */

export type LiquidTabsRef = {
  /** Devolve a lente à aba de agora, quando a escolhida não abriu. */
  settle(): Promise<void>
}

type Props = ViewProps & {
  ref?: Ref<LiquidTabsRef>
  tabs: {
    label: string
    off: ImageResolvedAssetSource
    on: ImageResolvedAssetSource
  }[]
  selected: number
  /** O menu está aberto: a barra esmaece embaixo dele, e a lente vai junto. */
  covered: boolean
  pill: ColorValue
  vertical: boolean
  /** A aba tocada ou onde o dedo soltou a lente, mesmo que já seja a de agora. */
  onPick: (event: { nativeEvent: { index: number } }) => void
}

export const LiquidTabs = requireOptionalNativeModule('LiquidTabs')
  ? requireNativeView<Props>('LiquidTabs')
  : null
