import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Foto } from '@/components/foto'
import { useTurnstile } from '@/components/turnstile'
import { authClient } from '@/lib/auth-client'
import { PENDING_VERIFICATION_KEY } from '@/lib/pending-verification'
import {
  createTwoFactorChallenge,
  TWO_FACTOR_CHALLENGE_KEY
} from '@/lib/two-factor-challenge'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { withCallbackUrl } from '@/utils/callback-url'
import { type Acao, acaoPulaOnboarding, comAcao, guardarAcao } from './acao'
import { Ic, type IconName } from './icones'

/*
 * A folha de entrar do protótipo (`.sheet`): pede login no lugar da ação que
 * grava e guarda o contexto (o bar, o jogo). Entrando por aqui, a ação sai
 * logo depois, sem trocar de página; cadastro, 2FA e onboarding levam a ação
 * na URL (`acao.ts`).
 */

export type TipoPedido = 'vou' | 'fav' | 'lembrar' | 'area' | 'app' | 'entrar'

export type Pedido = {
  tipo: TipoPedido
  acao?: Acao
  contexto?: {
    foto?: string | null
    hora?: string
    titulo: string
    sub: string
  }
}

const TITULO: Record<TipoPedido, string> = {
  vou: 'Entre para marcar presença',
  fav: 'Entre para salvar este bar',
  lembrar: 'Entre para receber o lembrete',
  area: 'Entre para ligar o aviso',
  app: 'Entre para saber quando o app chegar',
  entrar: 'Entre na Onside'
}
const BOTAO: Record<TipoPedido, string> = {
  vou: 'Entrar e marcar presença',
  fav: 'Entrar e salvar',
  lembrar: 'Entrar e me lembrar',
  area: 'Entrar e ligar o aviso',
  app: 'Entrar e me avisar',
  entrar: 'Entrar'
}
const ICONES: IconName[] = ['ticket', 'people', 'star']
const ICONES_AREA: IconName[] = ['mail', 'check', 'close']
const PORQUE: Record<TipoPedido, [string, string][]> = {
  vou: [
    ['Código do balcão', 'Nos bares Elite, libera a oferta da casa.'],
    [
      'Seus amigos veem que você vai',
      'Só quem é seu amigo, e só se você deixar.'
    ],
    ['Sua avaliação vale', 'Depois de assistir, você diz se voltaria.']
  ],
  fav: [
    ['Seus bares num lugar só', 'Veja a semana dos bares salvos.'],
    ['Aviso quando passar seu time', 'Num bar que você salvou, perto de você.'],
    ['Funciona no web e no app', 'A mesma conta nos dois.']
  ],
  lembrar: [
    ['Aviso 3 h antes', 'Com os bares que vão passar.'],
    ['Sem perder o horário', 'Você escolhe o bar na hora.'],
    ['Funciona no web e no app', 'A mesma conta nos dois.']
  ],
  area: [
    ['Um e-mail quando tiver jogo', 'Quando um bar por perto publicar.'],
    ['Só uma vez', 'Depois do e-mail, o aviso desliga sozinho.'],
    ['Desliga quando quiser', 'Aqui mesmo, no Explorar.']
  ],
  app: [
    ['Um e-mail só', 'No dia em que o app sair, para o e-mail da conta.'],
    ['A mesma conta', 'Tudo o que você fez aqui continua no app.'],
    ['Sai quando quiser', 'Um toque em "Não quero mais".']
  ],
  entrar: [
    ['Vou assistir aqui', 'Marque presença e pegue o código do balcão.'],
    ['Bares salvos', 'A semana dos seus bares.'],
    ['Minha agenda', 'O que vem por aí e o que você já viu.']
  ]
}

type Props = {
  pedido: Pedido | null
  onFechar: () => void
  /** Entrou como torcedor: a casca conclui a ação (`nova`: sem onboarding). */
  onEntrou: (acao: Acao | undefined, nova: boolean) => Promise<void>
}

