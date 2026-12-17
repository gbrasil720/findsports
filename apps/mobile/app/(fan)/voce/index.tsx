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
  // A foto não diz a cor da barra de status: sem isto, quem chega de uma tela
  // escura (o código, o nível) ficava com o relógio branco no claro.
  useStatusBar('auto')
  if (!shot) return <Explore capture={false} />
  return (
    <Image
      source={{ uri: shot }}
      style={{ width, height }}
      accessibilityIgnoresInvertColors
    />
  )
}
