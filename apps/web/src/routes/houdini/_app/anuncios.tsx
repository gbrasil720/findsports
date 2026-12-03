import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useState } from 'react'
import { toast } from 'sonner'
import { formatDateTime, parseReais } from '@/components/houdini/format'
import { HoudiniShell, PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/anuncios')({
  head: () => ({ meta: [{ title: 'Anúncios — Houdini' }] }),
  component: AnunciosPage
})

type Campaign =
  inferRouterOutputs<AppRouter>['houdini']['ads']['overview']['campaigns'][number]

const brl = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const int = (n: number) => n.toLocaleString('pt-BR')
const pct = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(1).replace('.', ',')}%` : '—'
const per = (cents: number | null, n: number) =>
  cents !== null && n ? brl(cents / n) : '—'

const LINK_EXAMPLE =
  'https://www.onside.sh/dashboard?utm_source=instagram&utm_medium=paid&utm_campaign=nome-da-campanha'

function NumbersForm({
  campaign,
  onDone
}: {
  campaign: Campaign | null
  onDone: () => void
}) {
  const trpc = useTRPC()
  const [name, setName] = useState(campaign?.campaign ?? '')
  const [spend, setSpend] = useState(
    campaign?.spendCents != null
      ? (campaign.spendCents / 100).toFixed(2).replace('.', ',')
      : ''
  )
  const [impressions, setImpressions] = useState(
    campaign?.impressions != null ? String(campaign.impressions) : ''
  )
  const [clicks, setClicks] = useState(
    campaign?.clicks != null ? String(campaign.clicks) : ''
  )
  const queryClient = useQueryClient()
  // Aviso e lista no hook (saem mesmo com o formulário já fechado); fechar o
  // editor no `mutate`, para um salvamento antigo não fechar outro editor.
  const save = useMutation(
    trpc.houdini.ads.setNumbers.mutationOptions({
      onSuccess: () => {
        toast.success('Números anotados.')
        void queryClient.invalidateQueries({
          queryKey: trpc.houdini.ads.overview.queryKey()
        })
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não deu para anotar.'))
    })
  )

  return (
    <form
      method="post"
      className="hd-card"
      style={{ gap: 12 }}
      aria-labelledby="ad-form"
      onSubmit={(event) => {
        event.preventDefault()
        const spendCents = parseReais(spend)
        if (spendCents === null) {
          toast.error('Gasto em reais, como 27,31.')
          return
        }
        save.mutate(
          {
            campaign: name.trim().toLowerCase(),
            spendCents,
            impressions: Number(impressions) || 0,
            clicks: Number(clicks) || 0
          },
          { onSuccess: onDone }
        )
      }}
    >
      <div className="hd-card-hd">
        <h2 id="ad-form" className="hd-h2">
          Anotar números da Meta
        </h2>
      </div>
      <p className="hd-small" style={{ margin: 0 }}>
        Copie do Instagram (post › Ver insights) ou do Gerenciador de Anúncios.
        Os valores substituem os anteriores: anote o total até agora.
      </p>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 8
        }}
      >
        <label className="hd-label">
          Campanha (utm_campaign)
          <input
            className="hd-input hd-mono"
            disabled={save.isPending}
            required
            pattern="[a-z0-9._\(\)\-]+"
            value={name}
            readOnly={Boolean(campaign)}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="hd-label">
          Gasto (R$)
          <input
            className="hd-input"
            disabled={save.isPending}
            inputMode="decimal"
            required
            value={spend}
            onChange={(event) => setSpend(event.target.value)}
          />
        </label>
        <label className="hd-label">
          Impressões
          <input
            className="hd-input"
            disabled={save.isPending}
            type="number"
            min={0}
            required
            value={impressions}
            onChange={(event) => setImpressions(event.target.value)}
          />
        </label>
        <label className="hd-label">
          Cliques no link
          <input
            className="hd-input"
            disabled={save.isPending}
            type="number"
            min={0}
            required
            value={clicks}
            onChange={(event) => setClicks(event.target.value)}
          />
        </label>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="submit"
          className="hd-btn hd-btn-primary"
          disabled={save.isPending}
        >
          {save.isPending ? 'Anotando…' : 'Anotar'}
        </button>
        <button type="button" className="hd-btn" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  )
}

const plural = (n: number, one: string, many: string) =>
  `${int(n)} ${n === 1 ? one : many}`

function CampaignCard({
  campaign: c,
  onEdit
}: {
  campaign: Campaign
  onEdit: () => void
}) {
  const stats: [string, string, string?][] = [
    ['Gasto', c.spendCents !== null ? brl(c.spendCents) : '—'],
    [
      'Cliques no link',
      c.clicks !== null ? int(c.clicks) : '—',
      c.impressions
        ? `${pct(c.clicks ?? 0, c.impressions)} de ${int(c.impressions)} impressões`
        : undefined
    ],
    ['Custo por clique', per(c.spendCents, c.clicks ?? 0)],
    [
      'Cadastros',
      int(c.signups),
      `${plural(c.fans, 'torcedor', 'torcedores')} · ${plural(c.pubs, 'bar', 'bares')}`
    ],
    ['Clique › cadastro', c.clicks ? pct(c.signups, c.clicks) : '—'],
    ['Custo por cadastro', per(c.spendCents, c.signups)],
    ['E-mail confirmado', int(c.verified), pct(c.verified, c.signups)],
    ['Onboarding feito', int(c.onboarded), pct(c.onboarded, c.signups)],
    ['Bares no ar', int(c.barsLive)]
  ]
  return (
    <section
      className="hd-card"
      aria-label={`Campanha ${c.campaign}`}
      style={{ gap: 14 }}
    >
      <div className="hd-card-hd">
        <div style={{ minWidth: 0 }}>
          <h2 className="hd-h2 hd-mono" style={{ overflowWrap: 'anywhere' }}>
            {c.campaign}
          </h2>
          <span className="hd-sub">
            {c.sources.join(', ') || 'sem cadastro ainda'}
            {c.last ? ` · último cadastro ${formatDateTime(c.last)}` : ''}
          </span>
        </div>
        <button type="button" className="hd-btn" onClick={onEdit}>
          Anotar números
        </button>
      </div>
      <dl
        className="hd-dl"
        style={{
          gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))'
        }}
      >
        {stats.map(([label, value, sub]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value}
              {sub ? (
                <span
                  className="hd-sub"
                  style={{ display: 'block', fontWeight: 400 }}
                >
                  {sub}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {c.numbersUpdatedAt ? (
        <p className="hd-small" style={{ margin: 0 }}>
          Números da Meta anotados em {formatDateTime(c.numbersUpdatedAt)}.
        </p>
      ) : (
        <p className="hd-small" style={{ margin: 0 }}>
          Sem números da Meta ainda: “Anotar números” para ver os custos.
        </p>
      )}
    </section>
  )
}

function AnunciosPage() {
  const { env, admin } = Route.useRouteContext()
  const trpc = useTRPC()
  const overview = useQuery({
    ...trpc.houdini.ads.overview.queryOptions(),
    meta: { errorToast: false }
  })
  // `undefined`: formulário fechado; `null`: campanha nova.
  const [editing, setEditing] = useState<Campaign | null | undefined>()
  const closeForm = () => setEditing(undefined)

  const campaigns = overview.data?.campaigns ?? []

  return (
    <HoudiniShell env={env} user={admin}>
      <div className="hd-page">
        <PageHead
          overline="Crescimento"
          title="Anúncios"
          summary="Quem se cadastrou por link de anúncio, por campanha, ao lado do que a campanha custou."
          actions={
            <button
              type="button"
              className="hd-btn hd-btn-primary"
              onClick={() => setEditing(null)}
            >
              Anotar campanha
            </button>
          }
        />

        {editing !== undefined ? (
          <NumbersForm
            // Prefixo: uma campanha chamada "nova" não divide a chave do formulário novo.
            key={editing ? `c:${editing.campaign}` : 'nova'}
            campaign={editing}
            onDone={closeForm}
          />
        ) : null}

        {overview.isError ? (
          <div className="hd-card" role="alert">
            <p style={{ margin: 0 }}>
              {getUserFacingMessage(
                overview.error,
                'Não foi possível ler os anúncios.'
              )}
            </p>
            <button
              type="button"
              className="hd-btn"
              style={{ alignSelf: 'flex-start', marginTop: 12 }}
              onClick={() => void overview.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        ) : !overview.data ? (
          <div className="hd-skeleton" style={{ height: 320 }} />
        ) : (
          <>
            {campaigns.map((c) => (
              <CampaignCard
                key={c.campaign}
                campaign={c}
                onEdit={() => setEditing(c)}
              />
            ))}
            {campaigns.length ? null : (
              <p className="hd-empty">
                Nenhum cadastro por link de anúncio ainda.
              </p>
            )}
          </>
        )}

        <section
          className="hd-card"
          aria-labelledby="ad-link"
          style={{ gap: 8 }}
        >
          <div className="hd-card-hd">
            <h2 id="ad-link" className="hd-h2">
              Como montar o link do anúncio
            </h2>
          </div>
          <code className="hd-mono hd-small" style={{ wordBreak: 'break-all' }}>
            {LINK_EXAMPLE}
          </code>
          <p className="hd-small" style={{ margin: 0 }}>
            Um <code className="hd-mono">utm_campaign</code> por anúncio, em
            minúsculas e com hífen. Quem abre o link e cria a conta pelo web em
            até 30 dias conta aqui, mesmo sem aceitar cookies de análise; vale o
            último link com UTM que a pessoa abriu. Cadastro pelo app não entra.
          </p>
        </section>
      </div>
    </HoudiniShell>
  )
}
