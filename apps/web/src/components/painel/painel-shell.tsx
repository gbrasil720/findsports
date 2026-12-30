import { PortalProvider } from '@findsports_oficial/ui/components/portal'
import { Link } from '@tanstack/react-router'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react'
import { useMySubscription } from '@/components/admin/admin-queries'
import type {
  AnalyticsDateRange,
  AnalyticsPeriodPreset
} from '@/components/admin/analytics-period'
import { FeedbackDialog } from '@/components/app/feedback-dialog'
import { ThemeSwitch } from '@/components/landing/v3/theme-switch'
import { useSession } from '@/hooks/use-session'
import { useSignOut } from '@/hooks/use-sign-out'
import { getTrialNotice } from '@/lib/plan-catalog'
import { Desce, Icone, Mais } from './pecas'
import { ValidarCodigo } from './validar-codigo'

/*
 * A casca do painel do bar (design aprovado em 29/12/2026): em cima o nome do
 * bar, que abre o menu, as quatro telas e "Novo jogo"; no celular as telas
 * descem para o pé. CSS em `casca.css`, preso a `.pn3`.
 */

type PainelState = {
  analyticsRange: AnalyticsDateRange
  setAnalyticsRange: (range: AnalyticsDateRange) => void
  analyticsPreset: AnalyticsPeriodPreset
  setAnalyticsPreset: (preset: AnalyticsPeriodPreset) => void
  /** Elite, ou código em aberto de quem perdeu o Elite (WEB-341). */
  showsGoing: boolean
  /** Plano e códigos em aberto já responderam: `showsGoing` é definitivo. */
  goingKnown: boolean
  elite: boolean
  /** Abre a caixa "Validar código" da casca. */
  openValidation: () => void
  /** Abre a folha "Novo jogo" da casca. */
  novoJogo: () => void
}

export const PainelContext = createContext<PainelState | null>(null)

export function usePainel(): PainelState {
  const state = useContext(PainelContext)
  if (!state) throw new Error('usePainel fora do layout /admin')
  return state
}

/**
 * Interruptor do painel (protótipo `.tg`): botão com `role="switch"`. Quem
 * chama grava; `ocupado` trava o toque enquanto o servidor responde.
 */
export function Interruptor({
  ligado,
  onChange,
  rotulo,
  disabled
}: {
  ligado: boolean
  onChange: (ligado: boolean) => void
  rotulo: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      className="pn-tg"
      aria-checked={ligado}
      aria-label={rotulo}
      disabled={disabled}
      onClick={() => onChange(!ligado)}
    />
  )
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '·'
  )
}

const ABAS = [
  ['/admin', 'Hoje'],
  ['/admin/jogos', 'Jogos'],
  ['/admin/desempenho', 'Desempenho'],
  ['/admin/meu-espaco', 'Meu espaço']
] as const

export function PainelShell({
  bar,
  validating,
  onCloseValidation,
  children
}: {
  bar: { id: string; name: string } | undefined
  validating: boolean
  onCloseValidation: () => void
  children: ReactNode
}) {
  const { novoJogo } = usePainel()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const feedbackReturn = useRef<HTMLElement | null>(null)
  // Diálogos das telas antigas abrem aqui, dentro de `.onside-app`, com os
  // estilos delas (o `ProductFrame` fazia isso).
  const portal = useRef<HTMLDivElement>(null)

  return (
    <PortalProvider container={portal}>
      <div className="pn3">
        <a className="pn-skip" href="#painel-main">
          Ir para o conteúdo
        </a>
        <header className="pm-topo">
          <MenuDaCasa
            bar={bar}
            onFeedback={(from) => {
              feedbackReturn.current = from
              setFeedbackOpen(true)
            }}
          />
          {/* No celular a mesma barra desce para o pé da tela (CSS). */}
          <nav className="pm-abas" aria-label="Seções do painel">
            {ABAS.map(([to, nome]) => (
              <Link
                key={to}
                to={to}
                activeOptions={{ exact: true, includeSearch: false }}
              >
                {nome}
              </Link>
            ))}
          </nav>
          <button type="button" className="pm-novo" onClick={novoJogo}>
            <Mais size={19} />
            Novo jogo
          </button>
        </header>
        <main id="painel-main" className="pn-main">
          {children}
        </main>
        <ValidarCodigo open={validating} onClose={onCloseValidation} />
        <FeedbackDialog
          open={feedbackOpen}
          onClose={() => setFeedbackOpen(false)}
          returnFocus={feedbackReturn}
        />
        <div ref={portal} className="onside-app pn-portal" />
      </div>
    </PortalProvider>
  )
}

/**
 * O nome do bar abre o que não é do dia a dia: o balcão, o plano, as
 * configurações, o tema e a conta. Um painel simples em vez do menu do Radix:
 * a troca de tema é um grupo de rádios, que num `role="menu"` não teria setas
 * nem leitor de tela certos.
 */
function MenuDaCasa({
  bar,
  onFeedback
}: {
  bar: { id: string; name: string } | undefined
  onFeedback: (from: HTMLElement | null) => void
}) {
  const { showsGoing, openValidation } = usePainel()
  const session = useSession()
  const signOut = useSignOut()
  // Só a parte da data: "Teste grátis até 5 de fevereiro de 2027".
  const teste = getTrialNotice(useMySubscription().data)?.split(' · ')[0]
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const fechar = () => setOpen(false)
  const nome = bar?.name || 'Seu bar'

  return (
    <div className="pm-casa" ref={root}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={`${nome}: conta, plano e configurações`}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{nome}</span>
        <Desce />
      </button>
      {open ? (
        <nav className="pm-menu" aria-label="Conta">
          {showsGoing ? (
            <>
              <Link to="/admin/quem-vai" onClick={fechar}>
                <Icone nome="pessoas" />
                Quem vai
              </Link>
              <button
                type="button"
                onClick={() => {
                  fechar()
                  openValidation()
                }}
              >
                <Icone nome="codigo" />
                Validar código
              </button>
            </>
          ) : null}
          <Link to="/admin/billing" onClick={fechar}>
            <Icone nome="plano" />
            <span>
              Plano e cobrança
              {teste ? <small>{teste}</small> : null}
            </span>
          </Link>
          <Link to="/admin/configuracoes" onClick={fechar}>
            <Icone nome="ajustes" />
            Configurações
          </Link>
          {bar ? (
            <Link to="/pub/$pubId" params={{ pubId: bar.id }} onClick={fechar}>
              <Icone nome="olho" />
              Ver minha página
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => {
              fechar()
              onFeedback(trigger.current)
            }}
          >
            <Icone nome="balao" />
            Enviar feedback
          </button>
          {session?.user?.role === 'admin' ? (
            <Link to="/houdini" onClick={fechar}>
              <Icone nome="olho" />
              Houdini
            </Link>
          ) : null}
          <div className="pm-menu-tema">
            <div className="lp3 pn-lp3">
              <ThemeSwitch variant="nav" />
            </div>
          </div>
          <button type="button" onClick={() => void signOut()}>
            <Icone nome="sair" />
            <span>
              Sair
              <small>{session?.user?.email}</small>
            </span>
          </button>
        </nav>
      ) : null}
    </div>
  )
}
