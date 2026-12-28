import { MenuBackdrop } from '@/components/menu-backdrop'
import Explore from '../explore'

/*
 * A aba "Você" mostra a aba de onde se veio (Explorar ou Seus bares) sob o
 * menu de vidro (2c); o menu fica em `../_layout.tsx`.
 */
export default function YouBehindMenu() {
  return <MenuBackdrop fallback={<Explore capture={false} />} />
}
