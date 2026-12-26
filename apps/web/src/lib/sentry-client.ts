import { limparEventoSentry } from '@findsports_oficial/api/lib/sentry-scrub'
import { captureException, init } from '@sentry/browser'

import { env } from './env'

/** Só por `import()`, a partir de `lib/sentry.ts`. */
export function iniciar() {
  init({
    dsn: env.VITE_SENTRY_DSN,
    release: env.VITE_SENTRY_RELEASE,
    environment: location.hostname.endsWith('onside.sh')
      ? 'production'
      : 'preview',
    initialScope: { tags: { onde: 'navegador' } },
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false
    },
    // Só o nosso código: extensão e script injetado por webview não contam.
    allowUrls: [location.origin],
    // Rede da pessoa, não defeito. A falha do servidor sai pelo Worker.
    ignoreErrors: [
      'AbortError',
      'Failed to fetch',
      'Load failed',
      'NetworkError',
      'ResizeObserver loop'
    ],
    beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
    beforeSend: limparEventoSentry
  })
}

export function enviar(erro: unknown, tags?: Record<string, string>) {
  captureException(erro, { tags })
}
