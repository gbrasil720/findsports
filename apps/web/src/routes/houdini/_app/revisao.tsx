import type { AppRouter } from '@findsports_oficial/api/routers/index'
import {
  photoCategoryLabel,
  REVIEW_REASON_MAX
} from '@findsports_oficial/db/bar-gallery'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { diffWords } from '@/components/houdini/diff'
import { ago, when } from '@/components/houdini/format'
import { Icon } from '@/components/houdini/icons'
import { PageHead } from '@/components/houdini/shell'
import { holdOnServer } from '@/lib/houdini-loader'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/revisao')({
  head: () => ({ meta: [{ title: 'Revisão · Houdini' }] }),
  // Falha aqui não derruba a rota: a tela mostra o erro com "Tentar de novo".
  loader: ({ context }) =>
    holdOnServer(
      context.queryClient.prefetchQuery({
        ...context.trpc.adminReview.queue.queryOptions(),
        staleTime: 30_000
      })
    ),
  component: RevisaoPage
})

type Queue = inferRouterOutputs<AppRouter>['adminReview']['queue']
type Photo = Queue['photos'][number]
type Description = Queue['descriptions'][number]
type Comment = Queue['comments'][number]

type Item = (
  | {
      key: string
      kind: 'photo'
      at: Date
      barId: string
      barName: string
      photo: Photo
    }
  | {
      key: string
      kind: 'description'
      at: Date
      barId: string
      barName: string
      description: Description
    }
  | {
      key: string
      kind: 'comment'
      at: Date
      barId: string
      barName: string
      comment: Comment
    }
) & {
  /**
   * O envio, não só o item: a descrição nova do mesmo bar e o comentário
   * editado mudam aqui e voltam à fila, mesmo depois de decidido o anterior.
   */
  rev: string
}

type Kind = Item['kind']
type Filter = 'all' | Kind

const FILTERS: ReadonlyArray<{ id: Filter; label: string }> = [
  { id: 'all', label: 'Tudo' },
  { id: 'photo', label: 'Fotos' },
  { id: 'description', label: 'Descrições' },
  { id: 'comment', label: 'Comentários' }
]

/**
 * Motivos prontos, das três coisas que a tela de envio (28c) pede para evitar.
 * O dono lê o motivo como está, seguido de "Envie outra do mesmo espaço."
 */
const PHOTO_REASONS = [
  'Tem pessoas identificáveis no primeiro plano.',
  'Tem texto sobre a foto.',
  'Parece imagem de banco, não do bar.'
]

/** Motivos prontos para o comentário da avaliação (WEB-451). */
const COMMENT_REASONS = [
  'Ofensivo ou com ataque pessoal.',
  'Não fala do jogo no bar.',
  'Tem dado pessoal (telefone, e-mail, endereço).'
]

/** O rótulo curto do motivo pronto: o começo da frase, sem o parêntese. */
const shortReason = (reason: string) =>
  reason.replace(/\s*\(.*\)/, '').replace(/\.$/, '')

const KIND_NOUN: Record<Kind, string> = {
  photo: 'foto',
  description: 'descrição',
  comment: 'comentário'
}

// O mesmo teto do `bar_description_pending` no banco (char_length, 500).
const DESCRIPTION_MAX = 500

function toItems(queue: Queue | undefined): Item[] {
  if (!queue) return []
  const items: Item[] = [
    ...queue.photos.map((photo) => ({
      key: `photo:${photo.id}`,
      rev: `photo:${photo.id}`,
      kind: 'photo' as const,
      at: new Date(photo.createdAt),
      barId: photo.barId,
      barName: photo.barName,
      photo
    })),
    ...queue.descriptions.map((description) => ({
      key: `description:${description.barId}`,
      rev: `description:${description.barId}:${description.submittedAt}:${description.pending}`,
      kind: 'description' as const,
      at: new Date(description.submittedAt ?? 0),
      barId: description.barId,
      barName: description.barName,
      description
    })),
    ...queue.comments.map((comment) => ({
      key: `comment:${comment.ratingId}`,
      rev: `comment:${comment.ratingId}:${comment.submittedAt}:${comment.comment}`,
      kind: 'comment' as const,
      at: new Date(comment.submittedAt),
      barId: comment.barId,
      barName: comment.barName,
      comment
    }))
  ]
  return items.sort((a, b) => a.at.getTime() - b.at.getTime())
}

