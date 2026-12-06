import type { AdminActionKind } from '@findsports_oficial/db/admin-action'
import {
  BRASILIA_TIME_ZONE,
  brasiliaDay
} from '@findsports_oficial/db/event-window'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useId, useState } from 'react'

import { type GrimorioEntry, GrimorioRow } from '@/components/houdini/grimorio'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/grimorio')({
  head: () => ({ meta: [{ title: 'Grimório · Houdini' }] }),
  component: GrimorioPage
})

type Filter = {
  label: string
  kinds?: readonly AdminActionKind[]
  targetIds?: readonly string[]
}

const FILTERS: readonly Filter[] = [
  { label: 'Tudo' },
  {
    label: 'Contas',
    kinds: [
      'user.set_role',
      'user.ban',
      'user.unban',
      'user.resend_verification',
      'user.send_password_reset',
      'user.change_email'
    ]
  },
  {
    label: 'Na pele',
    kinds: [
      'user.impersonate',
      'user.stop_impersonating',
      'user.impersonation_mode'
    ]
  },
  { label: 'Feitiços', kinds: ['config.set', 'config.reset', 'config.expire'] },
  {
    label: 'Bares',
    kinds: [
      'bar.sync_search',
      'bar.extend_trial',
      'bar.start_trial',
      'bar.take_off_air',
      'bar.put_on_air',
      'bar.export_contacts'
    ]
  },
  {
    label: 'Revisão',
    kinds: [
      'bar.photo_approve',
      'bar.photo_reject',
      'bar.description_approve',
      'bar.description_reject',
      'bar.rating_comment_approve',
      'bar.rating_comment_reject'
    ]
  },
  {
    label: 'Jogos',
    kinds: [
      'event.update',
      'event.delete',
      'event.fix',
      'weekly_game.confirm_channels'
    ]
  },
  // As exceções por pessoa e os feitiços `ai.*` (o alvo só filtra os feitiços).
  {
    label: 'IA',
    kinds: ['ai.override', 'config.set', 'config.reset', 'config.expire'],
    targetIds: [
      'ai.enabled',
      'ai.recommender_enabled',
      'ai.variant_weights',
      'ai.limits'
    ]
  },
  { label: 'Rotinas', kinds: ['system.run_job'] },
  {
    label: 'Comercial',
    kinds: [
      'crm.lead_create',
      'crm.lead_update',
      'crm.lead_delete',
      'crm.lead_import',
      'crm.interaction_add',
      'crm.config_set',
      'crm.task_create',
      'crm.task_update',
      'crm.task_complete',
      'crm.task_reopen',
      'crm.task_delete',
      'crm.event_create',
      'crm.event_update',
      'crm.event_delete',
      'crm.event_delete',
      'crm.task_done',
      'crm.call_session'
    ]
  }
]

const TZ = BRASILIA_TIME_ZONE

/** "qui, 22 out", no calendário de Brasília. */
function shortDay(date: Date) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    date
      .toLocaleDateString('pt-BR', { ...options, timeZone: TZ })
      .replace('.', '')
  return `${part({ weekday: 'short' })}, ${part({ day: 'numeric' })} ${part({ month: 'short' })}`
}

/** "Hoje" e "Ontem" com a data ao lado; antes disso, a data é o título. */
function dayOf(value: Date | string, now = new Date()) {
  const date = new Date(value)
  const day = shortDay(date)
  if (brasiliaDay(date) === brasiliaDay(now))
    return { label: 'Hoje', date: day }
  if (brasiliaDay(date) === brasiliaDay(now, -1))
    return { label: 'Ontem', date: day }
  return { label: day, date: null }
}

function byDay(entries: GrimorioEntry[]) {
  const groups: Array<{
    label: string
    date: string | null
    entries: GrimorioEntry[]
  }> = []
  for (const entry of entries) {
    const day = dayOf(entry.createdAt)
    const last = groups.at(-1)
    if (last?.label === day.label) last.entries.push(entry)
    else groups.push({ ...day, entries: [entry] })
  }
  return groups
}

