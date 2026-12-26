import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState
} from 'react'
import { FeedbackDialog } from '@/components/app/feedback-dialog'
import { clock, dayLabel } from '@/components/bar-page/bar-page-model'
import { useSession } from '@/hooks/use-session'
import { useSignOut } from '@/hooks/use-sign-out'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import {
  type Acao,
  AVISO_LINK,
  CONQUISTA_JULES,
  destinoContaNova,
  esquecerAcao,
  lerAcao,
  perguntaConfirmar,
  semAcao,
  tomarAcaoPendente
} from './acao'
import {
  avisarNaProxima,
  avisosPendentes,
  limparAvisosPendentes
} from './avisos'
import { FolhaEntrar, type Pedido } from './entrar'
import { Ic, type IconName } from './icones'

/*
 * A casca do web do torcedor (WEB-501, protótipo
 * `docs/design/redesign-2026-11/torcedor`): o cabeçalho com a busca e a conta,
 * as abas de baixo no celular, o aviso (`.toast`) e a folha de entrar. Ver é
 * aberto; o que grava passa por `pedirLogin`, que conclui a ação depois de
 * entrar (`acao.ts`).
 */

export type Aba =
  | 'explorar'
  | 'meus-jogos'
  | 'pra-voce'
  | 'seus-bares'
  | 'perfil'
  | 'preferencias'

type Torcedor = {
  /** Sessão de torcedor (o resto não grava nada de torcedor). */
  fan: boolean
  logado: boolean
  avisar: (texto: string) => void
  /** Há aviso à vista ou na fila (o card da conta nova espera por ele). */
  avisando: boolean
  /** Sem sessão de torcedor abre a folha; com, conclui na hora. */
  agir: (pedido: Pedido & { acao: Acao }) => void
  pedirLogin: (pedido: Pedido) => void
}

const TorcedorContext = createContext<Torcedor | null>(null)

export function useTorcedor(): Torcedor {
  const valor = useContext(TorcedorContext)
  if (!valor) throw new Error('useTorcedor fora da TorcedorShell')
  return valor
}

/** O endereço desta tela, sem a `acao`. */
const aqui = () => semAcao(window.location.pathname + window.location.search)

