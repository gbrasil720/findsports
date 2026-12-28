import type { ReactNode } from 'react'
import { Image, useWindowDimensions } from 'react-native'
import { useShot } from '@/components/explore-state'
import { useStatusBar } from '@/components/ui'

/**
 * O que fica sob o menu de vidro das abas "Você" e "Bar": a foto da última
 * aba vista (`useShot`). Sem foto ainda, a cópia viva da primeira aba.
 */
export function MenuBackdrop({ fallback }: { fallback: ReactNode }) {
  const shot = useShot()
  const { width, height } = useWindowDimensions()
  // A barra de status segue a foto, não o tema de agora: sem isto, quem chega
  // de uma tela escura (o código, o nível) ficava com o relógio branco no
  // claro, e trocar o tema do sistema com o menu aberto deixava o relógio da
  // cor da foto.
  useStatusBar(shot ? (shot.dark ? 'light' : 'dark') : 'auto')
  if (!shot) return fallback
  return (
    <Image
      source={{ uri: shot.uri }}
      style={{ width, height }}
      accessibilityIgnoresInvertColors
    />
  )
}
