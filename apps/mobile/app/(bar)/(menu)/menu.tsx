import { MenuBackdrop } from '@/components/menu-backdrop'
import Casa from '../casa'

/** A aba "Bar": a última aba do dono sob o menu de vidro (`../_layout.tsx`). */
export default function BarBehindMenu() {
  return <MenuBackdrop fallback={<Casa />} />
}