function iniciais(nome: string) {
  return (
    nome
      .split(/\s+/)
      .filter(Boolean)
      .map((parte) => parte[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '…'
  )
}

/**
 * Conclui uma ação que pedia conta: marcar presença, salvar o bar. `nova`:
 * conta sem onboarding, que vai à tela da ação com o card da conta nova
 * (`destinoContaNova`) e escolhe as preferências depois. `volta`: onde ela
 * estava, para a ação que não tem tela.
 */
function useAcoes(avisar: (texto: string) => void) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const marcar = useMutation(trpc.attendance.set.mutationOptions())
  const salvar = useMutation(trpc.pubs.favorite.mutationOptions())
  const lembrar = useMutation(trpc.recommendations.remind.mutationOptions())
  const avisarApp = useMutation(trpc.appWaitlist.join.mutationOptions())
  const avisarArea = useMutation(trpc.areaAlerts.turnOn.mutationOptions())
  const acharJules = useMutation(trpc.achievements.findJules.mutationOptions())

  return useCallback(
    async (acao: Acao, nova = false, volta = aqui()) => {
      const irPara = async (texto: string, to: string) => {
        const mesmaRota =
          new URL(to, 'http://local').pathname === window.location.pathname
        if (mesmaRota) avisar(texto)
        else avisarNaProxima(texto)
        await navigate({ to })
      }
      // A ação roda logo que a tela monta, junto com as leituras dela (os
      // favoritos, os meus jogos). Uma leitura que saiu antes da gravação volta
      // com o dado velho depois da invalidação e fica como novo por 60 s: Seus
      // bares abria com "Nenhum bar salvo". Cancelar antes de invalidar descarta
      // essa resposta, e a próxima tela busca de novo.
      const recarregar = async () => {
        await queryClient.cancelQueries()
        await queryClient.invalidateQueries()
      }
      try {
        if (acao.tipo === 'app') {
          const { email } = await avisarApp.mutateAsync()
          await queryClient.invalidateQueries(
            trpc.appWaitlist.status.queryFilter()
          )
          avisar(`Combinado. Avisamos ${email} no dia em que o app sair.`)
          // Pelo easter egg do Explorar: a conquista secreta vai junto.
          if (acao.jules) {
            const { isNew } = await acharJules
              .mutateAsync({ via: 'web' })
              .catch(() => ({ isNew: false }))
            if (isNew) avisar(CONQUISTA_JULES)
          }
          return
        }
        if (acao.tipo === 'vou') {
          const feito = await marcar.mutateAsync({
            eventId: acao.id,
            attending: true
          })
          await recarregar()
          const comCodigo = Boolean(feito.code)
          if (nova)
            return irPara(
              comCodigo
                ? 'Pronto: você vai assistir aqui. Este é o seu código.'
                : 'Pronto: você vai assistir aqui.',
              destinoContaNova(acao, comCodigo)
            )
          if (comCodigo)
            return irPara(
              'Pronto: você vai assistir aqui. Este é o seu código.',
              `/dashboard/codigo/${acao.id}`
            )
          avisar('Pronto: você vai assistir aqui. Faça check-in quando chegar.')
          return
        }
        if (acao.tipo === 'fav') {
          await salvar.mutateAsync({ barId: acao.id })
          await recarregar()
          if (nova)
            return irPara('Bar salvo em Seus bares.', destinoContaNova(acao))
          avisar('Bar salvo em Seus bares.')
          return
        }
        if (acao.tipo === 'area') {
          const ligado = await avisarArea.mutateAsync({
            latitude: acao.lat,
            longitude: acao.lng,
            radiusKm: acao.raio
          })
          const meu = trpc.areaAlerts.mine.queryKey()
          await queryClient.cancelQueries({ queryKey: meu })
          queryClient.setQueryData(meu, ligado)
          if (nova)
            return irPara('Aviso ligado.', destinoContaNova(acao, false, volta))
          avisar('Aviso ligado.')
          return
        }
        // O "Me lembrar 3 h antes" do app (`beforeMinutes: 180`).
        await lembrar.mutateAsync({
          eventId: acao.id,
          on: true,
          beforeMinutes: 180
        })
        const lembrete =
          'Lembrete salvo: 3 h antes de começar, em Avisos no app.'
        if (nova) return irPara(lembrete, destinoContaNova(acao))
        avisar(lembrete)
      } catch (error) {
        avisar(
          getUserFacingMessage(
            error,
            acao.tipo === 'area'
              ? 'Não deu para ligar o aviso. Tente de novo.'
              : 'Não deu para concluir. Tente de novo.'
          )
        )
      }
    },
    [
      avisar,
      marcar,
      salvar,
      lembrar,
      avisarApp,
      avisarArea,
      acharJules,
      navigate,
      queryClient,
      trpc
    ]
  )
}

const ICONE_CONFIRMAR: Record<Acao['tipo'], IconName> = {
  vou: 'ticket',
  fav: 'heart',
  lembrar: 'bell',
  area: 'bell',
  app: 'bell'
}

const ABAS: [Aba, string, IconName, string][] = [
  ['explorar', 'Bares', 'map', '/dashboard'],
  ['meus-jogos', 'Minha agenda', 'ticket', '/dashboard/games'],
  ['pra-voce', 'Pra você', 'sparkle', '/dashboard/pra-voce'],
  ['perfil', 'Você', 'you', '/dashboard/profile']
]

type Props = {
  aba: Aba
  children: ReactNode
  /** O campo de busca do cabeçalho; só o Explorar o usa. */
  busca?: { valor: string; onMudar: (valor: string) => void }
  /** Ex.: "Vila Madalena, SP", ao lado da busca. */
  onde?: ReactNode
  /** Sem as abas de baixo do celular (as preferências da conta nova). */
  semAbas?: boolean
}

export function TorcedorShell({ aba, children, busca, onde, semAbas }: Props) {
  const session = useSession()
  const router = useRouter()
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const signOut = useSignOut()
  const logado = Boolean(session?.user)
  const fan = session?.user.role === 'fan'
  const admin = session?.user.role === 'admin'
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [menu, setMenu] = useState(false)
  const [feedback, setFeedback] = useState(false)
  const menuBotao = useRef<HTMLButtonElement>(null)

  // Avisos em fila, um por vez: o próximo entra quando o de antes sai. O da
  // tela de antes (`avisarNaProxima`) já nasce na fila, para o card da conta
  // nova saber, desde o primeiro desenho, que tem de esperar.
  const [fila, setFila] = useState<string[]>(avisosPendentes)
  const [fase, setFase] = useState<'entra' | 'sai' | null>(null)
  useEffect(() => limparAvisosPendentes(), [])
  const avisar = useCallback(
    (texto: string) => setFila((atual) => [...atual, texto]),
    []
  )
  useEffect(() => {
    if (fase === null) {
      if (fila.length) setFase('entra')
      return
    }
    // 3,6 s à vista; 0,45 s é a saída do `.toast` (torcedor.css).
    const fim = setTimeout(
      () => {
        if (fase === 'entra') return setFase('sai')
        setFila((atual) => atual.slice(1))
        setFase(null)
      },
      fase === 'entra' ? 3600 : 450
    )
    return () => clearTimeout(fim)
  }, [fase, fila.length])

  const concluir = useAcoes(avisar)
  // Conta sem onboarding: a ação primeiro, as preferências depois.
  const nova = fan && session?.user.onboardingCompleted === false

  // A ação que voltou do cadastro, do 2FA ou do onboarding na URL. Só sai
  // sozinha se foi guardada aqui ao abrir a folha; senão, o cartão pergunta.
  const [confirmar, setConfirmar] = useState<Acao | null>(null)
  const feita = useRef(false)
  useEffect(() => {
    if (!fan || feita.current) return
    const acao = lerAcao(
      new URLSearchParams(window.location.search).get('acao')
    )
    if (!acao) return
    feita.current = true
    if (!tomarAcaoPendente(acao)) {
      // A `acao` fica na URL até a resposta: sem ela a guarda manda a conta
      // nova ao onboarding (`contaNovaPodeVer`).
      setConfirmar(acao)
      return
    }
    window.history.replaceState(
      window.history.state,
      '',
      semAcao(
        window.location.pathname + window.location.search + window.location.hash
      )
    )
    void concluir(acao, nova)
  }, [fan, nova, concluir])

  const responder = useCallback(
    (sim: boolean) => {
      const acao = confirmar
      setConfirmar(null)
      window.history.replaceState(
        window.history.state,
        '',
        semAcao(
          window.location.pathname +
            window.location.search +
            window.location.hash
        )
      )
      if (sim && acao) void concluir(acao, nova)
    },
    [confirmar, concluir, nova]
  )

  const agir = useCallback(
    (p: Pedido & { acao: Acao }) => {
      if (fan) void concluir(p.acao, nova)
      else if (logado)
        avisar(
          'Só conta de torcedor marca presença, salva bares e liga avisos.'
        )
      else setPedido(p)
    },
    [fan, nova, logado, concluir, avisar]
  )
  const fechar = useCallback(() => setPedido(null), [])

  const meus = useQuery({
    ...trpc.attendance.mine.queryOptions(),
    enabled: fan,
    meta: { errorToast: false }
  })
  const proximos = meus.data?.filter((jogo) => !jogo.ended).length ?? 0

  useEffect(() => {
    if (!menu) return
    const fora = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.menuw')) setMenu(false)
    }
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(false)
        menuBotao.current?.focus()
      }
    }
    document.addEventListener('click', fora)
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('click', fora)
      document.removeEventListener('keydown', tecla)
    }
  }, [menu])

  const nome = session?.user.name ?? ''
  const valor: Torcedor = {
    fan,
    logado,
    avisar,
    avisando: fila.length > 0,
    agir,
    pedirLogin: setPedido
  }

  return (
    <TorcedorContext.Provider value={valor}>
      <div
        className={`tc${logado ? ' logged' : ''}${pedido ? ' open' : ''}`}
        data-aba={aba}
      >
        <header className="hdr">
          <div className="top-in">
            <Link className="logo" to="/dashboard" aria-label="Onside, início">
              <svg
                width="28"
                height="28"
                viewBox="0 0 30 30"
                aria-hidden="true"
              >
                <circle
                  cx="14"
                  cy="14"
                  r="10.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4.2"
                />
                <circle cx="22.4" cy="22.6" r="4.6" fill="#e8320c" />
              </svg>
              <b>
                ONSIDE
                <i />
              </b>
            </Link>
            {busca ? (
              <label className="q">
                <Ic n="search" s={21} />
                <span className="sr">Buscar</span>
                <input
                  type="search"
                  placeholder="Time, bar ou bairro"
                  enterKeyHint="search"
                  autoComplete="off"
                  value={busca.valor}
                  onChange={(e) => busca.onMudar(e.target.value)}
                />
              </label>
            ) : null}
            {onde ? <span className="where">{onde}</span> : null}
            <span className="sp" />
            <nav aria-label="Conta">
              {logado ? null : (
                <>
                  <Link className="lnk" to="/">
                    Para bares
                  </Link>
                  <button
                    className="btn b-acid sm"
                    type="button"
                    onClick={() => setPedido({ tipo: 'entrar' })}
                  >
                    Entrar
                  </button>
                </>
              )}
              {logado ? (
                <span className="acct">
                  {fan ? (
                    <>
                      <Link
                        to="/dashboard/games"
                        className={aba === 'meus-jogos' ? 'cur' : undefined}
                      >
                        Minha agenda
                        {proximos ? (
                          <span className="n">{proximos}</span>
                        ) : null}
                      </Link>
                      <Link
                        to="/dashboard/pra-voce"
                        className={aba === 'pra-voce' ? 'cur' : undefined}
                      >
                        Pra você
                      </Link>
                      <Link
                        to="/dashboard/seus-bares"
                        className={aba === 'seus-bares' ? 'cur' : undefined}
                      >
                        Seus bares
                      </Link>
                    </>
                  ) : null}
                  <span className="menuw">
                    <button
                      ref={menuBotao}
                      className="ava"
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={menu}
                      aria-label={
                        nome ? `Menu da conta de ${nome}` : 'Menu da conta'
                      }
                      onClick={() => setMenu((aberto) => !aberto)}
                    >
                      {session?.user.image ? (
                        <img src={session.user.image} alt="" />
                      ) : (
                        iniciais(nome)
                      )}
                    </button>
                    <div
                      className={`umenu${menu ? ' on' : ''}`}
                      role="menu"
                      aria-label="Conta"
                    >
                      {fan ? (
                        <>
                          <MenuLink to="/dashboard/profile" icone="you">
                            Perfil
                          </MenuLink>
                          <MenuLink to="/dashboard/pra-voce" icone="sparkle">
                            Bares pra você
                          </MenuLink>
                          <MenuLink to="/dashboard/games" icone="ticket">
                            Minha agenda
                          </MenuLink>
                          <MenuLink to="/dashboard/seus-bares" icone="heart">
                            Seus bares
                          </MenuLink>
                          <MenuLink to="/dashboard/preferencias" icone="gear">
                            Preferências
                          </MenuLink>
                        </>
                      ) : null}
                      {admin ? (
                        <MenuLink to="/houdini" icone="shield">
                          Houdini
                        </MenuLink>
                      ) : null}
                      <Link role="menuitem" to="/" search={{ public: '1' }}>
                        <Ic n="map" s={19} />
                        Ver a landing
                      </Link>
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setMenu(false)
                          setFeedback(true)
                        }}
                      >
                        <Ic n="mail" s={19} />
                        Enviar feedback
                      </button>
                      <div className="sep" />
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setMenu(false)
                          void signOut()
                        }}
                      >
                        <Ic n="close" s={19} />
                        Sair
                      </button>
                    </div>
                  </span>
                </span>
              ) : null}
            </nav>
          </div>
        </header>

        <main id="main-content">{children}</main>

        {fan && !semAbas ? (
          <nav className="ftab" aria-label="Sua conta">
            {ABAS.map(([id, rotulo, icone, para]) => (
              <Link
                key={id}
                to={para}
                className={
                  aba === id ||
                  (id === 'perfil' &&
                    (aba === 'seus-bares' || aba === 'preferencias'))
                    ? 'on'
                    : undefined
                }
              >
                <Ic n={icone} s={22} />
                {rotulo}
              </Link>
            ))}
          </nav>
        ) : null}

        <FolhaEntrar
          pedido={pedido}
          onFechar={fechar}
          onEntrou={async (acao, novaConta) => {
            // Antes de reler a sessão: sem a `acao` na URL, a guarda leva a
            // conta nova ao onboarding.
            const volta = aqui()
            await router.invalidate()
            esquecerAcao()
            if (acao) await concluir(acao, novaConta, volta)
            else avisar('Você entrou.')
            // O que a sessão nova liga (favoritos, Minha agenda) pode ter lido
            // antes de a ação gravar: lê de novo o que está na tela.
            await queryClient.refetchQueries({ type: 'active' })
          }}
        />
        {confirmar ? (
          <CartaoConfirmar acao={confirmar} onResponder={responder} />
        ) : null}
        <div className={`toast${fase === 'entra' ? ' on' : ''}`} role="status">
          <i>
            <Ic n="check" s={16} />
          </i>
          <span>{fila[0]}</span>
        </div>
        <FeedbackDialog
          open={feedback}
          onClose={() => setFeedback(false)}
          returnFocus={menuBotao}
        />
      </div>
    </TorcedorContext.Provider>
  )
}

