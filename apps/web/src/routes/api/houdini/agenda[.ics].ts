import { createFileRoute } from '@tanstack/react-router'

/**
 * Feed da agenda do Comercial para o Google Agenda, sem sessão: o segredo é
 * o `token` da URL (`crm.ics_token`). Ver `lib/crm/agenda.ts`.
 */
export const Route = createFileRoute('/api/houdini/agenda.ics')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // Import dentro do handler: o banco não vai ao bundle do navegador.
        const { agendaIcsResponse } = await import(
          '@findsports_oficial/api/lib/crm/agenda'
        )
        return agendaIcsResponse(request)
      }
    }
  }
})
