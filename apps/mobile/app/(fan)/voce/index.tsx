import { useStatusBar } from '@/components/ui'

/**
 * O fundo da pilha da aba "Você": vazio e transparente. Sob o menu de vidro (2c,
 * em `../_layout.tsx`) aparece a aba de onde se veio (`TabScreens`).
 */
export default function YouBehindMenu() {
  useStatusBar('auto')
  return null
}