function MenuLink({
  to,
  icone,
  children
}: {
  to: string
  icone: IconName
  children: ReactNode
}) {
  return (
    <Link role="menuitem" to={to}>
      <Ic n={icone} s={19} />
      {children}
    </Link>
  )
}

/**
 * A `?acao=` que este navegador não guardou: o cartão diz o jogo, o bar e a
 * hora (`pubs.actionTarget`) antes de pedir o toque. Jogo ou bar que não dá
 * mais para marcar (`null`) não vira pergunta: a ação sai da URL.
 */
function CartaoConfirmar({
  acao,
  onResponder
}: {
  acao: Acao
  onResponder: (sim: boolean) => void
}) {
  const trpc = useTRPC()
  const temAlvo = acao.tipo !== 'app' && acao.tipo !== 'area'
  const alvo = useQuery({
    ...trpc.pubs.actionTarget.queryOptions(
      temAlvo ? acao : { tipo: 'fav', id: '' }
    ),
    enabled: temAlvo,
    meta: { errorToast: false }
  })
  const semAlvo = temAlvo && (alvo.isError || (alvo.isSuccess && !alvo.data))
  useEffect(() => {
    if (semAlvo) onResponder(false)
  }, [semAlvo, onResponder])
  if (temAlvo && !alvo.data) return null
  const dados = alvo.data
  const [pergunta, botao] = perguntaConfirmar(acao, dados?.sportSlug)

  return (
    <div
      className="fresh flutua"
      role="alertdialog"
      aria-labelledby="cf-t"
      aria-describedby="cf-d"
    >
      <span className="ck" aria-hidden="true">
        <Ic n={ICONE_CONFIRMAR[acao.tipo]} s={22} />
      </span>
      <span className="tx">
        <b id="cf-t">{pergunta}</b>
        {dados ? (
          <span className="cf-alvo">
            <strong>{dados.title ?? dados.barName}</strong>
            {dados.title ? ` · ${dados.barName}` : ''}, {dados.neighborhood}
            {dados.startsAt
              ? ` · ${dayLabel(new Date(dados.startsAt), new Date())} ${clock(new Date(dados.startsAt))}`
              : ''}
          </span>
        ) : null}
        <span id="cf-d">{AVISO_LINK}</span>
      </span>
      <span className="ac">
        <button
          className="btn b-acid sm"
          type="button"
          onClick={() => onResponder(true)}
        >
          {botao}
        </button>
        <button
          className="btn sm gh2"
          type="button"
          onClick={() => onResponder(false)}
        >
          Agora não
        </button>
      </span>
    </div>
  )
}
