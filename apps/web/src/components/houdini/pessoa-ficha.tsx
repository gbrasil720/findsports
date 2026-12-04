import { PLAN_NAMES } from '@findsports_oficial/api/lib/plan-limits'
import type { AppRouter } from '@findsports_oficial/api/routers/index'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { inferRouterOutputs } from '@trpc/server'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'

import { authClient } from '@/lib/auth-client'
import { appHref } from '@/lib/houdini-host'
import { type AppRole, roleLabel } from '@/lib/roles'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { refusalMessage } from './errors'
import { ago, formatDate, formatTime } from './format'
import type { GrimorioEntry } from './grimorio'
import { describe as describeGrimorio } from './grimorio'
import { HoldButton } from './hold-button'
import { Icon } from './icons'

/*
 * A ficha de uma pessoa no redesign de Pessoas (03/12/2026): ao lado da lista
 * no computador e em página inteira no celular. A faixa (e-mail, duas etapas,
 * onboarding, sessões), "No app" do torcedor, o onboarding parado, o Grimório
 * da conta e, embaixo, trocar o papel e sumir. No celular "Entrar na pele"
 * fica preso no pé e o resto vai para o ⋯.
 */

type Ficha = inferRouterOutputs<AppRouter>['adminUsers']['ficha']
type Role = AppRole

const ROLES = ['fan', 'pub', 'admin'] as const

const num = new Intl.NumberFormat('pt-BR')

/** "15/10 · 10:42", no horário de Brasília. */
const stamp = (value: Date | string) =>
  `${formatDate(value).slice(0, 5)} · ${formatTime(value)}`

/** "há 3 h", "agora". */
const since = (value: Date | string) => {
  const text = ago(value)
  return text === 'agora' ? text : `há ${text}`
}

/** O que o Houdini fez nesta conta, como frase sem o nome dela. */
const ON_ACCOUNT: Partial<Record<GrimorioEntry['kind'], string>> = {
  'user.impersonate': 'entrou na pele',
  'user.stop_impersonating': 'tirou a pele',
  'user.ban': 'sumiu com a conta',
  'user.unban': 'trouxe a conta de volta',
  'user.set_role': 'trocou o papel',
  'user.resend_verification': 'reenviou a confirmação de e-mail',
  'user.send_password_reset': 'mandou a redefinição de senha',
  'user.change_email': 'trocou o e-mail'
}

function grimorioLine(entry: GrimorioEntry, meId: string) {
  const who =
    entry.actorId === meId ? 'Você' : (entry.actorName.split(' ')[0] ?? '')
  return `${who} ${ON_ACCOUNT[entry.kind] ?? describeGrimorio(entry).text}`
}

/** Sabe se a tela é a do celular, onde a ficha abre em página inteira. */
export function isPhone() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(max-width: 760px)').matches
  )
}

export function Ficha({
  userId,
  meId,
  page = false
}: {
  userId: string
  meId: string
  /** Página inteira (celular, "Página inteira"): sem o link para ela. */
  page?: boolean
}) {
  const trpc = useTRPC()
  const query = useQuery({
    ...trpc.adminUsers.ficha.queryOptions({ userId }),
    staleTime: 30_000,
    meta: { errorToast: false }
  })

  if (query.isError) {
    return (
      <div className="hd-pp-error" role="alert">
        <p>
          {query.error.data?.code === 'NOT_FOUND'
            ? 'Essa pessoa não existe ou a conta foi apagada.'
            : getUserFacingMessage(
                query.error,
                'Não foi possível abrir a ficha.'
              )}
        </p>
        {query.error.data?.code === 'NOT_FOUND' ? null : (
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => void query.refetch()}
          >
            Tentar de novo
          </button>
        )}
        {page ? (
          <Link to="/houdini/pessoas" className="hd-back">
            <Icon name="prev" size={18} />
            Pessoas
          </Link>
        ) : null}
      </div>
    )
  }
  if (!query.data) return <FichaSkeleton />
  return (
    <FichaBody
      key={query.data.account.id}
      ficha={query.data}
      meId={meId}
      page={page}
    />
  )
}

function FichaSkeleton() {
  return (
    <div className="hd-pp-ficha" aria-busy="true">
      <div className="hd-skeleton" style={{ height: 52, maxWidth: 320 }} />
      <div className="hd-skeleton" style={{ height: 20, maxWidth: 260 }} />
      <div className="hd-skeleton" style={{ height: 76 }} />
      <div className="hd-skeleton" style={{ height: 120 }} />
    </div>
  )
}

