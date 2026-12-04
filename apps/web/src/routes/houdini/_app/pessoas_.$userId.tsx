import { createFileRoute } from '@tanstack/react-router'

import { Ficha } from '@/components/houdini/pessoa-ficha'

/**
 * A ficha em página inteira: a do celular (tocar numa pessoa abre aqui) e o
 * "Página inteira" do computador. A mesma ficha da lista.
 */
export const Route = createFileRoute('/houdini/_app/pessoas_/$userId')({
  head: () => ({ meta: [{ title: 'Ficha · Houdini' }] }),
  loader: ({ context, params }) => {
    if (typeof window === 'undefined') return
    void context.queryClient.prefetchQuery({
      ...context.trpc.adminUsers.ficha.queryOptions({ userId: params.userId }),
      staleTime: 30_000
    })
  },
  component: FichaPage
})

function FichaPage() {
  const { admin } = Route.useRouteContext()
  const { userId } = Route.useParams()
  return (
    <div className="hd-page hd-pp is-page">
      <Ficha key={userId} userId={userId} meId={admin.id} page />
    </div>
  )
}
