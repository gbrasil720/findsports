import {
  PROFILE_ALERT_DISMISS_DAYS,
  type ProfileAlert
} from '@findsports_oficial/db/profile-alerts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

/*
 * Alerta de perfil do bar: um assunto por vez, vindo de `pub.getProfileAlert`,
 * que em Hoje vira o recado do Jules (`hoje.tsx`). O link leva a Meu espaço já
 * no campo (`#<id>`, que `irParaCampo` rola e foca); o "Agora não" vale 3 dias.
 * Erro na leitura não mostra nada: é sugestão.
 */

export const ALERTA_TEXTO: Record<
  ProfileAlert,
  { titulo: string; texto: string; acao: string; campo: string }
> = {
  horario: {
    titulo: 'Seu bar está sem horário de funcionamento',
    texto: 'Sem ele, o app não mostra se vocês estão abertos agora.',
    acao: 'Informar horário',
    campo: 'esp-hor'
  },
  whatsapp: {
    titulo: 'O botão de WhatsApp não aparece no seu perfil',
    texto:
      'Confirme que o telefone do bar recebe mensagem para o torcedor poder chamar.',
    acao: 'Confirmar WhatsApp',
    campo: 'esp-wpp'
  },
  oferta: {
    titulo: 'Seu bar está sem oferta da casa',
    texto: 'Quem filtra por “Oferta da casa” na busca não encontra o seu bar.',
    acao: 'Escrever a oferta',
    campo: 'esp-oferta'
  },
  cardapio: {
    titulo: 'Seu bar está sem cardápio',
    texto:
      'Com o link, o torcedor confere o que tem e quanto custa antes de sair de casa.',
    acao: 'Adicionar cardápio',
    campo: 'esp-menu'
  },
  descricao: {
    titulo: 'Seu perfil está sem descrição',
    texto:
      'Duas linhas sobre a casa em dia de jogo ajudam quem não conhece a escolher.',
    acao: 'Escrever descrição',
    campo: 'esp-desc'
  },
  times: {
    titulo: 'Você ainda não marcou os times da casa',
    texto: 'Os jogos deles passam a vir primeiro nas sugestões da semana.',
    acao: 'Escolher os times',
    campo: 'esp-tdc'
  }
}

/** "19 nov": o dia em que o assunto volta, no relógio de Brasília. */
export function diaDaVolta(now = new Date()): string {
  const volta = new Date(
    now.getTime() + PROFILE_ALERT_DISMISS_DAYS * 86_400_000
  )
  const partes = new Intl.DateTimeFormat('pt-BR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Sao_Paulo'
  }).formatToParts(volta)
  const dia = partes.find((p) => p.type === 'day')?.value ?? ''
  const mes = (partes.find((p) => p.type === 'month')?.value ?? '').replace(
    '.',
    ''
  )
  return `${dia} ${mes}`
}

/**
 * O assunto do dia e o "Agora não" dele. Só lê quando pode mostrar (`cabe`):
 * a leitura marca o assunto como visto hoje.
 */
export function useAlertaDePerfil(cabe: boolean) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const { data } = useQuery({
    ...trpc.pub.getProfileAlert.queryOptions(),
    enabled: cabe,
    meta: { errorToast: false }
  })
  const dispensar = useMutation(
    trpc.pub.dismissProfileAlert.mutationOptions({
      meta: { errorToast: false }
    })
  )
  const alerta = cabe ? (data?.alert ?? null) : null

  const agoraNao = async () => {
    if (!alerta) return
    const key = trpc.pub.getProfileAlert.queryKey()
    const antes = queryClient.getQueryData(key)
    queryClient.setQueryData(key, { alert: null })
    try {
      await dispensar.mutateAsync({ alert: alerta })
      toast(`Tudo bem. Lembramos de novo em ${diaDaVolta()}.`)
    } catch (error) {
      queryClient.setQueryData(key, antes)
      toast.error(
        getUserFacingMessage(
          error,
          'Não deu para dispensar o aviso. Tente de novo.'
        )
      )
    }
  }
  return { alerta, agoraNao }
}

/**
 * Meu espaço aberto por `#<id>` (o link do alerta): rola até o campo e o
 * foca. Cabeçalho de seção (`esp-hor`, `esp-tdc`) foca o primeiro controle dela.
 * A seção pode chegar depois (plano carregando), então tenta por ~2 s.
 */
export function irParaCampo(id: string): () => void {
  let tentativas = 0
  let frame = 0
  const tentar = () => {
    const el = document.getElementById(id)
    if (!el) {
      if (++tentativas < 120) frame = requestAnimationFrame(tentar)
      return
    }
    const campo = el.matches('input, textarea, button')
      ? el
      : el
          .closest('section')
          ?.querySelector<HTMLElement>('input, textarea, button')
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    campo?.focus({ preventScroll: true })
  }
  frame = requestAnimationFrame(tentar)
  return () => cancelAnimationFrame(frame)
}
