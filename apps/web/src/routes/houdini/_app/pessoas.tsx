import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'

import { formatDate } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { Ficha, isPhone } from '@/components/houdini/pessoa-ficha'
import { type AppRole, roleLabel } from '@/lib/roles'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/pessoas')({
  head: () => ({ meta: [{ title: 'Pessoas · Houdini' }] }),
  // `?pessoa=<id>` vem do ⌘K: abre com a busca no id, e a ficha já aberta.
  // Outro resultado do ⌘K, com a página aberta, remonta com o novo id.
  validateSearch: (search: Record<string, unknown>): { pessoa?: string } =>
    typeof search.pessoa === 'string' ? { pessoa: search.pessoa } : {},
  remountDeps: ({ search }) => search.pessoa,
  // Passar o mouse no trilho já busca a lista (o pedido sai do navegador:
  // no servidor o tRPC não tem a sessão).
  loader: ({ context }) => {
    if (typeof window === 'undefined') return
    void context.queryClient.prefetchQuery({
      ...context.trpc.adminUsers.list.queryOptions({}),
      staleTime: 30_000
    })
  },
  component: PessoasPage
})

type List = inferRouterOutputs<AppRouter>['adminUsers']['list']
type Filter = 'fan' | 'pub' | 'admin' | 'banned'

const FILTERS: ReadonlyArray<{
  value: Filter | undefined
  label: string
  count: (l: List) => number
}> = [
  { value: undefined, label: 'Todos', count: (l) => l.total },
  { value: 'fan', label: 'Torcedores', count: (l) => l.fans },
  { value: 'pub', label: 'Bares', count: (l) => l.pubs },
  { value: 'admin', label: 'Admins', count: (l) => l.admins },
  { value: 'banned', label: 'Sumidas', count: (l) => l.banned }
]

const num = new Intl.NumberFormat('pt-BR')

function PessoasPage() {
  const { admin } = Route.useRouteContext()
  const trpc = useTRPC()
  const navigate = useNavigate()
  const { pessoa: fromPalette } = Route.useSearch()
  const [search, setSearch] = useState(fromPalette ?? '')
  const [filter, setFilter] = useState<Filter | undefined>()
  const [pickedId, setPickedId] = useState<string | null>(fromPalette ?? null)
  const listRef = useRef<HTMLDivElement>(null)

  const query = useQuery({
    ...trpc.adminUsers.list.queryOptions({
      search: search.trim() || undefined,
      filter
    }),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    meta: { errorToast: false }
  })
  const data = query.data
  const people = data?.users ?? []
  const picked = people.find((p) => p.id === pickedId) ?? people[0] ?? null
  // Do ⌘K a ficha é sempre a da pessoa escolhida, mesmo fora das 50 da lista:
  // cair na primeira linha abriria a conta de outra pessoa.
  const fichaId =
    fromPalette && pickedId === fromPalette ? fromPalette : (picked?.id ?? null)

  // ⌘K: no celular a ficha é a página inteira.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só ao abrir
  useEffect(() => {
    if (fromPalette && isPhone())
      void navigate({
        to: '/houdini/pessoas/$userId',
        params: { userId: fromPalette },
        replace: true
      })
  }, [])

  function open(id: string) {
    if (isPhone()) {
      void navigate({ to: '/houdini/pessoas/$userId', params: { userId: id } })
      return
    }
    setPickedId(id)
  }

  /** ↑↓ anda na lista, Home e End vão às pontas. */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!people.length) return
    const at = Math.max(
      0,
      people.findIndex((p) => p.id === picked?.id)
    )
    const to =
      event.key === 'ArrowDown'
        ? Math.min(at + 1, people.length - 1)
        : event.key === 'ArrowUp'
          ? Math.max(at - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? people.length - 1
              : null
    if (to === null) return
    event.preventDefault()
    const next = people[to]
    if (!next) return
    setPickedId(next.id)
    listRef.current
      ?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)
      ?.focus()
  }

  return (
    <div className="hd-page hd-pp">
      <h1 className="hd-h1" id="pessoas-h">
        Pessoas
      </h1>
      <div className="hd-pp-cols">
        <section className="hd-pp-list" aria-labelledby="pessoas-h">
          <label className="hd-pp-search">
            <Icon name="search" size={16} />
            <span className="hd-sr">Buscar pessoa</span>
            <input
              type="search"
              placeholder="Nome, e-mail ou id"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <fieldset className="hd-pp-chips" aria-label="Filtro">
            {FILTERS.map((f) => (
              <button
                key={f.label}
                type="button"
                aria-pressed={filter === f.value}
                onClick={() => setFilter(f.value)}
              >
                {f.label}
                {data ? (
                  <span className="hd-mono">{num.format(f.count(data))}</span>
                ) : null}
              </button>
            ))}
          </fieldset>

          {query.isError && !data ? (
            <div className="hd-pp-error" role="alert">
              <p>
                {getUserFacingMessage(
                  query.error,
                  'Não foi possível carregar as pessoas.'
                )}
              </p>
              <button
                type="button"
                className="hd-btn is-sm"
                onClick={() => void query.refetch()}
              >
                Tentar de novo
              </button>
            </div>
          ) : !data ? (
            <div className="hd-skeleton" style={{ height: 420 }} />
          ) : people.length === 0 ? (
            <p className="hd-pp-empty">
              {search.trim()
                ? 'Ninguém com esse nome, e-mail ou id.'
                : 'Ninguém neste filtro.'}
            </p>
          ) : (
            <div
              ref={listRef}
              role="listbox"
              aria-label="Pessoas"
              aria-busy={query.isFetching}
              className="hd-pp-rows"
              onKeyDown={onKeyDown}
            >
              {people.map((person) => {
                const selected = person.id === picked?.id
                return (
                  <button
                    key={person.id}
                    type="button"
                    role="option"
                    data-id={person.id}
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => open(person.id)}
                  >
                    <span className="who">
                      <b>
                        {person.name}
                        {person.banned ? (
                          <span className="tag is-gone">sumiu</span>
                        ) : person.onboardingStalled ? (
                          <span className="tag">onboarding parado</span>
                        ) : null}
                      </b>
                      <span className="mail">{person.email}</span>
                    </span>
                    <span className="role">
                      {roleLabel(person.role as AppRole)}
                    </span>
                    <span className="since hd-mono">
                      {formatDate(person.createdAt).slice(0, 5)}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          {data && people.length ? (
            <p className="hd-pp-foot-note">
              {data.matched > people.length
                ? `Mostrando as ${people.length} mais recentes de ${num.format(data.matched)}.`
                : `${num.format(data.matched)} ${data.matched === 1 ? 'pessoa' : 'pessoas'}.`}
              <span className="is-wide"> ↑↓ anda na lista.</span>
            </p>
          ) : null}
        </section>

        <section className="hd-pp-side" aria-label="Ficha">
          {fichaId ? (
            <Ficha key={fichaId} userId={fichaId} meId={admin.id} />
          ) : data ? (
            <p className="hd-pp-empty">Escolha alguém na lista.</p>
          ) : null}
        </section>
      </div>
    </div>
  )
}
