import { createFileRoute } from '@tanstack/react-router'

/** O link curto de um cartão de compartilhar: conta a abertura e leva ao bar. */
export const Route = createFileRoute('/j/$code')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const { shareLinkRedirect } = await import(
          '@findsports_oficial/api/lib/share-card/http'
        )
        return shareLinkRedirect(params.code.toUpperCase(), request)
      }
    }
  }
})
