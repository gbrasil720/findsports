import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type FormEvent, type InputHTMLAttributes, useState } from 'react'
import { toast } from 'sonner'

import { Confirm } from '@/components/houdini/confirm'
import {
  CRM_STATUSES,
  type CrmStatus,
  INTERACTION_LABEL,
  lastTouch,
  STATUS_LABEL,
  STATUS_TONE,
  whatsappUrl
} from '@/components/houdini/crm'
import { downloadCsv, toCsv } from '@/components/houdini/csv'
import { formatDate, when } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { ImportLeads } from '@/components/houdini/import-leads'
import { PageHead } from '@/components/houdini/shell'
import { holdOnServer } from '@/lib/houdini-loader'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

type Sort = 'lastInteraction' | 'contact' | 'company' | 'status'
type Lead = inferRouterOutputs<AppRouter>['houdiniCrm']['get']

const SORTS: ReadonlyArray<{ id: Sort; label: string; dir: 'asc' | 'desc' }> = [
  { id: 'lastInteraction', label: 'Última interação', dir: 'desc' },
  { id: 'contact', label: 'Contato', dir: 'asc' },
  { id: 'company', label: 'Empresa', dir: 'asc' },
  { id: 'status', label: 'Etapa', dir: 'asc' }
]

const num = new Intl.NumberFormat('pt-BR')

function listInput(status: CrmStatus | 'all', q: string, sort: Sort) {
  return {
    status: status === 'all' ? undefined : status,
    q: q.trim() || undefined,
    sort,
    dir: SORTS.find((s) => s.id === sort)?.dir ?? 'desc',
    limit: 2000
  }
}

export const Route = createFileRoute('/houdini/_app/clientes')({
  head: () => ({ meta: [{ title: 'Clientes · Houdini' }] }),
  // `?lead=<id>` abre com a ficha daquele cliente ao lado.
  validateSearch: (search: Record<string, unknown>): { lead?: string } =>
    typeof search.lead === 'string' ? { lead: search.lead } : {},
  remountDeps: ({ search }) => search.lead,
  loader: ({ context }) =>
    holdOnServer(
      context.queryClient.prefetchQuery({
        ...context.trpc.houdiniCrm.list.queryOptions(
          listInput('all', '', 'lastInteraction')
        ),
        staleTime: 30_000
      })
    ),
  component: ClientesPage
})

const SOURCE_LABEL = {
  manual: 'cadastro à mão',
  import: 'planilha',
  accorise: 'Accorise'
} as const

/** A situação da assinatura do bar ligado, numa palavra. */
const SUB_LABEL: Record<string, string> = {
  active: 'pagando',
  trialing: 'em teste',
  past_due: 'atrasado',
  cancelled: 'cancelado',
  inactive: 'parado'
}

function useInvalidateCrm() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: trpc.houdiniCrm.pathKey() }),
      queryClient.invalidateQueries({ queryKey: trpc.grimorio.pathKey() })
    ])
}

/**
 * Clientes do Comercial (`docs/houdini-comercial.md`): a lista e a ficha lado
 * a lado, como em Bares. No celular, a ficha abre em tela cheia.
 */
