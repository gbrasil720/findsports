/**
 * O loader das telas do Houdini: no SSR ele espera os dados, e a página sai
 * pronta; no cliente a troca de tela não espera, e a página mostra o próprio
 * carregando. Com o `preload="intent"` do menu, os dados já saem no hover.
 */
export function holdOnServer(prefetch: Promise<unknown>) {
  if (typeof window === 'undefined') return prefetch
  void prefetch
}
