import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef } from 'react'
import {
  useMyBar,
  useMyEventCreationPolicy,
  useMySubscription
} from '@/components/admin/admin-queries'
import { analytics } from '@/lib/analytics'
import { eventLimitReachedTitle } from '@/lib/event-limit'
import {
  getLapsedPaidPlan,
  getShownPlan,
  isStarterSubscription
} from '@/lib/lapsed-plan'
import {
  getTrialNotice,
  getTrialProgress,
  isContractedTrial
} from '@/lib/plan-catalog'
import { getUserFacingMessage, isRetryableError } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

/*
 * Avisos do plano: bar fora do ar, teste acabando, fora das sugestões, limite
 * do Starter e plano parado (WEB-129, WEB-331, WEB-353, WEB-357). Hoje só diz o
 * que pede uma ação agora (a data do teste e os jogos que restam ficam no menu,
 * no Plano e em Jogos); Jogos mostra só o do limite, com a conta inteira.
 */

/** Dias do fim em que o teste do cadastro começa a aparecer em Hoje. */
const TESTE_ACABANDO = 14

/** O teste do cadastro no fim, sem contratação: a frase do aviso. */
function testeAcabando(
  subscription: Parameters<typeof getTrialNotice>[0]
): string | null {
  const notice = getTrialNotice(subscription)
  return notice &&
    subscription?.currentPeriodEnd &&
    !isContractedTrial(subscription) &&
    getTrialProgress(subscription.currentPeriodEnd).daysLeft <= TESTE_ACABANDO
    ? notice
    : null
}

export function usePlanStatus() {
  const trpc = useTRPC()
  const { data: bar } = useMyBar()
  const sub = useMySubscription()
  const policy = useMyEventCreationPolicy()
  const quality = useQuery({
    ...trpc.recommendations.getMyBarQualityStatus.queryOptions(),
    meta: { errorToast: false }
  })

  const subscription = sub.data
  const planKnown = sub.isFetched && !sub.isLoading && !sub.isError
  const limited = policy.data?.status === 'limited' ? policy.data : null
  const isStarter = planKnown && isStarterSubscription(subscription)
  const lapsedPlan = planKnown ? getLapsedPaidPlan(subscription) : null
  const remaining = limited?.remaining ?? null
  const isInactive = bar ? !bar.isActive : false
  return {
    sub,
    policy,
    quality,
    subscription,
    planKnown,
    isInactive,
    showLimit:
      (isStarter || lapsedPlan !== null) && !isInactive && remaining !== null,
    shownPlan: planKnown ? getShownPlan(subscription) : null,
    trialNotice: planKnown ? testeAcabando(subscription) : null,
    lapsedPlan,
    limited,
    remaining,
    isNearLimit: isStarter && remaining === 1,
    isAtLimit: limited ? !limited.canCreate : false
  }
}

type Tone = 'info' | 'warn' | 'error'

function Aviso({
  tone,
  title,
  children,
  action
}: {
  tone: Tone
  title?: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div
      className={`pn-aviso is-${tone}`}
      role={tone === 'error' ? 'alert' : undefined}
    >
      <div className="pn-aviso-t">
        {title ? <b>{title}</b> : null}
        {children ? <p>{children}</p> : null}
      </div>
      {action}
    </div>
  )
}

function Retry({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" className="pm-neutro" onClick={onRetry}>
      Tentar novamente
    </button>
  )
}

function ActionLink({
  to,
  children,
  plan,
  forte
}: {
  to: '/plan' | '/admin/billing'
  children: ReactNode
  plan?: boolean
  /** Bar fora do ar: nada mais na tela vem antes. */
  forte?: boolean
}) {
  return (
    <Link
      to={to}
      search={plan ? { origin: 'admin' } : undefined}
      className={forte ? 'pm-vai' : 'pm-neutro'}
    >
      {children}
    </Link>
  )
}

