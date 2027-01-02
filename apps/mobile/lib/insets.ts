import { useSafeAreaInsets as useDeviceInsets } from 'react-native-safe-area-context'
import { authClient } from './auth-client'
import { useOnline } from './query-client'
import { SKIN_BAND } from './skin-rules'

/** A faixa "Sem internet" (`components/offline-banner`), com o respiro dela. */
const OFFLINE_BAND = 64

/** A altura que a faixa da pele soma ao topo: 0 na própria conta. */
const useSkinBand = () =>
  authClient.useSession().data?.session.impersonatedBy ? SKIN_BAND : 0

/** O que as faixas do topo cobrem da tela: a da pele e a de "Sem internet". */
export const useTopBand = () => {
  const skin = useSkinBand()
  return useOnline() ? skin : skin + OFFLINE_BAND
}

const useInsetsBelow = (band: number) => {
  const insets = useDeviceInsets()
  return band ? { ...insets, top: insets.top + band } : insets
}

/**
 * A área segura do app: a do aparelho mais as faixas do topo. As telas leem
 * por aqui, nunca direto do `react-native-safe-area-context`, senão o botão de
 * voltar fica atrás delas.
 */
export const useSafeAreaInsets = () => useInsetsBelow(useTopBand())

/** Onde a faixa "Sem internet" fica: abaixo da pele, sem contar ela mesma. */
export const useOfflineBannerInsets = () => useInsetsBelow(useSkinBand())
