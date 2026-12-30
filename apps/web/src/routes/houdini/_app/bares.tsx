import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { paysWith } from '@findsports_oficial/auth/stripe-plan'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import {
  SearchDriftAlert,
  useEnterOwner
} from '@/components/houdini/bar-tricks'
import { downloadCsv, toCsv } from '@/components/houdini/csv'
import { formatDate, when } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import type { HoudiniEnv } from '@/functions/houdini-gate'
import { holdOnServer } from '@/lib/houdini-loader'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

type Status = 'all' | 'live' | 'trial' | 'paying' | 'off'

export const Route = createFileRoute('/houdini/_app/bares')({
  head: () => ({ meta: [{ title: 'Bares · Houdini' }] }),
  // `?bar=<id>` vem do ⌘K e da Revisão: abre com a busca no id e a ficha
  // aberta ao lado. Outro resultado, com a página aberta, remonta.
  validateSearch: (search: Record<string, unknown>): { bar?: string } =>
    typeof search.bar === 'string' ? { bar: search.bar } : {},
  remountDeps: ({ search }) => search.bar,
  // A lista inteira, sem busca: o caso de entrar pelo trilho.
  loader: ({ context }) =>
    holdOnServer(
      context.queryClient.prefetchQuery({
        ...context.trpc.adminBars.list.queryOptions({
          search: undefined,
          status: 'all',
          page: 1
        }),
        staleTime: 30_000
      })
    ),
  component: BaresPage
})

type List = inferRouterOutputs<AppRouter>['adminBars']['list']
type Bar = List['bars'][number]
type Ficha = inferRouterOutputs<AppRouter>['adminBars']['ficha']

const FILTERS: ReadonlyArray<{ id: Status; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'live', label: 'No ar' },
  { id: 'trial', label: 'Em teste' },
  { id: 'paying', label: 'Pagando' },
  { id: 'off', label: 'Fora do ar' }
]

const num = new Intl.NumberFormat('pt-BR')
const DAY = 86_400_000

type Sub = {
  plan: keyof typeof PLAN_NAMES | null
  status: string | null
  currentPeriodEnd: Date | string | null
  provider: string | null
  pixAfterTrialAt: Date | string | null
} | null

/** Dias inteiros até o fim do teste; negativo quando já passou. */
function daysLeft(end: Date | string | null, now = Date.now()) {
  if (!end) return null
  const ms = new Date(end).getTime() - now
  // Vencido conta antes do arredondamento: há 12 h daria ceil(-0,5) = -0,
  // que leria como "acaba hoje".
  if (ms <= 0) return Math.min(-1, Math.floor(ms / DAY))
  return Math.ceil(ms / DAY)
}

/** O plano na linha: o nome e "teste" apagado quando é o teste. */
function planCell(bar: { currentPlan: Bar['currentPlan']; subscription: Sub }) {
  const trial = bar.subscription?.status === 'trialing'
  const plan = bar.currentPlan ?? (trial ? null : bar.subscription?.plan)
  return { name: plan ? PLAN_NAMES[plan] : 'Sem plano', trial: trial && !!plan }
}

/**
 * A situação numa palavra: fora do ar, quanto falta do teste, como paga.
 * `tone` acende o que pede você (teste acabando) e o que falhou.
 */
function situation(bar: {
  isActive: boolean
  subscription: Sub
  billingInterval: 'month' | 'year'
}): { text: string; tone?: 'act' | 'bad' } {
  const sub = bar.subscription
  if (!bar.isActive) return { text: 'fora do ar' }
  if (!sub) return { text: 'sem plano' }
  const year = bar.billingInterval === 'year' ? ' anual' : ''
  if (sub.status === 'trialing') {
    const left = daysLeft(sub.currentPeriodEnd)
    if (left === null || left < 0) return { text: 'teste acabou', tone: 'bad' }
    if (left === 0) return { text: 'acaba hoje', tone: 'act' }
    if (left === 1) return { text: 'acaba amanhã', tone: 'act' }
    return { text: `${left} dias`, tone: left <= 3 ? 'act' : undefined }
  }
  if (sub.status === 'past_due') return { text: 'atrasado', tone: 'bad' }
  if (sub.status === 'active') {
    return { text: `${paysWith(sub.provider)}${year}` }
  }
  return { text: 'sem plano' }
}

