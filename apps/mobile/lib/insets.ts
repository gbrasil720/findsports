import { useSafeAreaInsets as useDeviceInsets } from 'react-native-safe-area-context'
import { authClient } from './auth-client'
import { SKIN_BAND } from './skin-rules'

/** A altura que a faixa da pele soma ao topo: 0 na própria conta. */
export const useSkinBand = () =>
  authClient.useSession().data?.session.impersonatedBy ? SKIN_BAND : 0

/**
 * A área segura do app: a do aparelho mais a faixa da pele (`components/skin`).
 * As telas leem por aqui, nunca direto do `react-native-safe-area-context`,
 * senão o topo delas fica atrás da faixa.
 */
export function useSafeAreaInsets() {
  const insets = useDeviceInsets()
  const band = useSkinBand()
  return band ? { ...insets, top: insets.top + band } : insets
}
