import { limparEventoSentry } from '@findsports_oficial/api/lib/sentry-scrub'
import * as Sentry from '@sentry/react-native'

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN

/**
 * Queda nativa, app travado e erro de JavaScript. O DSN só existe no perfil
 * `production` do `eas.json`: Expo Go, build local e o do simulador no CI não
 * enviam nada. Importado antes de tudo em `index.ts`.
 */
Sentry.init({
  dsn,
  enabled: Boolean(dsn) && !__DEV__,
  environment: 'production',
  initialScope: { tags: { onde: 'app' } },
  sendDefaultPii: false,
  // Rede da pessoa, não defeito. A falha do servidor sai pelo Worker.
  ignoreErrors: ['AbortError', 'Network request failed', 'Network Error'],
  beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
  beforeSend: limparEventoSentry,
  // A queda nativa não passa pelo `beforeSend`, e o rastro de rede do iOS
  // guarda a query do tRPC, com a localização. Vai direto ao SDK nativo; o
  // tipo do JavaScript não o conhece.
  ...{ enableNetworkBreadcrumbs: false }
})