export function Avisos({ only }: { only?: 'limit' }) {
  const s = usePlanStatus()
  const limitTracked = useRef(false)

  useEffect(() => {
    if (s.isAtLimit && !limitTracked.current) {
      analytics.eventLimitReached()
      limitTracked.current = true
    }
  }, [s.isAtLimit])

  const pedeAcao = s.isAtLimit || s.isNearLimit || s.lapsedPlan !== null
  const limit = s.showLimit ? (
    <Aviso
      key="limit"
      tone={pedeAcao ? 'warn' : 'info'}
      title={
        s.isAtLimit
          ? eventLimitReachedTitle(s.limited?.periodEnd ?? null)
          : s.lapsedPlan
            ? `${s.lapsedPlan.label}: ${s.remaining} de ${s.limited?.limit ?? 0} jogos restantes`
            : s.isNearLimit
              ? 'Último jogo disponível no plano Starter'
              : `Plano Starter: ${s.remaining} de ${s.limited?.limit ?? 0} jogos restantes`
      }
      action={
        s.lapsedPlan ? (
          <ActionLink to="/admin/billing">Regularizar assinatura</ActionLink>
        ) : s.isAtLimit || s.isNearLimit ? (
          <ActionLink to="/plan" plan>
            Fazer upgrade
          </ActionLink>
        ) : null
      }
    >
      {s.lapsedPlan
        ? `${s.lapsedPlan.cause} Os jogos ilimitados voltam assim que a assinatura for regularizada.`
        : s.isAtLimit
          ? 'Faça upgrade para o plano Pro e cadastre jogos ilimitados.'
          : s.isNearLimit
            ? 'Considere fazer upgrade para o Pro antes de atingir o limite.'
            : `Você usou ${s.limited?.used ?? 0} jogo${s.limited?.used !== 1 ? 's' : ''} neste período de cobrança.`}
    </Aviso>
  ) : null

  if (only === 'limit') {
    return limit ? <div className="pn-avisos">{limit}</div> : null
  }

  const quality = s.quality.data
  const items = [
    s.sub.isError ? (
      <Aviso
        key="sub"
        tone="error"
        title={getUserFacingMessage(
          s.sub.error,
          'Não foi possível carregar a assinatura.'
        )}
        action={
          isRetryableError(s.sub.error) ? (
            <Retry onRetry={() => void s.sub.refetch()} />
          ) : null
        }
      />
    ) : null,
    s.policy.isError ? (
      <Aviso
        key="policy"
        tone="error"
        title={getUserFacingMessage(
          s.policy.error,
          'Não foi possível verificar a disponibilidade de eventos.'
        )}
        action={
          isRetryableError(s.policy.error) ? (
            <Retry onRetry={() => void s.policy.refetch()} />
          ) : null
        }
      />
    ) : null,
    s.isInactive ? (
      <Aviso
        key="inactive"
        tone="warn"
        title="Seu bar não está visível na plataforma"
        action={
          <ActionLink to="/plan" plan forte>
            Ver planos
          </ActionLink>
        }
      >
        Nenhum plano ou período de teste ativo. Ative um plano para aparecer nas
        buscas e no mapa.
      </Aviso>
    ) : null,
    s.trialNotice ? (
      <Aviso
        key="trial"
        tone="info"
        title={s.trialNotice.split(' · ')[0]}
        action={
          <ActionLink to="/plan" plan>
            Escolher o plano
          </ActionLink>
        }
      >
        <span className="pn-aviso-f">{s.trialNotice.split(' · ')[1]}.</span> Sem
        um plano, sua casa sai do ar.
      </Aviso>
    ) : null,
    s.quality.isError ? (
      <Aviso
        key="quality-error"
        tone="error"
        title="Não foi possível verificar as sugestões personalizadas."
        action={
          isRetryableError(s.quality.error) ? (
            <Retry onRetry={() => void s.quality.refetch()} />
          ) : null
        }
      />
    ) : quality?.commerciallyEligible && quality.protectedByQuality ? (
      <Aviso
        key="quality"
        tone="warn"
        title="Seu bar está temporariamente fora das sugestões personalizadas"
      >
        Nos últimos {quality.windowDays} dias,{' '}
        {quality.recentPositivePercentage}% de {quality.recentRatingCount}{' '}
        avaliações responderam “voltaria”. A elegibilidade retorna
        automaticamente ao atingir {quality.minimumPositivePercentage}% ou
        quando a amostra recente mudar. Seu perfil e sua presença na busca
        continuam ativos.
      </Aviso>
    ) : null,
    pedeAcao ? limit : null
  ].filter(Boolean)

  return items.length ? <div className="pn-avisos">{items}</div> : null
}
