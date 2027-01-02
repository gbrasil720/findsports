import { useQuery } from '@tanstack/react-query'
import { trpc } from '@/lib/trpc'

/*
 * O bar do dono logado (rodada 10) e o plano que vale agora. A regra é a do
 * servidor (`getCurrentPlan`, `packages/api/src/lib/current-plan.ts`): ativa
 * vale o plano; em teste, até o fim do período; o resto, nenhum. Aqui só
 * decide o que desenhar: o servidor confere de novo cada pedido.
 */

export type Plan = 'starter' | 'pro' | 'elite'

export const PLAN_NAMES: Record<Plan, string> = {
  starter: 'Starter',
  pro: 'Pro',
  elite: 'Elite'
}

/**
 * Preço por mês em reais: a tabela e o de fundador (tabela − 28). A fonte é
 * o catálogo do web (`apps/web/src/lib/plan-catalog.ts`, `pricesFor`), que o
 * teste de lá amarra aos Termos de Uso.
 */
export const PLAN_PRICES: Record<Plan, { table: number; founder: number }> = {
  starter: { table: 97, founder: 69 },
  pro: { table: 147, founder: 119 },
  elite: { table: 297, founder: 269 }
}

export type PlanCharge = { now: number; list: number | null }

/**
 * O preço da vitrine, como o painel (`planChargeForShowcase`): o de fundador
 * só enquanto o cupom vale no Stripe; esgotado ou expirado, a tabela.
 * ponytail: enquanto a consulta não volta, mostra o de fundador (o caso de
 * hoje); se ele acabar, o número troca na tela.
 */
export function usePlanPrices() {
  const coupon = useQuery(trpc.pub.getFounderCouponAvailable.queryOptions())
  const founder = coupon.isError ? false : (coupon.data?.available ?? true)
  return (plan: Plan): PlanCharge =>
    founder
      ? { now: PLAN_PRICES[plan].founder, list: PLAN_PRICES[plan].table }
      : { now: PLAN_PRICES[plan].table, list: null }
}

/**
 * O que a assinatura cobra: a tabela menos o desconto gravado pelo webhook. No
 * anual (WEB-442) são dez meses, e o desconto gravado já é o do ano.
 */
export function subscriptionCharge(
  plan: Plan,
  discountReais: number | null | undefined,
  interval?: 'month' | 'year' | null
): PlanCharge {
  const table = PLAN_PRICES[plan].table * (interval === 'year' ? 10 : 1)
  return discountReais && discountReais > 0
    ? { now: table - discountReais, list: table }
    : { now: table, list: null }
}

export function currentPlan(
  subscription: {
    plan: Plan
    status: string
    currentPeriodEnd: string | Date | null
  } | null,
  now = Date.now()
): Plan | null {
  if (!subscription) return null
  if (subscription.status === 'active') return subscription.plan
  if (
    subscription.status === 'trialing' &&
    subscription.currentPeriodEnd !== null &&
    new Date(subscription.currentPeriodEnd).getTime() > now
  )
    return subscription.plan
  return null
}

export function useOwnerBar() {
  const query = useQuery(trpc.pub.getMe.queryOptions())
  const bar = query.data
  const plan = currentPlan(bar?.subscription ?? null)
  return {
    bar,
    plan,
    planName: plan ? PLAN_NAMES[plan] : null,
    /** Código do balcão, quem vai, oferta e validação: só no Elite vigente. */
    elite: plan === 'elite',
    /** No teste, ainda em vigor: vencido, não há o que testar. */
    trial: bar?.subscription?.status === 'trialing' && plan !== null,
    /** Sem horário da semana: o "Completar o perfil" só o pede a quem não tem. */
    askHours: !((bar?.openingHours ?? []) as unknown[]).some(Boolean),
    // Só sem o bar na mão: releitura que falha não troca a tela pelo erro.
    error: query.isLoadingError ? query.error : null,
    /** A conta é de bar, mas o bar ainda não existe: falta o cadastro. */
    noBar:
      (query.error as { data?: { code?: string } } | null)?.data?.code ===
      'NOT_FOUND',
    refetch: query.refetch,
    pending: query.isPending
  }
}
