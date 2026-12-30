import { handleAppStoreWebhook } from '@findsports_oficial/auth/app-store-webhook'
import { createFileRoute } from '@tanstack/react-router'

/** Assinatura pela App Store: avisos do Superwall (`app-store-webhook.ts`). */
export const Route = createFileRoute('/api/superwall/webhook')({
  server: {
    handlers: { POST: ({ request }) => handleAppStoreWebhook(request) }
  }
})