/**
 * Bares (redesign calmo): a lista e a ficha lado a lado. Abrir não troca de
 * página, ↑↓ anda na lista e ↵ abre a ficha inteira. No celular, a ficha
 * abre em tela cheia.
 */
function BaresPage() {
  const trpc = useTRPC()
  const navigate = useNavigate()
  const { env } = Route.useRouteContext()
  const { bar: fromPalette } = Route.useSearch()
  const [search, setSearch] = useState(fromPalette ?? '')
  const [status, setStatus] = useState<Status>('all')
  const [page, setPage] = useState(1)
  const [pickedId, setPickedId] = useState<string | null>(fromPalette ?? null)
  // Link com `?bar=` (⌘K, Revisão) já abre a ficha, também no celular.
  const [open, setOpen] = useState(Boolean(fromPalette))

  const query = useQuery({
    ...trpc.adminBars.list.queryOptions({
      search: search.trim() || undefined,
      status,
      page
    }),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const bars = query.data?.bars ?? []
  const counts = query.data?.counts
  const index = Math.max(
    0,
    bars.findIndex((b) => b.id === pickedId)
  )
  const picked = bars[index] ?? null
  const lastPage = Math.max(
    1,
    Math.ceil((query.data?.matched ?? 0) / (query.data?.pageSize ?? 1))
  )
  // A página esvaziou (o último bar dela saiu do filtro): volta à última.
  const settled = query.data && !query.isPlaceholderData
  useEffect(() => {
    if (settled && page > lastPage) setPage(lastPage)
  }, [settled, page, lastPage])

  // ↑↓ anda, ↵ abre a ficha inteira, esc fecha a ficha do celular.
  const keys = useRef({ bars, index, picked, open })
  keys.current = { bars, index, picked, open }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const k = keys.current
      if (event.key === 'Escape' && k.open) {
        setOpen(false)
        return
      }
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (['TEXTAREA', 'SELECT'].includes(target.tagName) ||
          (target.tagName === 'INPUT' && event.key === 'Enter'))
      )
        return
      if (document.querySelector('dialog[open]')) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const next = k.bars[k.index + (event.key === 'ArrowDown' ? 1 : -1)]?.id
        if (next) {
          event.preventDefault()
          setPickedId(next)
        }
      } else if (
        event.key === 'Enter' &&
        k.picked &&
        !(
          target instanceof HTMLButtonElement ||
          target instanceof HTMLAnchorElement
        )
      ) {
        event.preventDefault()
        void navigate({
          to: '/houdini/bares/$barId',
          params: { barId: k.picked.id }
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  return (
    <div className="hd-bares">
      <div className="hd-page">
        <PageHead
          title="Bares"
          titleId="bares-h"
          actions={<ExportContacts />}
        />

        <div className="hd-bares-filters">
          <label className="hd-search hd-bares-search">
            <Icon name="search" size={16} />
            <span className="hd-sr">Buscar bar</span>
            <input
              type="search"
              className="hd-input"
              placeholder="Filtrar por nome ou bairro"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPage(1)
              }}
            />
          </label>
          <div className="hd-chips" role="toolbar" aria-label="Situação">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={status === f.id}
                onClick={() => {
                  setStatus(f.id)
                  setPage(1)
                }}
              >
                {f.label}
                {counts ? (
                  <span className="n">{num.format(counts[f.id])}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        <section aria-labelledby="bares-h">
          {query.isError ? (
            <div className="hd-card" role="alert">
              <p className="hd-small" style={{ margin: 0 }}>
                {getUserFacingMessage(
                  query.error,
                  'Não foi possível carregar os bares.'
                )}
              </p>
              <div>
                <button
                  type="button"
                  className="hd-btn is-sm"
                  onClick={() => void query.refetch()}
                >
                  Tentar de novo
                </button>
              </div>
            </div>
          ) : (
            <div className="hd-bares-list" aria-busy={query.isFetching}>
              <div className="hd-bares-row is-head" aria-hidden="true">
                <span>Bar</span>
                <span>Plano</span>
                <span>Jogos 30d</span>
                <span>Situação</span>
              </div>
              {query.isPending ? (
                [0, 1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="hd-bares-row is-ghost"
                    aria-hidden="true"
                  >
                    <span
                      className="hd-skeleton"
                      style={{ height: 14, width: '70%' }}
                    />
                    <span
                      className="hd-skeleton"
                      style={{ height: 12, width: '40%' }}
                    />
                    <span
                      className="hd-skeleton"
                      style={{ height: 12, width: 24 }}
                    />
                    <span
                      className="hd-skeleton"
                      style={{ height: 12, width: '50%' }}
                    />
                  </div>
                ))
              ) : bars.length === 0 ? (
                <p className="hd-empty" style={{ margin: 12 }}>
                  Nenhum bar encontrado.
                </p>
              ) : (
                <ul aria-label="Bares">
                  {bars.map((bar) => {
                    const plan = planCell(bar)
                    const sit = situation(bar)
                    return (
                      <li key={bar.id}>
                        <button
                          type="button"
                          className="hd-bares-row"
                          aria-current={
                            bar.id === picked?.id ? 'true' : undefined
                          }
                          onClick={() => {
                            setPickedId(bar.id)
                            setOpen(true)
                          }}
                        >
                          <span className="hd-bares-name">
                            <b>{bar.name}</b>
                            <span> · {bar.neighborhood}</span>
                          </span>
                          <span className="hd-bares-plan">
                            {plan.name}
                            {plan.trial ? <span> teste</span> : null}
                          </span>
                          <span className="hd-bares-games">
                            {bar.games30d}
                            <span className="hd-sr"> jogos em 30 dias</span>
                          </span>
                          <span className="hd-bares-sit" data-tone={sit.tone}>
                            {sit.text}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
          {lastPage > 1 || page > 1 ? (
            <div className="hd-bares-pages">
              <button
                type="button"
                className="hd-btn is-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Anterior
              </button>
              <span className="hd-mono hd-small">
                {page} / {lastPage}
              </span>
              <button
                type="button"
                className="hd-btn is-sm"
                disabled={page >= lastPage}
                onClick={() => setPage((p) => p + 1)}
              >
                Próxima
              </button>
            </div>
          ) : null}
          <p className="hd-bares-keys">
            ↑↓ para andar, ↵ para abrir a ficha inteira
          </p>
        </section>
      </div>

      <aside
        className="hd-bares-ficha"
        aria-label="Bar escolhido"
        data-open={open || undefined}
      >
        <div className="hd-rv-mtop">
          <button
            type="button"
            className="hd-back"
            onClick={() => setOpen(false)}
          >
            <Icon name="prev" size={18} />
            Bares
          </button>
          {picked ? (
            <Link
              to="/houdini/bares/$barId"
              params={{ barId: picked.id }}
              className="hd-bares-more"
              aria-label="Abrir a ficha inteira"
            >
              <Icon name="more" size={22} strokeWidth={2.6} />
            </Link>
          ) : null}
        </div>
        {picked ? (
          <SideFicha key={picked.id} bar={picked} env={env} />
        ) : query.isPending ? (
          <div className="hd-skeleton" style={{ height: 320 }} />
        ) : (
          <p className="hd-small">Escolha um bar na lista.</p>
        )}
      </aside>
    </div>
  )
}

/** Planilha com o contato de todos os bares; o download vai ao Grimório. */
function ExportContacts() {
  const trpc = useTRPC()
  const exportContacts = useMutation(
    trpc.adminBars.exportContacts.mutationOptions({
      onSuccess: (rows) => {
        const csv = toCsv([
          [
            'Bar',
            'Razão social',
            'CNPJ',
            'E-mail',
            'E-mail da nota',
            'Contato',
            'Telefone',
            'WhatsApp',
            'Cidade',
            'UF',
            'No ar',
            'Plano',
            'Cadastro'
          ],
          ...rows.map((row) => [
            row.name,
            row.legalName,
            row.cnpj,
            row.email,
            row.invoiceEmail,
            row.contactName,
            row.phone,
            row.phone ? (row.phoneAcceptsWhatsapp ? 'sim' : 'não') : '',
            row.city,
            row.uf,
            row.isActive ? 'sim' : 'não',
            PLAN_NAMES[row.plan],
            formatDate(row.createdAt)
          ])
        ])
        downloadCsv(`bares-onside-${brasiliaDay(new Date())}.csv`, csv)
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível gerar a planilha.')
        )
    })
  )
  return (
    <button
      type="button"
      className="hd-btn"
      disabled={exportContacts.isPending}
      onClick={() => exportContacts.mutate()}
    >
      {exportContacts.isPending ? 'Gerando…' : 'Baixar planilha'}
    </button>
  )
}

/** "anúncio copa-set", "instagram", "direto". */
function originLabel(origin: Ficha['origin']) {
  if (!origin?.source) return 'direto, sem etiqueta'
  return origin.campaign ? `${origin.source} ${origin.campaign}` : origin.source
}

/** A ficha ao lado: o que decide a conversa com o dono, sem trocar de página. */
function SideFicha({ bar, env }: { bar: Bar; env: HoudiniEnv }) {
  const trpc = useTRPC()
  const ficha = useQuery({
    ...trpc.adminBars.ficha.queryOptions({ barId: bar.id }),
    staleTime: 30_000,
    meta: { errorToast: false }
  })
  const { entering, enter } = useEnterOwner(bar)
  const plan = planCell(bar)
  const f = ficha.data
  const sub = bar.subscription
  const left =
    sub?.status === 'trialing' && !sub.externalSubscriptionId
      ? daysLeft(sub.currentPeriodEnd)
      : null
  // Teste acabando sem forma de pagamento: vai cair.
  const noPayment =
    left !== null && left >= 0 && left <= 7 && !sub?.pixAfterTrialAt
  const endsIn = left === 0 ? 'hoje' : left === 1 ? 'amanhã' : `em ${left} dias`

  return (
    <div className="hd-bares-side">
      <div className="hd-bares-side-top">
        <span className="hd-bares-status" data-live={bar.isActive || undefined}>
          {bar.isActive ? 'No ar' : 'Fora do ar'} · {plan.name}
          {plan.trial ? ' em teste' : ''}
        </span>
        <Link
          to="/houdini/bares/$barId"
          params={{ barId: bar.id }}
          className="hd-link-quiet"
        >
          Abrir ficha
        </Link>
      </div>
      <div>
        <h2 className="hd-bares-title">{bar.name}</h2>
        <p className="hd-small" style={{ margin: 0 }}>
          {f ? `${f.address} · ${f.neighborhood}, ${f.city}` : bar.neighborhood}
        </p>
      </div>

      {ficha.isError ? (
        <div className="hd-card" role="alert" style={{ padding: 14 }}>
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(ficha.error, 'Não foi possível ler a ficha.')}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void ficha.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : (
        <dl className="hd-bares-stats">
          <div>
            <dt>jogos em 30 dias</dt>
            <dd>{num.format(bar.games30d)}</dd>
          </div>
          <div>
            <dt>presenças em 30 dias</dt>
            <dd>{f ? num.format(f.reservations30d.n) : <Ghost />}</dd>
          </div>
          <div>
            <dt>voltariam</dt>
            <dd>
              {f ? (
                f.ratingCount ? (
                  `${Math.round((f.ratingPositive / f.ratingCount) * 100)}%`
                ) : (
                  '—'
                )
              ) : (
                <Ghost />
              )}
            </dd>
          </div>
        </dl>
      )}

      {noPayment ? (
        <p className="hd-rv-note">
          O teste acaba {endsIn} e não há cartão nem Pix agendado.
        </p>
      ) : null}
      <SearchDriftAlert bar={bar} />

      <div className="hd-bares-actions">
        <button
          type="button"
          className="hd-btn hd-btn-primary"
          disabled={entering}
          onClick={enter}
        >
          {entering ? 'Entrando…' : 'Entrar na pele'}
        </button>
        {bar.stripeUrl ? (
          <a
            className="hd-btn"
            href={bar.stripeUrl}
            target="_blank"
            rel="noreferrer"
          >
            Stripe
          </a>
        ) : null}
        <OnAirButton bar={bar} env={env} />
      </div>

      <dl className="hd-rv-dl hd-bares-dl">
        <div>
          <dt>Dono</dt>
          <dd>{bar.ownerName}</dd>
        </div>
        <div>
          <dt>Cadastro</dt>
          <dd className="hd-mono">{formatDate(bar.createdAt)}</dd>
        </div>
        <div>
          <dt>Origem</dt>
          <dd>{f ? originLabel(f.origin) : <Ghost />}</dd>
        </div>
        <div>
          <dt>Último jogo</dt>
          <dd>
            {f ? (
              f.lastGame ? (
                `${f.lastGame.title}, ${when(f.lastGame.startsAt)}`
              ) : (
                'nenhum ainda'
              )
            ) : (
              <Ghost />
            )}
          </dd>
        </div>
        <div>
          <dt>Grimório</dt>
          <dd>
            {f ? (
              <Link
                to="/houdini/bares/$barId"
                params={{ barId: bar.id }}
                className="hd-link-quiet hd-bares-grim"
              >
                {f.grimorio.length >= 50
                  ? '50+ registros'
                  : f.grimorio.length === 1
                    ? '1 registro'
                    : `${f.grimorio.length} registros`}
              </Link>
            ) : (
              <Ghost />
            )}
          </dd>
        </div>
      </dl>
    </div>
  )
}

function Ghost() {
  return (
    <span
      className="hd-skeleton"
      style={{ display: 'inline-block', height: 12, width: 64 }}
    />
  )
}

/** Tirar do ar pede confirmação, com o que muda escrito; religar é direto. */
function OnAirButton({ bar, env }: { bar: Bar; env: HoudiniEnv }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const setActive = useMutation(
    trpc.adminBars.setActive.mutationOptions({
      onSuccess: async (result) => {
        dialog.current?.close()
        toast.success(
          result.isActive
            ? `${bar.name} voltou ao ar.`
            : `${bar.name} saiu do ar.`
        )
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: trpc.adminBars.pathKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.grimorio.pathKey() })
        ])
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível mudar o bar.')
        )
    })
  )
  if (!bar.isActive) {
    return (
      <button
        type="button"
        className="hd-btn"
        disabled={setActive.isPending}
        onClick={() => setActive.mutate({ barId: bar.id, active: true })}
      >
        {setActive.isPending ? 'Religando…' : 'Religar'}
      </button>
    )
  }
  return (
    <>
      <button
        type="button"
        className="hd-btn hd-btn-danger"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        Tirar do ar
      </button>
      <dialog
        ref={dialog}
        className="hd-confirm"
        aria-labelledby={`off-${bar.id}`}
      >
        <h2 id={`off-${bar.id}`}>Tirar o {bar.name} do ar?</h2>
        <p>
          Some da busca e da página pública agora. Quem marcou presença continua
          com o código. Fica no Grimório com o seu nome.
        </p>
        <span className="hd-mono hd-small">
          {env === 'produção' ? 'produção · vale de verdade' : env}
        </span>
        <div className="hd-confirm-actions">
          <button
            type="button"
            className="hd-btn"
            onClick={() => dialog.current?.close()}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="hd-btn hd-btn-danger is-solid"
            disabled={setActive.isPending}
            onClick={() => setActive.mutate({ barId: bar.id, active: false })}
          >
            {setActive.isPending ? 'Tirando…' : 'Tirar do ar'}
          </button>
        </div>
      </dialog>
    </>
  )
}