function FichaBody({
  ficha,
  meId,
  page
}: {
  ficha: Ficha
  meId: string
  page: boolean
}) {
  const { account, bar, sessions, onboarding, app } = ficha
  const isSelf = account.id === meId
  const role = account.role as Role
  // Cada abertura tem um número: a troca que termina depois de a janela dela
  // fechar não fecha a que foi aberta em seguida.
  const [dialog, setDialogState] = useState<null | {
    kind: 'email' | 'sumir' | 'mais'
    id: number
  }>(null)
  const opened = useRef(0)
  const setDialog = (kind: 'email' | 'sumir' | 'mais') => {
    opened.current += 1
    setDialogState({ kind, id: opened.current })
  }
  const closeDialog = (id: number) => () =>
    setDialogState((open) => (open?.id === id ? null : open))

  const subtitle = [
    roleLabel(role),
    account.cityName
      ? `${account.cityName}${account.cityUf ? `/${account.cityUf}` : ''}`
      : null,
    `conta desde ${formatDate(account.createdAt)}`,
    role === 'pub' && !bar ? 'sem bar ainda' : null
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <article className="hd-pp-ficha" aria-labelledby={`pp-${account.id}`}>
      <header className="hd-pp-hd">
        <div style={{ minWidth: 0 }}>
          <h2 id={`pp-${account.id}`} className="hd-pp-name">
            {account.name}
          </h2>
          <p className="hd-pp-sub">{subtitle}</p>
        </div>
        {page ? null : (
          <Link
            to="/houdini/pessoas/$userId"
            params={{ userId: account.id }}
            className="hd-pp-quiet"
          >
            Página inteira
          </Link>
        )}
      </header>

      <p className="hd-pp-email">
        <span className="hd-mono">{account.email}</span>
        {isSelf ? null : (
          <button
            type="button"
            className="hd-pp-quiet"
            aria-haspopup="dialog"
            onClick={() => setDialog('email')}
          >
            Trocar
          </button>
        )}
      </p>

      {account.banned ? (
        <p className="hd-pp-gone">
          Sumiu
          {account.banExpires ? ` até ${formatDate(account.banExpires)}` : ''}
          {account.banReason ? `: ${account.banReason}` : ', sem motivo'}
        </p>
      ) : null}

      {bar ? (
        <Link
          to="/houdini/bares/$barId"
          params={{ barId: bar.id }}
          className="hd-pp-bar"
        >
          <span style={{ minWidth: 0 }}>
            <b>{bar.name}</b>
            <span>
              {[
                bar.currentPlan ? PLAN_NAMES[bar.currentPlan] : 'sem plano',
                bar.isActive ? 'no ar' : 'fora do ar',
                bar.neighborhood
              ].join(' · ')}
            </span>
          </span>
          <Icon name="next" size={18} />
        </Link>
      ) : null}

      <dl className="hd-pp-strip">
        <div>
          <dt>E-mail</dt>
          <dd data-ok={account.emailVerified || undefined}>
            {account.emailVerified ? 'confirmado' : 'não confirmado'}
          </dd>
        </div>
        <div>
          <dt>Duas etapas</dt>
          <dd>{account.twoFactorEnabled ? 'ligada' : 'desligada'}</dd>
        </div>
        {role === 'admin' ? null : (
          <div>
            <dt>Onboarding</dt>
            <dd data-ok={onboarding.completed || undefined}>
              {onboarding.completed
                ? 'feito'
                : onboarding.stalled
                  ? 'parado'
                  : 'em andamento'}
            </dd>
          </div>
        )}
        <div>
          <dt>Sessões</dt>
          <dd>
            <span className="hd-mono">{sessions.active}</span>
            {sessions.lastUsedAt ? (
              <span className="hd-pp-faint">
                {' '}
                · {since(sessions.lastUsedAt)}
              </span>
            ) : null}
          </dd>
        </div>
      </dl>

      {onboarding.progress ? <OnboardingSteps onboarding={onboarding} /> : null}

      {role === 'fan' ? (
        <section aria-labelledby={`pp-app-${account.id}`}>
          <h3 id={`pp-app-${account.id}`} className="hd-pp-h3">
            No app
          </h3>
          <dl className="hd-pp-app">
            {(
              [
                [app.marked, 'jogos marcados'],
                [app.visits, 'visitas verificadas'],
                [app.saved, 'bares salvos'],
                [app.ratings, 'avaliações']
              ] as const
            ).map(([n, label]) => (
              <div key={label}>
                <dd className="hd-mono">{num.format(n)}</dd>
                <dt>{label}</dt>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <Acoes account={account} isSelf={isSelf} />

      <GrimorioDaConta userId={account.id} meId={meId} />

      {isSelf ? null : (
        <section
          className="hd-pp-conta"
          aria-labelledby={`pp-conta-${account.id}`}
        >
          <h3 id={`pp-conta-${account.id}`} className="hd-pp-h3">
            Conta
          </h3>
          <ContaControles
            account={account}
            onSumir={() => setDialog('sumir')}
          />
        </section>
      )}

      {/* Celular: o ⋯ no topo e "Entrar na pele" preso no pé. */}
      {page ? (
        <PhoneBar
          account={account}
          isSelf={isSelf}
          onMore={() => setDialog('mais')}
        />
      ) : null}

      {dialog?.kind === 'email' ? (
        <EmailDialog account={account} onClose={closeDialog(dialog.id)} />
      ) : null}
      {dialog?.kind === 'sumir' ? (
        <SumirDialog account={account} onClose={closeDialog(dialog.id)} />
      ) : null}
      {dialog?.kind === 'mais' ? (
        <Sheet
          label={`Mais sobre ${account.name}`}
          onClose={closeDialog(dialog.id)}
        >
          <h2 className="hd-pp-dlg-title">{account.name}</h2>
          <ContaControles
            account={account}
            onSumir={() => setDialog('sumir')}
          />
        </Sheet>
      ) : null}
    </article>
  )
}

const STATE_LABEL = {
  done: 'feito',
  skipped: 'pulado',
  current: 'passo atual',
  todo: ''
} as const

function OnboardingSteps({ onboarding }: { onboarding: Ficha['onboarding'] }) {
  const progress = onboarding.progress
  if (!progress) return null
  const index = progress.steps.findIndex((s) => s.state === 'current')
  const current = progress.steps[index]
  const skipped = progress.steps.filter((s) => s.state === 'skipped')
  const title = `${progress.flow === 'pub' ? 'Cadastro do bar' : 'Onboarding'}${onboarding.stalled ? ' parado' : ''}`
  const sentence = [
    `Passo ${index + 1} de ${progress.steps.length}.`,
    current
      ? `Chegou em ${current.label} em ${formatDate(progress.at).slice(0, 5)} às ${formatTime(progress.at)}${onboarding.stalled ? ' e não voltou' : ''}.`
      : null,
    skipped.length
      ? `Pulou ${skipped.map((s) => s.label.toLowerCase()).join(' e ')}.`
      : null
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <section className="hd-pp-ob" aria-label={title}>
      <h3 className="hd-pp-h3">
        {title}
        <span className="hd-mono hd-pp-faint">
          {index + 1} de {progress.steps.length}
        </span>
      </h3>
      <p className="hd-pp-sub">{sentence}</p>
      <ol>
        {progress.steps.map((step) => (
          <li key={step.key} data-state={step.state}>
            <span className="bar" aria-hidden="true" />
            <span className="lbl">{step.label}</span>
            <span className="st">
              {(step.state === 'current' && onboarding.stalled
                ? 'parou aqui'
                : STATE_LABEL[step.state]) || (
                <span className="hd-sr">por fazer</span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Entrar na pele, a redefinição de senha e o reenvio da confirmação. */
function Acoes({
  account,
  isSelf
}: {
  account: Ficha['account']
  isSelf: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [sent, setSent] = useState<string | null>(null)

  const onSuccess = (what: string) => async (res: { email: string }) => {
    setSent(`${what} pedido para ${res.email}. O e-mail sai em seguida.`)
    await queryClient.invalidateQueries({
      queryKey: trpc.grimorio.list.queryKey()
    })
  }
  const onError = (fallback: string) => (error: unknown) =>
    toast.error(refusalMessage(error, fallback))
  const verification = useMutation(
    trpc.adminUsers.resendVerification.mutationOptions({
      onSuccess: onSuccess('Link de confirmação'),
      onError: onError('Não foi possível reenviar a confirmação.')
    })
  )
  const reset = useMutation(
    trpc.adminUsers.sendPasswordReset.mutationOptions({
      onSuccess: onSuccess('Link de redefinição de senha'),
      onError: onError('Não foi possível mandar a redefinição de senha.')
    })
  )
  const busy = verification.isPending || reset.isPending

  return (
    <section className="hd-pp-acoes" aria-label="Ações">
      <div className="row">
        {isSelf ? null : (
          <EntrarNaPele account={account} className="hd-pp-pele-inline" />
        )}
        <button
          type="button"
          className="hd-btn"
          disabled={busy}
          onClick={() => reset.mutate({ userId: account.id })}
        >
          {reset.isPending ? 'Mandando…' : 'Mandar redefinição de senha'}
        </button>
        {account.emailVerified ? null : (
          <button
            type="button"
            className="hd-btn"
            disabled={busy}
            onClick={() => verification.mutate({ userId: account.id })}
          >
            {verification.isPending ? 'Reenviando…' : 'Reenviar confirmação'}
          </button>
        )}
      </div>
      <p className="hd-pp-sub" role="status">
        {sent ??
          (isSelf
            ? 'É você. Os truques não valem na própria conta.'
            : 'Dentro da pele, uma faixa no topo do app mostra quem você está sendo.')}
      </p>
    </section>
  )
}

function EntrarNaPele({
  account,
  className
}: {
  account: Ficha['account']
  className?: string
}) {
  const [entering, setEntering] = useState(false)
  async function enter() {
    setEntering(true)
    const res = await authClient.admin.impersonateUser({ userId: account.id })
    if (res.error || !res.data) {
      setEntering(false)
      toast.error(
        getUserFacingMessage(res.error, 'Não foi possível entrar na pele.')
      )
      return
    }
    // Recarga inteira: o próximo pedido já leva o cookie da outra conta.
    window.location.href = appHref(
      account.role === 'pub' ? '/admin' : '/dashboard',
      new URL(window.location.href)
    )
  }
  return (
    <button
      type="button"
      className={`hd-btn hd-btn-primary ${className ?? ''}`}
      onClick={enter}
      disabled={entering || account.banned === true}
    >
      {entering ? 'Entrando…' : 'Entrar na pele'}
    </button>
  )
}

function GrimorioDaConta({ userId, meId }: { userId: string; meId: string }) {
  const trpc = useTRPC()
  const grimorio = useQuery({
    ...trpc.grimorio.list.queryOptions({
      targetType: 'user',
      targetId: userId,
      limit: 5
    }),
    staleTime: 30_000,
    meta: { errorToast: false }
  })
  return (
    <section aria-labelledby={`pp-grim-${userId}`}>
      <h3 id={`pp-grim-${userId}`} className="hd-pp-h3">
        No Grimório
      </h3>
      {grimorio.isLoading ? (
        <div className="hd-skeleton" style={{ height: 80, marginTop: 8 }} />
      ) : grimorio.isError ? (
        <div className="hd-pp-error" role="alert">
          <p>Não foi possível ler o Grimório.</p>
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => void grimorio.refetch()}
          >
            Tentar de novo
          </button>
        </div>
      ) : grimorio.data?.entries.length ? (
        <ul className="hd-pp-grim">
          {grimorio.data.entries.map((entry) => (
            <li key={entry.id}>
              <span>{grimorioLine(entry, meId)}</span>
              <span className="hd-mono hd-pp-faint">
                {stamp(entry.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hd-pp-sub" style={{ marginTop: 6 }}>
          Nada do Houdini nesta conta ainda.
        </p>
      )}
    </section>
  )
}

/** Papel e sumir: embaixo no computador, no ⋯ no celular. */
function ContaControles({
  account,
  onSumir
}: {
  account: Ficha['account']
  onSumir: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const role = account.role as Role
  const [nextRole, setNextRole] = useState<Role | null>(null)
  const [busy, setBusy] = useState<null | 'role' | 'voltar'>(null)

  async function refresh() {
    await Promise.all(
      [
        trpc.adminUsers.list.queryKey(),
        trpc.adminUsers.ficha.queryKey({ userId: account.id }),
        trpc.grimorio.list.queryKey()
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
    )
  }

  async function trocarPapel(next: Role) {
    setBusy('role')
    const res = await authClient.admin.setRole({
      userId: account.id,
      // biome-ignore lint/suspicious/noExplicitAny: o plugin admin não tipa roles próprios
      role: next as any
    })
    setBusy(null)
    setNextRole(null)
    if (res.error) {
      toast.error(
        getUserFacingMessage(res.error, 'Não foi possível trocar o papel.')
      )
      return
    }
    toast.success(`${account.name} agora é ${roleLabel(next)}.`)
    await refresh()
  }

  async function trazerDeVolta() {
    setBusy('voltar')
    const res = await authClient.admin.unbanUser({ userId: account.id })
    setBusy(null)
    if (res.error) {
      toast.error(
        getUserFacingMessage(res.error, 'Não foi possível trazer de volta.')
      )
      return
    }
    toast.success(`${account.name} voltou.`)
    await refresh()
  }

  return (
    <div className="hd-pp-controls">
      <div className="hd-pp-papel">
        <span className="hd-pp-faint">Papel</span>
        <fieldset className="hd-seg" aria-label="Papel">
          {ROLES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={(nextRole ?? role) === value}
              disabled={busy !== null}
              onClick={() => setNextRole(value === role ? null : value)}
            >
              {roleLabel(value)}
            </button>
          ))}
        </fieldset>
      </div>
      {account.banned ? (
        <button
          type="button"
          className="hd-btn"
          disabled={busy !== null}
          onClick={trazerDeVolta}
        >
          {busy === 'voltar' ? 'Trazendo…' : 'Trazer de volta'}
        </button>
      ) : (
        <button
          type="button"
          className="hd-btn hd-btn-danger"
          aria-haspopup="dialog"
          disabled={busy !== null}
          onClick={onSumir}
        >
          Sumir com a conta
        </button>
      )}
      {nextRole ? (
        <div
          className="hd-pp-confirm"
          role="alertdialog"
          aria-label="Trocar o papel"
        >
          <p>
            Trocar o papel de {account.name} de {roleLabel(role)} para{' '}
            {roleLabel(nextRole)}? Muda o que a conta vê no próximo acesso.
          </p>
          <div className="row">
            <button
              type="button"
              className="hd-btn hd-btn-ink is-sm"
              disabled={busy !== null}
              onClick={() => trocarPapel(nextRole)}
            >
              {busy === 'role'
                ? 'Trocando…'
                : `Trocar para ${roleLabel(nextRole)}`}
            </button>
            <button
              type="button"
              className="hd-btn is-sm"
              disabled={busy !== null}
              onClick={() => setNextRole(null)}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function PhoneBar({
  account,
  isSelf,
  onMore
}: {
  account: Ficha['account']
  isSelf: boolean
  onMore: () => void
}) {
  return (
    <>
      <div className="hd-pp-mtop">
        <Link to="/houdini/pessoas" className="hd-back">
          <Icon name="prev" size={18} />
          Pessoas
        </Link>
        {isSelf ? null : (
          <button
            type="button"
            className="hd-pp-more"
            aria-haspopup="dialog"
            aria-label={`Mais sobre ${account.name}`}
            onClick={onMore}
          >
            <Icon name="more" size={22} strokeWidth={3} />
          </button>
        )}
      </div>
      {isSelf ? null : (
        <div className="hd-pp-foot">
          <EntrarNaPele account={account} className="is-lg is-block" />
        </div>
      )}
    </>
  )
}

/**
 * `<dialog>` nativo: o fundo, o Esc e o foco preso vêm do navegador. No
 * computador, janela no meio; no celular, folha que sobe do pé.
 */
function Sheet({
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
    const el = ref.current
    if (el && !el.open) el.showModal()
  }, [])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: o Esc do <dialog> já fecha pelo teclado
    <dialog
      ref={ref}
      className="hd-pp-dialog"
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        // Clique no fundo (fora da caixa) fecha.
        if (event.target === event.currentTarget) ref.current?.close()
      }}
    >
      <div className="hd-pp-dlg-body">
        <span className="hd-pp-grab" aria-hidden="true" />
        {children}
      </div>
    </dialog>
  )
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function EmailDialog({
  account,
  onClose
}: {
  account: Ficha['account']
  onClose: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const errorId = useId()
  const [email, setEmail] = useState('')
  const [confirm, setConfirm] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const first = account.name.split(' ')[0] ?? account.name
  const next = email.trim().toLowerCase()
  const valid = EMAIL_RE.test(next) && next !== account.email.toLowerCase()

  const change = useMutation(
    trpc.adminUsers.changeEmail.mutationOptions({
      onSuccess: async (res) => {
        if (res.notified) {
          toast.success(
            `E-mail trocado para ${res.email}. O aviso foi para ${res.previous}.`
          )
        } else {
          toast.warning(
            `E-mail trocado para ${res.email}, mas o aviso para ${res.previous} não saiu.`
          )
        }
        await Promise.all(
          [
            trpc.adminUsers.list.queryKey(),
            trpc.adminUsers.ficha.queryKey({ userId: account.id }),
            trpc.grimorio.list.queryKey()
          ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
        )
        onClose()
      },
      onError: (err) =>
        setError(refusalMessage(err, 'Não foi possível trocar o e-mail.'))
    })
  )

  return (
    <Sheet label={`Trocar o e-mail de ${account.name}`} onClose={onClose}>
      <form
        method="post"
        className="hd-pp-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid || change.isPending) return
          change.mutate({
            userId: account.id,
            email: next,
            requireConfirmation: confirm
          })
        }}
      >
        <h2 className="hd-pp-dlg-title">
          Trocar o e-mail de <span className="is-wide">{account.name}</span>
          <span className="is-narrow">{first}</span>
        </h2>
        <p className="hd-pp-sub">
          Hoje: <span className="hd-mono hd-pp-ink">{account.email}</span>
        </p>
        <label className="hd-pp-field">
          <span>Novo e-mail</span>
          <input
            type="email"
            inputMode="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="done"
            className="hd-input"
            value={email}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setEmail(event.target.value)
              setError(null)
            }}
          />
        </label>
        {error ? (
          <p id={errorId} className="hd-pp-err">
            {error}
          </p>
        ) : null}
        <label className="hd-pp-check">
          <input
            type="checkbox"
            checked={confirm}
            onChange={(event) => setConfirm(event.target.checked)}
          />
          <span>
            Pedir confirmação no novo e-mail
            <span className="hd-pp-faint">
              {confirm
                ? 'Até confirmar, a conta entra com o novo e-mail mas fica como não confirmada.'
                : 'A conta fica confirmada com o novo e-mail, sem link.'}
            </span>
          </span>
        </label>
        <p className="hd-pp-sub">
          O e-mail antigo recebe um aviso da troca. As sessões continuam. Fica
          no Grimório com o seu nome.
        </p>
        {account.role === 'pub' ? (
          <p className="hd-pp-sub">
            Conta de bar: o cliente no Stripe também passa a usar o novo e-mail,
            se a nota não tiver um próprio.
          </p>
        ) : null}
        <div className="hd-pp-dlg-actions">
          <button
            type="button"
            className="hd-btn is-wide-only"
            onClick={onClose}
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="hd-btn hd-btn-ink"
            disabled={!valid || change.isPending}
          >
            {change.isPending ? 'Trocando…' : 'Trocar e-mail'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}

function SumirDialog({
  account,
  onClose
}: {
  account: Ficha['account']
  onClose: () => void
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const first = account.name.split(' ')[0] ?? account.name

  async function sumir() {
    setBusy(true)
    const res = await authClient.admin.banUser({
      userId: account.id,
      banReason: reason.trim() || undefined
    })
    setBusy(false)
    if (res.error) {
      toast.error(
        getUserFacingMessage(res.error, 'Não foi possível sumir com a conta.')
      )
      return
    }
    toast.success(`${account.name} sumiu.`)
    await Promise.all(
      [
        trpc.adminUsers.list.queryKey(),
        trpc.adminUsers.ficha.queryKey({ userId: account.id }),
        trpc.grimorio.list.queryKey()
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
    )
    onClose()
  }

  return (
    <Sheet label={`Sumir com a conta de ${account.name}`} onClose={onClose}>
      <div className="hd-pp-form">
        <h2 className="hd-pp-dlg-title">Sumir com a conta de {first}?</h2>
        <p className="hd-pp-sub">
          As sessões caem na hora e a conta não entra mais. Dá para trazer de
          volta depois.
        </p>
        <label className="hd-pp-field">
          <span>Motivo</span>
          <textarea
            className="hd-input hd-textarea"
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <p className="hd-pp-sub">Fica no Grimório com o seu nome e o motivo.</p>
        <div className="hd-pp-dlg-actions is-split">
          <button type="button" className="hd-btn" onClick={onClose}>
            Cancelar
          </button>
          <HoldButton
            label="Segure para sumir"
            busyLabel="Sumindo…"
            busy={busy}
            onConfirm={sumir}
          />
        </div>
      </div>
    </Sheet>
  )
}
