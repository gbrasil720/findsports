import { Image, useWindowDimensions } from 'react-native'
import { useShot } from '@/components/explore-state'
import { useStatusBar } from '@/components/ui'
import Explore from '../explore'

/*
 * A aba "Você" mostra a aba de onde se veio (Explorar ou Seus bares) sob o
 * menu de vidro (2c); o menu fica em `../_layout.tsx`. Por baixo vai a foto
 * dela (`useShot`). Sem foto ainda, vai a cópia viva do Explorar.
 */
export default function YouBehindMenu() {
  const shot = useShot()
  const { width, height } = useWindowDimensions()
  // A barra de status segue a foto, não o tema de agora: sem isto, quem chega
  // de uma tela escura (o código, o nível) ficava com o relógio branco no
  // claro, e trocar o tema do sistema com o menu aberto deixava o relógio da
  // cor da foto.
  useStatusBar(shot ? (shot.dark ? 'light' : 'dark') : 'auto')
  if (!shot) return <Explore capture={false} />
  return (
    <Image
      source={{ uri: shot.uri }}
      style={{ width, height }}
      accessibilityIgnoresInvertColors
    />
  )
}
