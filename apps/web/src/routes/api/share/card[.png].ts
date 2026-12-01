import { createFileRoute } from '@tanstack/react-router'

/** O cartão de compartilhar um jogo em PNG (`lib/share-card/http.ts`). */
export const Route = createFileRoute('/api/share/card.png')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // Import dentro do handler: o renderizador e o banco não podem ir
        // para o bundle do navegador junto com a árvore de rotas.
        const { shareCardResponse } = await import(
          '@findsports_oficial/api/lib/share-card/http'
        )
        return shareCardResponse(request)
      }
    }
  }
})