function itemSub(item: Item) {
  if (item.kind === 'photo') {
    return [
      'Foto',
      photoCategoryLabel(item.photo.category),
      item.photo.coverRequested ? 'pedida como capa' : null
    ]
      .filter(Boolean)
      .join(' · ')
  }
  if (item.kind === 'description') return 'Descrição nova'
  return item.comment.stars
    ? `Comentário · ${item.comment.stars} ${item.comment.stars === 1 ? 'estrela' : 'estrelas'}`
    : 'Comentário'
}

/** "2 dias", "1 dia", "20 h", "5 min": o `ago` com o dia por extenso. */
function agoLong(at: Date) {
  const short = ago(at)
  const days = /^(\d+) d$/.exec(short)?.[1]
  if (!days) return short === 'agora' ? 'menos de um minuto' : short
  return days === '1' ? '1 dia' : `${days} dias`
}

/** Até 760px o item abre por cima da fila (`.hd-rv-item[data-open]`). */
function useMobile() {
  const [mobile, setMobile] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)')
    const sync = () => setMobile(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  return mobile
}

function isTyping(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

/**
 * Revisão (WEB-462, WEB-478, WEB-451; redesign calmo): uma fila só, da mais
 * antiga para a mais nova, com o item grande ao lado. Aprovar ou recusar
 * abre o próximo. Teclado: a aprova, r recusa, j e k andam, esc cancela. No
 * celular, o item abre em tela cheia e a recusa numa folha.
 */
function RevisaoPage() {
  const trpc = useTRPC()
  const queue = useQuery({
    ...trpc.adminReview.queue.queryOptions(),
    staleTime: 30_000,
    meta: { errorToast: false }
  })
  const [filter, setFilter] = useState<Filter>('all')
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  // Celular: o item em tela cheia. No computador o item está sempre ao lado.
  const [open, setOpen] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  // Decidido aqui e ainda na fila do cache: some na hora.
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set())

  const all = useMemo(
    () => toItems(queue.data).filter((item) => !decided.has(item.rev)),
    [queue.data, decided]
  )
  const items = filter === 'all' ? all : all.filter((i) => i.kind === filter)
  const index = Math.max(
    0,
    items.findIndex((item) => item.key === pickedKey)
  )
  const current = items[index] ?? null
  const count = (kind: Kind) => all.filter((i) => i.kind === kind).length

  function pick(key: string | null | undefined) {
    setPickedKey(key ?? null)
    setRejecting(false)
  }
  function step(delta: number) {
    pick(items[Math.min(Math.max(index + delta, 0), items.length - 1)]?.key)
  }
  // A decisão volta depois de a pessoa talvez ter aberto outro item: só anda
  // se o decidido ainda é o da vez (pelo que está na tela agora, não no clique).
  const latest = useRef({ items, current })
  latest.current = { items, current }
  function onDecided(item: Item) {
    setDecided((prev) => new Set(prev).add(item.rev))
    const { items: now, current: active } = latest.current
    if (active?.key !== item.key) return
    const at = now.findIndex((i) => i.key === item.key)
    const next = now[at + 1] ?? now[at - 1]
    pick(next?.key)
    if (!next) setOpen(false)
  }

  // Celular: o item cobre a fila. Fila, filtros e as abas da casca saem do
  // teclado e do leitor de tela, o foco entra no item e, ao fechar, volta à
  // linha que o abriu (decidida, à do item da vez, senão à primeira).
  const mobile = useMobile()
  const covered = mobile && open
  const itemRef = useRef<HTMLElement>(null)
  const rowKey = useRef<string | null>(null)
  useEffect(() => {
    if (!mobile) return
    if (open) {
      itemRef.current?.focus()
      return
    }
    const row = (key: string | null | undefined) =>
      key
        ? document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`)
        : null
    ;(
      row(rowKey.current) ??
      row(latest.current.current?.key) ??
      document.querySelector<HTMLElement>('[data-row]')
    )?.focus()
  }, [open, mobile])
  useEffect(() => {
    // O cabeçalho do celular e as abas de baixo moram na casca, fora desta
    // árvore: saem do foco junto com a fila.
    if (!covered) return
    const shell = [
      ...document.querySelectorAll('.hd-main > .hd-mtop, .hd-dock')
    ]
    for (const node of shell) node.setAttribute('inert', '')
    return () => {
      for (const node of shell) node.removeAttribute('inert')
    }
  }, [covered])

  // Comentário editado ou descrição trocada durante a recusa: o motivo era do
  // texto anterior, então a recusa fecha (o item nasce de novo pelo `rev`).
  const rev = current?.rev
  const seenRev = useRef(rev)
  useEffect(() => {
    if (seenRev.current !== rev) setRejecting(false)
    seenRev.current = rev
  }, [rev])

  // Teclado da fila: fora de campo de texto e sem modificador.
  const keys = useRef({ step, setRejecting, setOpen, rejecting, open })
  keys.current = { step, setRejecting, setOpen, rejecting, open }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const k = keys.current
      if (event.key === 'Escape') {
        if (k.rejecting) k.setRejecting(false)
        else if (k.open) k.setOpen(false)
        return
      }
      if (isTyping(event.target) || document.querySelector('dialog[open]'))
        return
      if (event.key === 'j') k.step(1)
      else if (event.key === 'k') k.step(-1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const oldest = all[0]

  return (
    <div className="hd-page hd-rv">
      <PageHead
        title="Revisão"
        summary={
          queue.isPending
            ? 'Lendo a fila…'
            : all.length
              ? `${all.length} esperando. A mais antiga chegou há ${agoLong(oldest?.at ?? new Date())}. Nada aparece para o torcedor antes de passar aqui.`
              : 'Nada aparece para o torcedor antes de passar aqui.'
        }
      />

      <div
        className="hd-chips"
        role="toolbar"
        aria-label="Tipo"
        inert={covered || undefined}
      >
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => {
              setFilter(f.id)
              pick(null)
            }}
          >
            {f.label}
            <span className="n">
              {f.id === 'all' ? all.length : count(f.id)}
            </span>
          </button>
        ))}
      </div>

      {queue.isError && queue.data ? (
        <div
          className="hd-card"
          role="alert"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <p className="hd-small" style={{ margin: 0, flex: 1 }}>
            Não foi possível atualizar a fila. Mostrando a última leitura.
          </p>
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => void queue.refetch()}
          >
            Tentar de novo
          </button>
        </div>
      ) : null}

      {queue.isError && !queue.data ? (
        <div className="hd-card" role="alert">
          <p className="hd-small" style={{ margin: 0 }}>
            {getUserFacingMessage(queue.error, 'Não foi possível ler a fila.')}
          </p>
          <div>
            <button
              type="button"
              className="hd-btn is-sm"
              onClick={() => void queue.refetch()}
            >
              Tentar de novo
            </button>
          </div>
        </div>
      ) : queue.isPending ? (
        <div className="hd-rv-cols">
          <div className="hd-rv-list" aria-hidden="true">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} className="hd-rv-row is-ghost">
                <span className="hd-skeleton hd-rv-thumb" />
                <span className="hd-skeleton" style={{ height: 14, flex: 1 }} />
              </div>
            ))}
          </div>
          <div className="hd-skeleton hd-rv-ghost-item" />
        </div>
      ) : items.length === 0 ? (
        <p className="hd-empty is-dashed">
          {filter === 'all'
            ? 'Fila vazia. Tudo revisado.'
            : `Nenhum${filter === 'photo' ? 'a foto' : filter === 'description' ? 'a descrição' : ' comentário'} esperando.`}
        </p>
      ) : (
        <div className="hd-rv-cols">
          <div inert={covered || undefined}>
            <ul className="hd-rv-list" aria-label="Fila">
              {items.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    className="hd-rv-row"
                    data-row={item.key}
                    aria-current={
                      item.key === current?.key ? 'true' : undefined
                    }
                    onClick={() => {
                      rowKey.current = item.key
                      pick(item.key)
                      setOpen(true)
                    }}
                  >
                    <Thumb item={item} />
                    <span className="hd-rv-row-text">
                      <b>{item.barName}</b>
                      <span>{itemSub(item)}</span>
                    </span>
                    <span className="hd-rv-age">{ago(item.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="hd-rv-keys">j k anda · a aprova · r recusa</p>
          </div>

          {current ? (
            <section
              ref={itemRef}
              tabIndex={-1}
              className="hd-rv-item"
              data-open={open || undefined}
              aria-label={`${KIND_NOUN[current.kind]} de ${current.barName}`}
            >
              <div className="hd-rv-mtop">
                <button
                  type="button"
                  className="hd-back"
                  onClick={() => {
                    setOpen(false)
                    setRejecting(false)
                  }}
                >
                  <Icon name="prev" size={18} />
                  Revisão
                </button>
                <span className="hd-mono hd-small">
                  {index + 1} de {items.length}
                </span>
              </div>
              <ItemView
                key={current.rev}
                item={current}
                siblings={all}
                active={!mobile || open}
                rejecting={rejecting}
                onRejecting={setRejecting}
                // Pular dá a volta: no último, vai para o primeiro.
                canSkip={items.length > 1}
                onSkip={() => pick(items[(index + 1) % items.length]?.key)}
                onDecided={() => onDecided(current)}
              />
            </section>
          ) : null}
        </div>
      )}
    </div>
  )
}

function Thumb({ item }: { item: Item }) {
  if (item.kind === 'photo') {
    return (
      <img
        className="hd-rv-thumb"
        src={item.photo.url}
        alt=""
        width={44}
        height={44}
        loading="lazy"
      />
    )
  }
  return (
    <span className="hd-rv-thumb is-icon" aria-hidden="true">
      <Icon name={item.kind === 'description' ? 'text' : 'chat'} size={18} />
    </span>
  )
}

function useDecide(item: Item, onDecided: () => void) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: trpc.adminReview.queue.queryKey()
      }),
      queryClient.invalidateQueries({ queryKey: trpc.grimorio.pathKey() }),
      queryClient.invalidateQueries({ queryKey: trpc.houdini.pathKey() })
    ])
  const noun = KIND_NOUN[item.kind]
  const done = (status: string, cover = false) => {
    const what =
      item.kind === 'comment'
        ? `Comentário sobre ${item.barName}`
        : `${noun.charAt(0).toUpperCase()}${noun.slice(1)} de ${item.barName}`
    toast.success(
      status === 'approved'
        ? `${what} ${item.kind === 'comment' ? 'aprovado' : 'aprovada'}${cover ? ' e já é a capa' : ''}. Anotado no Grimório.`
        : `${what} ${item.kind === 'comment' ? 'recusado' : 'recusada'}. Anotado no Grimório.`
    )
    onDecided()
    void refresh()
  }
  const fail = (error: unknown) => {
    toast.error(
      getUserFacingMessage(error, 'Não foi possível gravar a decisão.')
    )
    void refresh()
  }
  const photo = useMutation(
    trpc.adminReview.decidePhoto.mutationOptions({
      onSuccess: (r) => done(r.status, r.cover),
      onError: fail
    })
  )
  const description = useMutation(
    trpc.adminReview.decideDescription.mutationOptions({
      onSuccess: (r) => done(r.status),
      onError: fail
    })
  )
  const comment = useMutation(
    trpc.adminReview.decideComment.mutationOptions({
      onSuccess: (r) => done(r.status),
      onError: fail
    })
  )
  const pending = photo.isPending || description.isPending || comment.isPending

  function decide(
    decision: { approve: true } | { approve: false; reason: string }
  ) {
    if (pending) return
    if (item.kind === 'photo')
      photo.mutate({ photoId: item.photo.id, ...decision })
    else if (item.kind === 'description')
      description.mutate({
        barId: item.barId,
        text: item.description.pending ?? '',
        ...decision
      })
    else
      comment.mutate({
        ratingId: item.comment.ratingId,
        text: item.comment.comment ?? '',
        ...decision
      })
  }
  return { decide, pending }
}

function ItemView({
  item,
  siblings,
  active,
  rejecting,
  onRejecting,
  canSkip,
  onSkip,
  onDecided
}: {
  item: Item
  siblings: Item[]
  /** Visível: no celular, só com o item aberto. Fechado, sem atalho. */
  active: boolean
  rejecting: boolean
  onRejecting: (on: boolean) => void
  canSkip: boolean
  onSkip: () => void
  onDecided: () => void
}) {
  const { decide, pending } = useDecide(item, onDecided)
  const noun = KIND_NOUN[item.kind]

  // a aprova, r abre a recusa (fora de campo de texto).
  const keys = useRef({ decide, onRejecting, rejecting, active })
  keys.current = { decide, onRejecting, rejecting, active }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Tecla segurada não aprova o próximo item também.
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
      if (!keys.current.active) return
      if (isTyping(event.target) || keys.current.rejecting) return
      if (document.querySelector('dialog[open]')) return
      if (event.key === 'a') keys.current.decide({ approve: true })
      else if (event.key === 'r') keys.current.onRejecting(true)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="hd-rv-body">
      <header className="hd-rv-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="hd-rv-title">{item.barName}</h2>
          <p className="hd-small" style={{ margin: 0 }}>
            <ItemMeta item={item} siblings={siblings} />
          </p>
        </div>
        <Link
          to="/houdini/bares"
          search={{ bar: item.barId }}
          className="hd-link-quiet hd-rv-ficha"
        >
          Abrir ficha do bar
        </Link>
      </header>

      {item.kind === 'photo' ? (
        <PhotoView photo={item.photo} />
      ) : item.kind === 'description' ? (
        <DescriptionView description={item.description} />
      ) : (
        <CommentView comment={item.comment} />
      )}

      {rejecting ? (
        <RejectForm
          noun={noun}
          barName={item.barName}
          reader={
            item.kind === 'comment'
              ? 'fica no Grimório, o torcedor não é avisado'
              : 'o dono lê no Meu espaço'
          }
          presets={
            item.kind === 'photo'
              ? PHOTO_REASONS
              : item.kind === 'comment'
                ? COMMENT_REASONS
                : []
          }
          pending={pending}
          onCancel={() => onRejecting(false)}
          onReject={(reason) => decide({ approve: false, reason })}
        />
      ) : (
        <div className="hd-rv-actions">
          <button
            type="button"
            className="hd-btn hd-btn-primary"
            disabled={pending}
            aria-keyshortcuts="a"
            onClick={() => decide({ approve: true })}
          >
            {pending ? 'Gravando…' : 'Aprovar'}
            <kbd className="hd-rv-kbd">A</kbd>
          </button>
          <button
            type="button"
            className="hd-btn"
            disabled={pending}
            aria-keyshortcuts="r"
            onClick={() => onRejecting(true)}
          >
            Recusar
            <kbd className="hd-rv-kbd">R</kbd>
          </button>
          <button
            type="button"
            className="hd-btn hd-btn-ghost hd-rv-skip"
            disabled={pending || !canSkip}
            aria-keyshortcuts="j"
            onClick={onSkip}
          >
            Pular
            <kbd className="hd-rv-kbd">J</kbd>
          </button>
        </div>
      )}
    </div>
  )
}

function ItemMeta({ item, siblings }: { item: Item; siblings: Item[] }) {
  if (item.kind === 'photo') {
    const same = siblings.filter(
      (s) => s.kind === 'photo' && s.barId === item.barId
    )
    const position = same.findIndex((s) => s.key === item.key) + 1
    return (
      <>
        Foto · {photoCategoryLabel(item.photo.category)} · enviada{' '}
        {when(item.at)}
        {same.length > 1 ? ` · ${position} de ${same.length} deste bar` : ''}
      </>
    )
  }
  if (item.kind === 'description') {
    return <>Descrição nova · enviada {when(item.at)}</>
  }
  return (
    <>
      Comentário · {item.comment.gameTitle}, {when(item.comment.gameStartsAt)} ·
      enviado {when(item.at)}
    </>
  )
}

function PhotoView({ photo }: { photo: Photo }) {
  return (
    <>
      <a
        href={photo.url}
        target="_blank"
        rel="noreferrer"
        className="hd-rv-photo"
      >
        <img src={photo.url} alt={`Foto enviada por ${photo.barName}`} />
      </a>
      {photo.coverRequested ? (
        <p className="hd-rv-note">
          Pedida como capa. Aprovada, vira a capa do bar na hora.
        </p>
      ) : null}
      {photo.caption ? <p className="hd-rv-quote">“{photo.caption}”</p> : null}
      <p className="hd-small" style={{ margin: 0 }}>
        Recusa quando tem pessoa reconhecível em primeiro plano, texto por cima
        ou cara de imagem de banco.
      </p>
    </>
  )
}

function DescriptionView({ description }: { description: Description }) {
  const text = description.pending ?? ''
  const parts = useMemo(
    () => diffWords(description.published ?? '', text),
    [description.published, text]
  )
  return (
    <>
      <div className="hd-rv-field">
        <span className="hd-eyebrow">No ar hoje</span>
        <p className="hd-rv-live">
          {description.published ?? 'Sem descrição no ar.'}
        </p>
      </div>
      <div className="hd-rv-field">
        <span className="hd-eyebrow">O que muda</span>
        <p className="hd-rv-diff">
          {parts.map((part, i) =>
            part.kind === 'out' ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: a lista não muda de ordem.
              <del key={i}>{part.text}</del>
            ) : part.kind === 'in' ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: a lista não muda de ordem.
              <ins key={i}>{part.text}</ins>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: a lista não muda de ordem.
              <span key={i}>{part.text}</span>
            )
          )}
        </p>
        <span className="hd-mono hd-small">
          {/* Por caractere, como o char_length do banco (🍺 conta 1). */}
          {[...text].length.toLocaleString('pt-BR')} de{' '}
          {DESCRIPTION_MAX.toLocaleString('pt-BR')} caracteres
        </span>
      </div>
    </>
  )
}

function CommentView({ comment }: { comment: Comment }) {
  return (
    <>
      <div className="hd-rv-comment">
        <div className="hd-rv-comment-hd">
          {comment.stars ? (
            <span
              className="hd-rv-stars"
              role="img"
              aria-label={`${comment.stars} de 5 estrelas`}
            >
              {'★'.repeat(comment.stars)}
              <span>{'★'.repeat(5 - comment.stars)}</span>
            </span>
          ) : null}
          <span>{comment.wouldReturn ? 'Voltaria' : 'Não voltaria'}</span>
          <span className="hd-rv-tag">
            {comment.verified ? 'verificada' : 'não verificada'}
          </span>
        </div>
        <p className="hd-rv-quote">“{comment.comment}”</p>
      </div>
      <dl className="hd-rv-dl">
        <div>
          <dt>Quem escreveu</dt>
          <dd>
            {comment.authorName}
            <span>
              {' '}
              ·{' '}
              {comment.identified
                ? 'aparece com o nome'
                : 'pediu para não mostrar o nome'}
            </span>
          </dd>
        </div>
        <div>
          <dt>O que pesou</dt>
          <dd>
            {comment.reasons.length ? (
              comment.reasons.join(', ')
            ) : (
              <span>nada marcado</span>
            )}
          </dd>
        </div>
      </dl>
    </>
  )
}

/** Motivos prontos viram botões que preenchem o campo, que segue editável. */
function RejectForm({
  noun,
  barName,
  reader,
  presets,
  pending,
  onCancel,
  onReject
}: {
  noun: string
  barName: string
  reader: string
  presets: readonly string[]
  pending: boolean
  onCancel: () => void
  onReject: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  return (
    <>
      <button
        type="button"
        className="hd-rv-scrim"
        aria-label="Cancelar a recusa"
        tabIndex={-1}
        onClick={onCancel}
      />
      <form
        method="post"
        className="hd-rv-reject"
        aria-label={`Recusar ${noun} de ${barName}`}
        onSubmit={(event) => {
          event.preventDefault()
          if (reason.trim()) onReject(reason.trim())
        }}
      >
        <span className="hd-rv-grip" aria-hidden="true" />
        <h3 className="hd-rv-reject-title">Por que recusar?</h3>
        {presets.length ? (
          <div className="hd-rv-presets">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={reason === preset}
                onClick={() => {
                  setReason(preset)
                  field.current?.focus()
                }}
              >
                {shortReason(preset)}
              </button>
            ))}
          </div>
        ) : null}
        <label className="hd-label">
          <span className="hd-small">Motivo · {reader}</span>
          <textarea
            ref={field}
            className="hd-input hd-textarea"
            value={reason}
            maxLength={REVIEW_REASON_MAX}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                onCancel()
              }
            }}
            // biome-ignore lint/a11y/noAutofocus: abriu para escrever o motivo
            autoFocus
          />
        </label>
        <div className="hd-rv-actions">
          <button
            type="submit"
            className="hd-btn hd-btn-danger is-solid"
            disabled={pending || !reason.trim()}
          >
            {pending ? 'Gravando…' : `Recusar ${noun}`}
          </button>
          <button
            type="button"
            className="hd-btn"
            disabled={pending}
            onClick={onCancel}
          >
            Cancelar
            <kbd className="hd-rv-kbd">esc</kbd>
          </button>
        </div>
      </form>
    </>
  )
}