/** O texto da busca só vai ao servidor depois de uma pausa na digitação. */
function useDebounced(value: string, ms = 300) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

function GrimorioPage() {
  const trpc = useTRPC()
  const searchId = useId()
  const [filter, setFilter] = useState(0)
  const [text, setText] = useState('')
  const [actorId, setActorId] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const q = useDebounced(text.trim())
  const f = FILTERS[filter] ?? FILTERS[0]

  const actors = useQuery({
    ...trpc.grimorio.actors.queryOptions(),
    meta: { errorToast: false }
  })
  const query = useInfiniteQuery({
    ...trpc.grimorio.list.infiniteQueryOptions(
      {
        kinds: f?.kinds ? [...f.kinds] : undefined,
        targetIds: f?.targetIds ? [...f.targetIds] : undefined,
        q: q || undefined,
        actorId: actorId || undefined
      },
      { getNextPageParam: (last) => last.nextCursor ?? undefined }
    ),
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const entries = query.data?.pages.flatMap((p) => p.entries) ?? []
  const filtered = filter !== 0 || Boolean(q) || Boolean(actorId)

  return (
    <div className="hd-page hd-grim-page">
      <PageHead
        title="Grimório"
        summary={
          <>
            <span className="hd-grim-wide">
              Tudo que alguém fez no Houdini: quem, quando, em quem e o que
              mudou.{' '}
            </span>
            Só se escreve, ninguém apaga.
          </>
        }
      />

      <div className="hd-grim-tools">
        <div className="hd-grim-search">
          <Icon name="search" size={16} />
          <label htmlFor={searchId} className="hd-sr">
            Buscar no Grimório
          </label>
          <input
            id={searchId}
            className="hd-input"
            type="search"
            placeholder="Pessoa, bar ou feitiço"
            autoComplete="off"
            enterKeyHint="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <label className="hd-grim-who">
          <span className="hd-sr">Quem fez</span>
          <select
            className="hd-input hd-select"
            value={actorId}
            onChange={(event) => setActorId(event.target.value)}
          >
            <option value="">Quem: todos</option>
            {actors.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id === 'system' ? 'Houdini (sozinho)' : a.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="hd-grim-chips" aria-label="Filtrar por truque">
        {FILTERS.map((item, index) => (
          <button
            key={item.label}
            type="button"
            aria-pressed={filter === index}
            onClick={() => setFilter(index)}
          >
            {item.label}
          </button>
        ))}
      </fieldset>

      <div
        className="hd-grim-days"
        aria-busy={query.isFetching && !query.isFetchingNextPage}
      >
        {query.isError && !query.data ? (
          <div className="hd-card" role="alert">
            <p style={{ margin: 0 }}>
              {getUserFacingMessage(
                query.error,
                'Não foi possível abrir o Grimório.'
              )}
            </p>
            <button
              type="button"
              className="hd-btn"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => void query.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        ) : query.isLoading ? (
          <>
            <div className="hd-skeleton" style={{ height: 24, width: 140 }} />
            <div className="hd-skeleton" style={{ height: 260 }} />
          </>
        ) : entries.length === 0 ? (
          <p className="hd-empty is-dashed">
            {filtered
              ? 'Nada escrito com esses filtros.'
              : 'Nenhum truque escrito ainda.'}
          </p>
        ) : (
          byDay(entries).map((group) => (
            <section
              key={group.label}
              className="hd-grim-day"
              aria-label={group.label}
            >
              <h2 className="hd-grim-day-h">
                {group.label}
                {group.date ? <span>{group.date}</span> : null}
              </h2>
              <div className="hd-card hd-grim-card">
                {group.entries.map((entry) => (
                  <GrimorioRow
                    key={entry.id}
                    entry={entry}
                    open={openId === entry.id}
                    onToggle={() =>
                      setOpenId((id) => (id === entry.id ? null : entry.id))
                    }
                  />
                ))}
              </div>
            </section>
          ))
        )}
        {query.hasNextPage ? (
          <button
            type="button"
            className="hd-btn hd-grim-more"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Lendo…' : 'Mais antigos'}
          </button>
        ) : null}
      </div>
    </div>
  )
}