function ClientesPage() {
  const trpc = useTRPC()
  const { lead: fromLink } = Route.useSearch()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<CrmStatus | 'all'>('all')
  const [sort, setSort] = useState<Sort>('lastInteraction')
  const [pickedId, setPickedId] = useState<string | null>(fromLink ?? null)
  const [creating, setCreating] = useState(false)
  const [open, setOpen] = useState(Boolean(fromLink))

  const query = useQuery({
    ...trpc.houdiniCrm.list.queryOptions(listInput(status, search, sort)),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const leads = query.data?.leads ?? []
  const counts = query.data?.counts
  const shownId = pickedId ?? leads[0]?.id ?? null
  const empty = counts?.all === 0 && !search.trim()

  function startCreate() {
    setCreating(true)
    setOpen(true)
  }

  function exportList() {
    const csv = toCsv([
      [
        'Contato',
        'Empresa',
        'E-mail',
        'Telefone',
        'Etapa',
        'Bairro',
        'Cidade',
        'Última interação',
        'Cadastro'
      ],
      ...leads.map((lead) => [
        lead.contactName,
        lead.companyName,
        lead.email,
        lead.phone,
        STATUS_LABEL[lead.status],
        lead.neighborhood,
        lead.city,
        lead.lastInteractionAt ? formatDate(lead.lastInteractionAt) : '',
        formatDate(lead.createdAt)
      ])
    ])
    downloadCsv(`clientes-onside-${brasiliaDay(new Date())}.csv`, csv)
  }

  return (
    <div className="hd-bares">
      <div className="hd-page">
        <PageHead
          title="Clientes"
          titleId="clientes-h"
          summary={
            query.data
              ? `${num.format(query.data.total)} ${query.data.total === 1 ? 'cliente' : 'clientes'}`
              : undefined
          }
          actions={
            <>
              <button
                type="button"
                className="hd-btn"
                disabled={!leads.length}
                onClick={exportList}
              >
                Baixar planilha
              </button>
              <ImportLeads />
              <button
                type="button"
                className="hd-btn hd-btn-primary"
                onClick={startCreate}
              >
                Novo cliente
              </button>
            </>
          }
        />

        <div className="hd-bares-filters">
          <label className="hd-search hd-bares-search hd-cli-search">
            <Icon name="search" size={16} />
            <span className="hd-sr">Buscar cliente</span>
            <input
              type="search"
              className="hd-input"
              placeholder="Empresa, contato ou telefone"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label className="hd-cli-sort">
            <span className="hd-sr">Ordenar por</span>
            <select
              className="hd-input hd-select"
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
            >
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <div className="hd-chips" role="toolbar" aria-label="Etapa">
            {(['all', ...CRM_STATUSES] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
              >
                {s === 'all' ? 'Todos' : STATUS_LABEL[s]}
                {counts ? (
                  <span className="n">{num.format(counts[s])}</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>

        <section aria-labelledby="clientes-h">
          {query.isError ? (
            <div className="hd-card" role="alert">
              <p className="hd-small" style={{ margin: 0 }}>
                {getUserFacingMessage(
                  query.error,
                  'Não foi possível carregar os clientes.'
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
          ) : empty ? (
            <div className="hd-empty hd-cli-empty">
              <p>Nenhum cliente ainda.</p>
              <div className="hd-cli-empty-actions">
                <button
                  type="button"
                  className="hd-btn hd-btn-primary"
                  onClick={startCreate}
                >
                  Novo cliente
                </button>
                <ImportLeads />
              </div>
            </div>
          ) : (
            <div className="hd-bares-list" aria-busy={query.isFetching}>
              <div className="hd-bares-row hd-cli-row is-head" aria-hidden>
                <span>Contato</span>
                <span>Empresa</span>
                <span className="hd-cli-email">E-mail</span>
                <span>Etapa</span>
                <span>Última interação</span>
              </div>
              {query.isPending ? (
                [0, 1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="hd-bares-row hd-cli-row is-ghost"
                    aria-hidden="true"
                  >
                    <span
                      className="hd-skeleton"
                      style={{ height: 14, width: '70%' }}
                    />
                    <span
                      className="hd-skeleton"
                      style={{ height: 12, width: '60%' }}
                    />
                    <span
                      className="hd-skeleton hd-cli-email"
                      style={{ height: 12, width: '80%' }}
                    />
                    <span
                      className="hd-skeleton"
                      style={{ height: 12, width: 64 }}
                    />
                    <span
                      className="hd-skeleton"
                      style={{ height: 12, width: 56 }}
                    />
                  </div>
                ))
              ) : leads.length === 0 ? (
                <p className="hd-empty" style={{ margin: 12 }}>
                  Nenhum cliente encontrado.
                </p>
              ) : (
                <ul aria-label="Clientes">
                  {leads.map((lead) => (
                    <li key={lead.id}>
                      <button
                        type="button"
                        className="hd-bares-row hd-cli-row"
                        aria-current={
                          !creating && lead.id === shownId ? 'true' : undefined
                        }
                        onClick={() => {
                          setPickedId(lead.id)
                          setCreating(false)
                          setOpen(true)
                        }}
                      >
                        <span
                          className="hd-bares-name hd-cli-contact"
                          data-polish-inteiro
                        >
                          {/* Sem contato, a empresa vem no lugar dele. */}
                          <b>{lead.contactName ?? lead.companyName}</b>
                        </span>
                        <span className="hd-cli-company" data-polish-inteiro>
                          {lead.contactName ? lead.companyName : 'Sem contato'}
                        </span>
                        <span className="hd-cli-email">{lead.email ?? ''}</span>
                        <span className="hd-cli-stage">
                          <StatusPill status={lead.status} />
                        </span>
                        <span className="hd-cli-last">
                          {lastTouch(lead.lastInteractionAt)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      <aside
        className="hd-bares-ficha"
        aria-label="Cliente escolhido"
        data-open={open || undefined}
      >
        <div className="hd-rv-mtop">
          <button
            type="button"
            className="hd-back"
            onClick={() => {
              setOpen(false)
              setCreating(false)
            }}
          >
            <Icon name="prev" size={18} />
            Clientes
          </button>
        </div>
        {creating ? (
          <div className="hd-bares-side">
            <h2 className="hd-bares-title">Novo cliente</h2>
            <LeadForm
              onCancel={() => {
                setCreating(false)
                setOpen(false)
              }}
              onSaved={(id) => {
                setCreating(false)
                setPickedId(id)
              }}
            />
          </div>
        ) : shownId ? (
          <SideLead
            key={shownId}
            id={shownId}
            onDeleted={() => {
              setPickedId(null)
              setOpen(false)
            }}
          />
        ) : query.isPending ? (
          <div className="hd-skeleton" style={{ height: 320 }} />
        ) : (
          <p className="hd-small">Escolha um cliente na lista.</p>
        )}
      </aside>
    </div>
  )
}

function StatusPill({ status }: { status: CrmStatus }) {
  return (
    <span className="hd-pill" data-tone={STATUS_TONE[status]}>
      {STATUS_LABEL[status]}
    </span>
  )
}

/** Criar e editar: os mesmos campos; vazio grava sem valor. */
function LeadForm({
  lead,
  onSaved,
  onCancel
}: {
  lead?: Lead
  onSaved: (id: string) => void
  onCancel: () => void
}) {
  const trpc = useTRPC()
  const invalidate = useInvalidateCrm()
  const onError = (error: unknown) =>
    toast.error(getUserFacingMessage(error, 'Não foi possível salvar.'))
  const create = useMutation(
    trpc.houdiniCrm.create.mutationOptions({
      onSuccess: async ({ id }) => {
        toast.success('Cliente cadastrado.')
        await invalidate()
        onSaved(id)
      },
      onError
    })
  )
  const update = useMutation(
    trpc.houdiniCrm.update.mutationOptions({
      onSuccess: async ({ id }) => {
        await invalidate()
        onSaved(id)
      },
      onError
    })
  )
  const busy = create.isPending || update.isPending

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const text = (name: string) => String(data.get(name) ?? '')
    const fields = {
      companyName: text('companyName'),
      contactName: text('contactName'),
      role: text('role'),
      email: text('email'),
      phone: text('phone'),
      neighborhood: text('neighborhood'),
      city: text('city'),
      notes: text('notes'),
      status: text('status') as CrmStatus
    }
    if (lead) update.mutate({ id: lead.id, ...fields })
    else create.mutate(fields)
  }

  const field = (
    name: keyof Lead & string,
    label: string,
    props: InputHTMLAttributes<HTMLInputElement> = {}
  ) => (
    <label className="hd-label">
      {label}
      <input
        name={name}
        className="hd-input"
        defaultValue={(lead?.[name] as string | null) ?? ''}
        autoComplete="off"
        {...props}
      />
    </label>
  )

  return (
    <form method="post" className="hd-cli-form" onSubmit={submit}>
      {field('companyName', 'Empresa', { required: true, maxLength: 200 })}
      {field('contactName', 'Contato (opcional)', { maxLength: 200 })}
      {field('role', 'Cargo', { maxLength: 120 })}
      {field('email', 'E-mail', {
        type: 'email',
        inputMode: 'email',
        autoCapitalize: 'none',
        maxLength: 254
      })}
      {field('phone', 'Telefone', {
        type: 'tel',
        inputMode: 'tel',
        maxLength: 40
      })}
      <div className="hd-cli-pair">
        {field('neighborhood', 'Bairro', { maxLength: 120 })}
        {field('city', 'Cidade', { maxLength: 120 })}
      </div>
      <label className="hd-label">
        Etapa
        <select
          name="status"
          className="hd-input hd-select"
          defaultValue={lead?.status ?? 'lead'}
        >
          {CRM_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <label className="hd-label">
        Observações
        <textarea
          name="notes"
          className="hd-input hd-textarea"
          defaultValue={lead?.notes ?? ''}
          maxLength={5000}
        />
      </label>
      <div className="hd-bares-actions">
        <button type="submit" className="hd-btn hd-btn-primary" disabled={busy}>
          {busy ? 'Salvando…' : lead ? 'Salvar' : 'Cadastrar'}
        </button>
        <button type="button" className="hd-btn" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  )
}

/** A ficha ao lado: dados, ações rápidas, bar ligado e linha do tempo. */
function SideLead({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const trpc = useTRPC()
  const invalidate = useInvalidateCrm()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const query = useQuery({
    ...trpc.houdiniCrm.get.queryOptions({ id }),
    staleTime: 30_000,
    meta: { errorToast: false }
  })
  const update = useMutation(
    trpc.houdiniCrm.update.mutationOptions({
      onSuccess: () => invalidate(),
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível mudar a etapa.')
        )
    })
  )
  const remove = useMutation(
    trpc.houdiniCrm.delete.mutationOptions({
      onSuccess: async () => {
        toast.success('Cliente apagado.')
        await invalidate()
        onDeleted()
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não foi possível apagar.'))
    })
  )

  if (query.isError) {
    return (
      <div className="hd-card" role="alert" style={{ padding: 14 }}>
        <p className="hd-small" style={{ margin: 0 }}>
          {getUserFacingMessage(query.error, 'Não foi possível ler a ficha.')}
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
    )
  }
  const lead = query.data
  if (!lead) return <div className="hd-skeleton" style={{ height: 320 }} />

  if (editing) {
    return (
      <div className="hd-bares-side">
        <h2 className="hd-bares-title">Editar cliente</h2>
        <LeadForm
          lead={lead}
          onSaved={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      </div>
    )
  }

  const whatsapp = whatsappUrl(lead.phone)
  return (
    <div className="hd-bares-side">
      <div className="hd-bares-side-top">
        <label className="hd-cli-stage-pick">
          <span className="hd-sr">Etapa</span>
          <select
            className="hd-input hd-select"
            value={lead.status}
            disabled={update.isPending}
            onChange={(event) =>
              update.mutate({
                id: lead.id,
                status: event.target.value as CrmStatus
              })
            }
          >
            {CRM_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="hd-link-quiet hd-cli-edit"
          onClick={() => setEditing(true)}
        >
          Editar
        </button>
      </div>
      <div>
        <h2 className="hd-bares-title">{lead.companyName}</h2>
        <p className="hd-small" style={{ margin: 0 }}>
          {lead.contactName ?? 'Sem contato'}
          {lead.role ? ` · ${lead.role}` : ''}
        </p>
      </div>

      {lead.phone || lead.email ? (
        <div className="hd-bares-actions">
          {lead.phone ? (
            <a className="hd-btn" href={`tel:${lead.phone}`}>
              Ligar
            </a>
          ) : null}
          {whatsapp ? (
            <a
              className="hd-btn"
              href={whatsapp}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
          ) : null}
          {lead.email ? (
            <a className="hd-btn" href={`mailto:${lead.email}`}>
              E-mail
            </a>
          ) : null}
        </div>
      ) : null}

      <dl className="hd-rv-dl hd-bares-dl">
        <div>
          <dt>Telefone</dt>
          <dd className={lead.phone ? 'hd-mono' : undefined}>
            {lead.phone ?? '—'}
          </dd>
        </div>
        <div>
          <dt>E-mail</dt>
          <dd>{lead.email ?? '—'}</dd>
        </div>
        <div>
          <dt>Onde</dt>
          <dd>
            {[lead.neighborhood, lead.city].filter(Boolean).join(', ') || '—'}
          </dd>
        </div>
        <div>
          <dt>Origem</dt>
          <dd>{SOURCE_LABEL[lead.source]}</dd>
        </div>
        <div>
          <dt>Cadastro</dt>
          <dd>
            <span className="hd-mono">{formatDate(lead.createdAt)}</span>
            {lead.createdByName ? <span> · {lead.createdByName}</span> : null}
          </dd>
        </div>
      </dl>

      {lead.notes ? <p className="hd-cli-notes">{lead.notes}</p> : null}

      <LinkedBar lead={lead} />
      <Timeline leadId={lead.id} />

      {deleting ? (
        <Confirm
          text={`Apagar ${lead.companyName}? A linha do tempo e as tarefas dele somem junto. Fica no Grimório com o seu nome.`}
          confirmLabel="Apagar cliente"
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate({ id: lead.id })}
          onCancel={() => setDeleting(false)}
        />
      ) : (
        <div>
          <button
            type="button"
            className="hd-btn hd-btn-danger is-sm"
            onClick={() => setDeleting(true)}
          >
            Apagar
          </button>
        </div>
      )}
    </div>
  )
}

/** O bar da Onside ligado ao cliente, ou a busca para ligar um. */
function LinkedBar({ lead }: { lead: Lead }) {
  const trpc = useTRPC()
  const invalidate = useInvalidateCrm()
  const [q, setQ] = useState('')
  const onError = (error: unknown) =>
    toast.error(getUserFacingMessage(error, 'Não foi possível mudar o bar.'))
  const link = useMutation(
    trpc.houdiniCrm.linkBar.mutationOptions({
      onSuccess: () => invalidate(),
      onError
    })
  )
  const unlink = useMutation(
    trpc.houdiniCrm.unlinkBar.mutationOptions({
      onSuccess: () => invalidate(),
      onError
    })
  )
  const close = useMutation(
    trpc.houdiniCrm.update.mutationOptions({
      onSuccess: () => invalidate(),
      onError
    })
  )
  const found = useQuery({
    ...trpc.houdiniCrm.searchBars.queryOptions({ q: q.trim() }),
    enabled: q.trim().length >= 2,
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const bar = lead.bar

  return (
    <section className="hd-cli-section" aria-labelledby={`bar-${lead.id}`}>
      <h3 id={`bar-${lead.id}`} className="hd-cli-h">
        Bar da Onside
      </h3>
      {bar ? (
        <>
          <div className="hd-cli-bar">
            <div>
              <Link
                to="/houdini/bares/$barId"
                params={{ barId: bar.id }}
                className="hd-cli-barname"
              >
                {bar.name}
              </Link>
              <p className="hd-small" style={{ margin: 0 }}>
                {bar.plan ? PLAN_NAMES[bar.plan] : 'Sem plano'}
                {' · '}
                {bar.subscriptionStatus
                  ? SUB_LABEL[bar.subscriptionStatus]
                  : 'sem assinatura'}
                {' · '}
                {bar.isActive ? 'no ar' : 'fora do ar'}
              </p>
            </div>
            <button
              type="button"
              className="hd-btn is-sm"
              disabled={unlink.isPending}
              onClick={() => unlink.mutate({ id: lead.id })}
            >
              {unlink.isPending ? 'Desligando…' : 'Desligar'}
            </button>
          </div>
          {bar.subscriptionStatus === 'active' && lead.status !== 'closed' ? (
            <div className="hd-alert">
              <p>O bar já paga a assinatura. Marcar o cliente como fechado?</p>
              <div>
                <button
                  type="button"
                  className="hd-btn hd-btn-primary is-sm"
                  disabled={close.isPending}
                  onClick={() =>
                    close.mutate({ id: lead.id, status: 'closed' })
                  }
                >
                  {close.isPending ? 'Marcando…' : 'Marcar como fechado'}
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <label className="hd-search">
            <Icon name="search" size={16} />
            <span className="hd-sr">Buscar bar para ligar</span>
            <input
              type="search"
              className="hd-input"
              placeholder="Nome do bar"
              autoComplete="off"
              enterKeyHint="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
            />
          </label>
          {q.trim().length >= 2 && found.data ? (
            found.data.length ? (
              <ul className="hd-cli-bars" aria-label="Bares encontrados">
                {found.data.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      disabled={link.isPending}
                      onClick={() => link.mutate({ id: lead.id, barId: b.id })}
                    >
                      <b>{b.name}</b>
                      <span>
                        {b.neighborhood} ·{' '}
                        {b.plan ? PLAN_NAMES[b.plan] : 'Sem plano'}
                        {b.isActive ? '' : ' · fora do ar'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hd-small" style={{ margin: 0 }}>
                Nenhum bar com esse nome.
              </p>
            )
          ) : null}
        </>
      )}
    </section>
  )
}

const KINDS = ['note', 'call', 'email', 'meeting'] as const

/** O que aconteceu com o cliente, do mais novo ao mais antigo. */
function Timeline({ leadId }: { leadId: string }) {
  const trpc = useTRPC()
  const invalidate = useInvalidateCrm()
  const [kind, setKind] = useState<(typeof KINDS)[number]>('note')
  const [body, setBody] = useState('')
  const list = useQuery({
    ...trpc.houdiniCrm.interactions.list.queryOptions({ leadId }),
    staleTime: 30_000,
    meta: { errorToast: false }
  })
  const add = useMutation(
    trpc.houdiniCrm.interactions.add.mutationOptions({
      onSuccess: async () => {
        setBody('')
        await invalidate()
      },
      onError: (error) =>
        toast.error(getUserFacingMessage(error, 'Não foi possível registrar.'))
    })
  )

  return (
    <section className="hd-cli-section" aria-labelledby={`tl-${leadId}`}>
      <h3 id={`tl-${leadId}`} className="hd-cli-h">
        Linha do tempo
      </h3>
      <form
        method="post"
        className="hd-cli-add"
        onSubmit={(event) => {
          event.preventDefault()
          if (body.trim()) add.mutate({ leadId, kind, body })
        }}
      >
        <div className="hd-seg" role="toolbar" aria-label="Tipo">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
            >
              {INTERACTION_LABEL[k]}
            </button>
          ))}
        </div>
        <label className="hd-sr" htmlFor={`body-${leadId}`}>
          O que aconteceu
        </label>
        <textarea
          id={`body-${leadId}`}
          className="hd-input hd-textarea"
          placeholder="O que aconteceu"
          maxLength={5000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <div>
          <button
            type="submit"
            className="hd-btn is-sm"
            disabled={add.isPending || !body.trim()}
          >
            {add.isPending ? 'Registrando…' : 'Registrar'}
          </button>
        </div>
      </form>
      {list.isError ? (
        <p className="hd-small" role="alert" style={{ margin: 0 }}>
          Não foi possível ler a linha do tempo.{' '}
          <button
            type="button"
            className="hd-link-quiet"
            onClick={() => void list.refetch()}
          >
            Tentar de novo
          </button>
        </p>
      ) : list.isPending ? (
        <div className="hd-skeleton" style={{ height: 64 }} />
      ) : list.data.length === 0 ? (
        <p className="hd-small" style={{ margin: 0 }}>
          Nada registrado ainda.
        </p>
      ) : (
        <ol className="hd-cli-tl" aria-label="Registros">
          {list.data.map((item) => (
            <li key={item.id} data-kind={item.kind}>
              <span className="hd-cli-tl-kind">
                {INTERACTION_LABEL[item.kind]}
              </span>
              <p>
                {item.kind === 'stage' && item.toStatus
                  ? `${item.fromStatus ? STATUS_LABEL[item.fromStatus] : '—'} → ${STATUS_LABEL[item.toStatus]}`
                  : item.body}
              </p>
              <span className="hd-cli-tl-meta">
                {item.createdByName ?? 'Alguém'} · {when(item.createdAt)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
