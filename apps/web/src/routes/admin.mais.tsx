import { createFileRoute, redirect } from '@tanstack/react-router'

// A tela "Mais" do celular virou o menu do nome do bar (`painel-shell.tsx`).
export const Route = createFileRoute('/admin/mais')({
  beforeLoad: () => {
    throw redirect({ to: '/admin' })
  }
})
