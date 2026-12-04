import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { adTotals, costPer } from '@/components/houdini/ads'
import {
  formatDate,
  parseCount,
  parseReais,
  when
} from '@/components/houdini/format'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/anuncios')({
  head: () => ({ meta: [{ title: 'Anúncios · Houdini' }] }),
  // Só no navegador: o cliente tRPC fala com `/api/trpc` relativo, que o SSR
  // não resolve. Na navegação (e no preload do trilho) a tela já chega pronta.
  loader: async ({ context }) => {
    if (typeof window === 'undefined') return
    await context.queryClient.ensureQueryData(
      context.trpc.houdini.ads.overview.queryOptions()
    )
  },
  component: AnunciosPage
})

type Campaign =
  inferRouterOutputs<AppRouter>['houdini']['ads']['overview']['campaigns'][number]

const brl = (cents: number, digits = 2) =>
  (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  })
const int = (n: number) => n.toLocaleString('pt-BR')
const money = (cents: number | null) => (cents === null ? '–' : brl(cents))
/** "3,6%" de um passo para o seguinte. */
const pct = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(1).replace('.', ',')}%` : '–'
const roundPct = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : '–'

const LINK_EXAMPLE =
  'https://www.onside.sh/dashboard?utm_source=instagram&utm_medium=paid&utm_campaign=nome-da-campanha'

function AnunciosPage() {
  const trpc = useTRPC()
  const overview = useQuery({
    ...trpc.houdini.ads.overview.queryOptions(),
    meta: { errorToast: false }
  })
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'link' | 'new' | 'numbers' | null>(null)

  const campaigns = overview.data?.campaigns ?? []
  const picked =
    campaigns.find((c) => c.campaign === pickedKey) ?? campaigns[0] ?? null
  const totals = adTotals(campaigns)

  return (
    <div className="hd-page hd-ad">
      <PageHead
        title="Anúncios"
        summary="Quem se cadastrou por link de anúncio, ao lado do que cada campanha custou."
        actions={
          <>
            <button
              type="button"
              className="hd-btn"
              onClick={() => setDialog('link')}
            >
              Como montar o link
            </button>
            <button
              type="button"
              className="hd-btn hd-btn-ink"
              onClick={() => setDialog('new')}
            >
              Nova campanha
            </button>
          </>
        }
      />

      {overview.isError ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(
              overview.error,
              'Não foi possível ler os anúncios.'
            )}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void overview.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : !overview.data ? (
        <>
          <div className="hd-skeleton" style={{ height: 88 }} />
          <div className="hd-skeleton" style={{ height: 260 }} />
        </>
      ) : campaigns.length === 0 ? (
        <p className="hd-empty">
          Nenhum cadastro por link de anúncio ainda. “Como montar o link” diz
          como etiquetar o anúncio.
        </p>
      ) : (
        <>
          <dl className="hd-ad-totals">
            <div>
              <dt>Gasto anotado</dt>
              <dd>{brl(totals.spendCents, 0)}</dd>
            </div>
            <div>
              <dt>Cadastros por anúncio</dt>
              <dd>{int(totals.signups)}</dd>
            </div>
            <div>
              <dt>Custo por cadastro</dt>
              <dd>{money(totals.perSignupCents)}</dd>
            </div>
            <div>
              <dt>Bares no ar por anúncio</dt>
              <dd>{int(totals.barsLive)}</dd>
            </div>
          </dl>

          <section aria-label="Campanhas">
            <div className="hd-ad-table">
              <div className="hd-ad-row is-head" aria-hidden="true">
                <span>Campanha</span>
                <span>Gasto</span>
                <span>Cliques</span>
                <span>Cadastros</span>
                <span>Por cadastro</span>
                <span>Bares no ar</span>
                <span>Por bar no ar</span>
              </div>
              <ul className="hd-list">
                {campaigns.map((c) => (
                  <CampaignRow
                    key={c.campaign}
                    campaign={c}
                    selected={c.campaign === picked?.campaign}
                    onPick={() => setPickedKey(c.campaign)}
                  />
                ))}
              </ul>
            </div>
            <p className="hd-small hd-ad-note">
              “Por cadastro” e “por bar no ar” só contam campanhas com gasto
              anotado. Cadastro pelo app não entra.
            </p>
          </section>

          {picked ? (
            <CampaignDetail
              key={picked.campaign}
              campaign={picked}
              onNumbers={() => setDialog('numbers')}
            />
          ) : null}
        </>
      )}

      <div className="hd-ad-mobile-new">
        <button
          type="button"
          className="hd-btn is-lg is-block"
          onClick={() => setDialog('new')}
        >
          Nova campanha
        </button>
        <button
          type="button"
          className="hd-link-quiet"
          onClick={() => setDialog('link')}
        >
          Como montar o link
        </button>
      </div>

      {dialog === 'link' ? (
        <Dialog label="Como montar o link" onClose={() => setDialog(null)}>
          <h2 className="hd-ad-dialog-title">Como montar o link</h2>
          <code className="hd-ad-link">{LINK_EXAMPLE}</code>
          <p className="hd-small" style={{ margin: 0, lineHeight: 1.55 }}>
            Um <code className="hd-mono">utm_campaign</code> por anúncio, em
            minúsculas e com hífen. Quem abre o link e cria a conta pelo web em
            até 30 dias conta aqui, mesmo sem aceitar cookies de análise. Vale o
            último link com UTM que a pessoa abriu. Cadastro pelo app não entra.
          </p>
          <button
            type="button"
            className="hd-btn"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(LINK_EXAMPLE)
                .then(() => toast.success('Link copiado.'))
            }}
          >
            Copiar o exemplo
          </button>
        </Dialog>
      ) : null}
      {dialog === 'new' ? (
        <Dialog label="Nova campanha" onClose={() => setDialog(null)}>
          <NumbersForm campaign={null} onDone={() => setDialog(null)} />
        </Dialog>
      ) : null}
      {dialog === 'numbers' && picked ? (
        <Dialog label="Números da Meta" onClose={() => setDialog(null)}>
          <NumbersForm campaign={picked} onDone={() => setDialog(null)} />
        </Dialog>
      ) : null}
    </div>
  )
}

function CampaignRow({
  campaign: c,
  selected,
  onPick
}: {
  campaign: Campaign
  selected: boolean
  onPick: () => void
}) {
  const sources = c.sources.join(', ') || 'sem cadastro ainda'
  const perSignup = costPer(c.spendCents, c.signups)
  const perBar = costPer(c.spendCents, c.barsLive)
  // O cabeçalho das colunas é só visual: o nome de cada número vai aqui.
  const spoken = [
    c.campaign,
    `gasto ${c.spendCents === null ? 'não anotado' : brl(c.spendCents)}`,
    `cliques ${c.clicks === null ? 'não anotados' : int(c.clicks)}`,
    `cadastros ${int(c.signups)}`,
    `por cadastro ${money(perSignup)}`,
    `bares no ar ${int(c.barsLive)}`,
    `por bar no ar ${money(perBar)}`
  ].join(', ')
  return (
    <li aria-current={selected || undefined}>
      <button
        type="button"
        className="hd-ad-row"
        aria-label={spoken}
        aria-expanded={selected}
        onClick={onPick}
      >
        <span className="name">
          <b className="hd-mono">{c.campaign}</b>
          <small>
            {sources}
            <span className="is-narrow">
              {' · '}
              {c.spendCents === null ? 'sem gasto' : brl(c.spendCents)}
            </span>
          </small>
        </span>
        <span className="hd-mono is-wide">
          {c.spendCents === null ? (
            <span className="none">sem gasto</span>
          ) : (
            brl(c.spendCents)
          )}
        </span>
        <span className="hd-mono is-wide">
          {c.clicks === null ? '–' : int(c.clicks)}
        </span>
        <span className="hd-mono" data-label="cadastros">
          {int(c.signups)}
        </span>
        <span className="hd-mono" data-label="por cadastro">
          {money(perSignup)}
        </span>
        <span className="hd-mono" data-label="bares no ar">
          {int(c.barsLive)}
        </span>
        <span className="hd-mono is-wide">{money(perBar)}</span>
      </button>
    </li>
  )
}

function CampaignDetail({
  campaign: c,
  onNumbers
}: {
  campaign: Campaign
  onNumbers: () => void
}) {
  const steps = [
    { key: 'signups', label: 'Cadastros', n: c.signups },
    { key: 'verified', label: 'Confirmaram o e-mail', n: c.verified },
    { key: 'onboarded', label: 'Fizeram o onboarding', n: c.onboarded },
    { key: 'live', label: 'Bares no ar', n: c.barsLive }
  ]
  const top = Math.max(1, c.signups)
  const people = `${int(c.pubs)} ${c.pubs === 1 ? 'conta de bar' : 'contas de bar'} e ${int(c.fans)} de torcedor.`
  const clicks = c.clicks
    ? ` ${int(c.clicks)} cliques: ${pct(c.signups, c.clicks)} viraram cadastro.`
    : ''

  return (
    <section className="hd-ad-detail" aria-labelledby="ad-detail-h">
      <div className="hd-ad-funnel">
        <div className="hd-ad-detail-hd">
          <h2 id="ad-detail-h" className="hd-mono">
            {c.campaign}
          </h2>
          {c.first ? (
            <span>
              desde {formatDate(c.first).slice(0, 5)} · último cadastro{' '}
              {when(c.last)}
            </span>
          ) : null}
        </div>
        <p className="hd-small" style={{ margin: 0, lineHeight: 1.55 }}>
          {people}
          {clicks} A porcentagem é de um passo para o seguinte.
        </p>
        <ol className="hd-funil">
          {steps.map((s, i) => (
            <li key={s.key} data-last={i === steps.length - 1 || undefined}>
              <span>{s.label}</span>
              <span className="track" aria-hidden="true">
                <span style={{ width: `${(s.n / top) * 100}%` }} />
              </span>
              <span className="hd-mono">{int(s.n)}</span>
              <span className="hd-mono pct">
                {i ? roundPct(s.n, steps[i - 1]?.n ?? 0) : ''}
              </span>
            </li>
          ))}
        </ol>
      </div>
      <div className="hd-ad-meta">
        {/* Nasce de novo quando os números salvos mudam (pela janela do
            celular ou por outro admin): o rascunho velho não sobrescreve. */}
        <NumbersForm
          key={`${c.campaign}:${c.numbersUpdatedAt ?? ''}`}
          campaign={c}
        />
      </div>
      <button
        type="button"
        className="hd-btn is-block hd-ad-meta-open"
        onClick={onNumbers}
      >
        Anotar números da Meta
      </button>
    </section>
  )
}

function NumbersForm({
  campaign,
  onDone
}: {
  /** Nulo: campanha nova, com o nome. */
  campaign: Campaign | null
  onDone?: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [spend, setSpend] = useState(
    campaign?.spendCents != null
      ? (campaign.spendCents / 100).toFixed(2).replace('.', ',')
      : ''
  )
  const [impressions, setImpressions] = useState(
    campaign?.impressions != null ? int(campaign.impressions) : ''
  )
  const [clicks, setClicks] = useState(
    campaign?.clicks != null ? int(campaign.clicks) : ''
  )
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
  const titleId = `ad-form-${campaign?.campaign ?? 'nova'}`

  return (
    <form
      method="post"
      className="hd-ad-form"
      aria-labelledby={titleId}
      onSubmit={(event) => {
        event.preventDefault()
        const spendCents = parseReais(spend)
        if (spendCents === null) {
          toast.error('Gasto em reais, como 27,31.')
          return
        }
        const impressionsN = parseCount(impressions)
        const clicksN = parseCount(clicks)
        if (impressionsN === null || clicksN === null) {
          toast.error('Impressões e cliques em número inteiro, como 38.200.')
          return
        }
        save.mutate(
          {
            campaign: campaign?.campaign ?? name.trim().toLowerCase(),
            spendCents,
            impressions: impressionsN,
            clicks: clicksN
          },
          { onSuccess: onDone }
        )
      }}
    >
      <div>
        <h2 id={titleId} className="hd-ad-dialog-title">
          {campaign ? 'Números da Meta' : 'Nova campanha'}
        </h2>
        <p className="hd-small" style={{ margin: '4px 0 0' }}>
          {campaign?.numbersUpdatedAt
            ? `Copiados do Gerenciador de Anúncios. Última anotação: ${when(campaign.numbersUpdatedAt)}.`
            : 'Copie do Gerenciador de Anúncios. O total da campanha, não do dia.'}
        </p>
      </div>
      {campaign ? null : (
        <label className="hd-label">
          Campanha, o utm_campaign do link
          <input
            className="hd-input hd-mono"
            disabled={save.isPending}
            required
            autoComplete="off"
            pattern="[a-z0-9._\(\)\-]+"
            placeholder="bar-dono-sp-dez"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      )}
      <div className="hd-ad-fields">
        <label className="hd-label">
          Gasto
          <input
            className="hd-input hd-mono"
            disabled={save.isPending}
            inputMode="decimal"
            required
            placeholder="0,00"
            value={spend}
            onChange={(event) => setSpend(event.target.value)}
          />
        </label>
        <label className="hd-label">
          Impressões
          <input
            className="hd-input hd-mono"
            disabled={save.isPending}
            inputMode="numeric"
            required
            value={impressions}
            onChange={(event) => setImpressions(event.target.value)}
          />
        </label>
        <label className="hd-label">
          Cliques
          <input
            className="hd-input hd-mono"
            disabled={save.isPending}
            inputMode="numeric"
            required
            value={clicks}
            onChange={(event) => setClicks(event.target.value)}
          />
        </label>
      </div>
      <div className="hd-ad-form-foot">
        <span className="hd-small">Fica no Grimório com o seu nome.</span>
        <button
          type="submit"
          className="hd-btn hd-btn-ink"
          disabled={save.isPending}
        >
          {save.isPending ? 'Salvando…' : 'Salvar números'}
        </button>
      </div>
    </form>
  )
}

/** Folha no celular, janela no centro no desktop. Esc e o fundo fecham. */
function Dialog({
  label,
  onClose,
  children
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o clique é no fundo, fora da folha; pelo teclado, o Esc do <dialog> fecha.
    <dialog
      ref={ref}
      aria-label={label}
      className="hd-more hd-ad-dialog"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}