export function FolhaEntrar({ pedido, onFechar, onEntrou }: Props) {
  const aberta = pedido !== null
  const navigate = useNavigate()
  const { href } = useLocation()
  const captcha = useTurnstile()
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const folhaRef = useRef<HTMLElement>(null)
  const [ultimo, setUltimo] = useState<Pedido | null>(null)
  if (pedido && pedido !== ultimo) setUltimo(pedido)
  // Fechando, a folha desliza com o conteúdo de antes.
  const mostrado = pedido ?? ultimo
  const tipo = mostrado?.tipo ?? 'entrar'
  const destino = comAcao(href, mostrado?.acao)
  const area = mostrado?.acao?.tipo === 'area' ? mostrado.acao : null

  // A volta do cadastro, do e-mail e do 2FA só conclui a ação guardada aqui.
  const acaoPedida = pedido?.acao
  useEffect(() => {
    if (acaoPedida) guardarAcao(acaoPedida)
  }, [acaoPedida])

  useEffect(() => {
    if (!aberta) return
    const voltar = document.activeElement as HTMLElement | null
    // Foca o e-mail quando a folha termina de entrar, mas não tira quem já
    // está num campo dela: digitar a senha rápido ia parar no e-mail.
    const foco = setTimeout(() => {
      if (!folhaRef.current?.contains(document.activeElement))
        emailRef.current?.focus()
    }, 300)
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && onFechar()
    document.addEventListener('keydown', tecla)
    return () => {
      clearTimeout(foco)
      document.removeEventListener('keydown', tecla)
      voltar?.focus()
    }
  }, [aberta, onFechar])

  const entrar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !senha) {
      setErro('Informe e-mail e senha.')
      return
    }
    setErro(null)
    setEnviando(true)
    if (!(await captcha.ready())) {
      setEnviando(false)
      return
    }
    const { data, error } = await authClient.signIn.email({
      email: email.trim(),
      password: senha,
      fetchOptions: captcha.fetchOptions
    })
    captcha.reset()
    if (error?.code === 'EMAIL_NOT_VERIFIED') {
      setEnviando(false)
      sessionStorage.setItem(
        PENDING_VERIFICATION_KEY,
        JSON.stringify({ email: email.trim() })
      )
      await navigate({ to: withCallbackUrl('/verify-email', destino) })
      return
    }
    if (error) {
      setEnviando(false)
      setErro(
        getUserFacingMessage(
          error,
          'Não foi possível entrar. Tente novamente.',
          'credentials'
        )
      )
      return
    }
    if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
      sessionStorage.setItem(
        TWO_FACTOR_CHALLENGE_KEY,
        JSON.stringify(createTwoFactorChallenge(destino))
      )
      await navigate({ to: '/two-factor' })
      return
    }
    const user = data && 'user' in data ? data.user : null
    const papel = (user as { role?: string } | null)?.role
    const pronto = (user as { onboardingCompleted?: boolean } | null)
      ?.onboardingCompleted
    setSenha('')
    setEnviando(false)
    onFechar()
    // Bar e admin seguem para a casa deles. Torcedor sem onboarding conclui
    // a ação e escolhe as preferências depois (`destinoContaNova`); sem ação,
    // ou com a do app, passa pelo onboarding e volta com ela.
    const nova = papel === 'fan' && pronto === false
    if (nova && !acaoPulaOnboarding(destino)) {
      await navigate({ to: withCallbackUrl('/onboarding/fan', destino) })
      return
    }
    await onEntrou(papel === 'fan' ? mostrado?.acao : undefined, nova)
  }

  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={onFechar} />
      <aside
        ref={folhaRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sh-t"
        aria-hidden={!aberta}
        inert={!aberta}
      >
        <button
          className="btn b-ghost ic x"
          type="button"
          aria-label="Fechar"
          onClick={onFechar}
        >
          <Ic n="close" s={18} />
        </button>
        <h2 id="sh-t">{TITULO[tipo]}</h2>
        {mostrado?.contexto ? (
          <div className="ctx">
            {mostrado.contexto.hora ? (
              <span className="ctx-h">{mostrado.contexto.hora}</span>
            ) : (
              <Foto
                src={mostrado.contexto.foto ?? undefined}
                alt=""
                fallback={
                  <span className="ctx-h">
                    <Ic n="beer" s={26} />
                  </span>
                }
              />
            )}
            <span>
              <b>{mostrado.contexto.titulo}</b>
              <span>{mostrado.contexto.sub}</span>
            </span>
          </div>
        ) : null}
        <ul className="why">
          {PORQUE[tipo].map(([titulo, texto], i) => (
            <li key={titulo}>
              <i>
                <Ic n={(area ? ICONES_AREA : ICONES)[i] ?? 'star'} s={20} />
              </i>
              <span>
                <b>{titulo}</b>
                <span>
                  {area && i === 0
                    ? `Quando um bar até ${area.raio} km publicar.`
                    : texto}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <form method="post" className="form" noValidate onSubmit={entrar}>
          <label htmlFor="sh-e">
            E-mail
            <input
              ref={emailRef}
              id="sh-e"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              placeholder="voce@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label htmlFor="sh-p">
            Senha
            <input
              id="sh-p"
              enterKeyHint="go"
              type="password"
              autoComplete="current-password"
              required
              placeholder="Sua senha"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
            />
          </label>
          {erro ? (
            <p className="sh-err" role="alert">
              {erro}
            </p>
          ) : null}
          <button className="btn b-acid" type="submit" disabled={enviando}>
            {enviando ? 'Entrando…' : BOTAO[tipo]}
          </button>
          {/* A folha fica montada em toda tela do torcedor: o Turnstile só
              carrega depois de ela abrir a primeira vez (WEB-566). O envio
              espera o token (`captcha.ready()`), então abrir e enviar rápido
              continua valendo. */}
          {mostrado ? captcha.widget : null}
        </form>
        <p className="alt">
          Primeira vez?{' '}
          <Link to="/signup" search={{ callbackUrl: destino }}>
            Criar conta grátis
          </Link>
          {' · '}
          <Link to="/forgot-password">Esqueci a senha</Link>
        </p>
        <p className="alt" style={{ marginTop: 6 }}>
          Ver bares e o que passa continua aberto, sem conta.
        </p>
      </aside>
    </>
  )
}
