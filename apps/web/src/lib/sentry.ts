import { env } from './env'

type Tags = Record<string, string>
type Cliente = typeof import('./sentry-client')

let cliente: Cliente | null = null
let ligado = false
/** O que quebrou antes de o SDK chegar. */
const fila: Array<{ erro: unknown; tags?: Tags }> = []

/** Manda um erro ao Sentry; sem DSN no build (dev, CI, E2E), não faz nada. */
export function reportarErro(erro: unknown, tags?: Tags) {
  if (!ligado) return
  if (cliente) cliente.enviar(erro, tags)
  else if (fila.length < 20) fila.push({ erro, tags })
}

/**
 * Erros do navegador. O SDK fica fora do JavaScript de entrada
 * (`docs/perf-home.md`): desce depois do `load`, e até lá o que quebrar espera
 * na fila. Sem cookie, sem armazenamento e sem dizer quem é a pessoa, por isso
 * não depende do aceite de cookies.
 */
export function iniciarSentry() {
  if (typeof window === 'undefined' || !env.VITE_SENTRY_DSN || ligado) return
  ligado = true
  const aoErro = (e: ErrorEvent) => reportarErro(e.error ?? e.message)
  const aRejeicao = (e: PromiseRejectionEvent) => reportarErro(e.reason)
  window.addEventListener('error', aoErro)
  window.addEventListener('unhandledrejection', aRejeicao)

  const carregar = () =>
    void import('./sentry-client').then(
      (modulo) => {
        // Daqui em diante o SDK ouve os dois sozinho.
        window.removeEventListener('error', aoErro)
        window.removeEventListener('unhandledrejection', aRejeicao)
        modulo.iniciar()
        cliente = modulo
        for (const { erro, tags } of fila.splice(0)) modulo.enviar(erro, tags)
      },
      // Bloqueador de anúncio ou rede fora: a página segue sem o SDK.
      () => {}
    )
  if (document.readyState === 'complete') carregar()
  else window.addEventListener('load', carregar, { once: true })
}
