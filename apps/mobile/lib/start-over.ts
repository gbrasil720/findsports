import { type Href, router } from 'expo-router'

/**
 * Fecha tudo e troca a primeira tela. Só o `replace`, de uma tela por cima das
 * abas, abria outra cópia delas ali, dentro da folha.
 */
export function startOver(href: Href) {
  if (router.canDismiss()) router.dismissAll()
  router.replace(href)
}
