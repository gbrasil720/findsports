import { createFileRoute } from '@tanstack/react-router'

/** O cartaz da semana do bar em PNG (`lib/share-card/http.ts`). */
export const Route = createFileRoute('/api/share/week.png')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // Import dentro do handler: o renderizador e o banco não podem ir
        // para o bundle do navegador junto com a árvore de rotas.
        const { weekPosterResponse } = await import(
          '@findsports_oficial/api/lib/share-card/http'
        )
        return weekPosterResponse(request)
      }
    }
  }
})
