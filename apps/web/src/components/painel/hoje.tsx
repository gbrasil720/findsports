import { hasEventEnded, isEventLive } from '@findsports_oficial/db/event-window'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useId, useRef, useState } from 'react'
import Loader from 'reicon-react/icons/Loader'
import { toast } from 'sonner'
import type { AdminEvent } from '@/components/admin/admin-model'
import {
  useMyBar,
  useMyEventCreationPolicy,
  useMyEvents
} from '@/components/admin/admin-queries'
import { getAnalyticsRange } from '@/components/admin/analytics-period'
import { useMinuteNow } from '@/components/app/minute-tick'
import { Dialogo } from '@/components/dialogo/dialogo'
import { countLabel, plural } from '@/lib/plural'
import { getUserFacingMessage, isRetryableError } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'
import { ALERTA_TEXTO, useAlertaDePerfil } from './alerta-perfil'
import { Avisos } from './avisos'
import { CartazDaSemana, type Formato } from './cartaz'
import { useEventNumbers, useGoing } from './dados'
import {
  Divulgar,
  EscolheFormato,
  type JogoParaDivulgar,
  semanaDoBar
} from './divulgar'
import { type Destino, useEnviarCartaz } from './enviar-cartaz'
import { LinhaDoJogo, useJogosNoAr } from './hoje-lista'
import {
  diaCurto,
  diaDoJogo,
  type JogoDaSemana,
  marcados,
  montarSemana,
  motivo,
  quemMarcou
} from './hoje-semana'
import { NovoJogo, type NovoJogoMode } from './novo-jogo'
import {
  FolhaDaOferta,
  type JogoDaOferta,
  LinhaDaOferta,
  OpcoesDeOferta,
  temOfertaPropria,
  useSalvarOferta
} from './oferta-folha'
import { usePainel } from './painel-shell'
import {
  PrimeirosPassos,
  usePasseio,
  usePrimeirosPassosVisivel
} from './passeio'
import {
  Balcao,
  Fechar,
  Icone,
  JulesDoPainel,
  Mais,
  Torcida,
  useTelaEstreita
} from './pecas'
import { balcaoAberto, Convite, Porta } from './porta'
import { Recado } from './recado'
import { useSemanaLocal } from './semana-local'
import {
  AtribuicaoFootballData,
  temCatalogo,
  useSugestoesDaSemana
} from './semana-pra-voce'

/*
 * Hoje (design aprovado em 29/12/2026, artifact "Painel do bar: a semana
 * pronta"): a semana já montada, um recado do Jules por vez, o cartaz da
 * semana do lado e, em dia de jogo, o balcão. Quem decide o que aparece é o
 * dado: sem jogo no ar a semana vem pronta para pôr; com jogo no ar cada
 * bolacha põe e tira na hora.
 */

type Bar = NonNullable<ReturnType<typeof useMyBar>['data']>
type Sugestoes = ReturnType<typeof useSugestoesDaSemana>

/** Até quatro é gente com nome; daí em diante, número. */
const COM_NOME = 4

export function HojePage({
  foco
}: {
  /** `?publicar=`: o jogo da semana que o e-mail da segunda abriu. */
  foco?: string
}) {
  const { data: bar } = useMyBar()
  const events = useMyEvents()
  const sugestoes = useSugestoesDaSemana()
  if (!bar) return null
  // As sugestões falharam uma vez: os jogos do bar não esperam as outras, nem
  // somem quando o dono tenta de novo.
  const falharam = sugestoes.failureCount || sugestoes.errorUpdateCount
  if (events.isPending || (sugestoes.isLoading && !falharam))
    return <Carregando />
  if (events.isLoadingError)
    return (
      <>
        <Avisos />
        <div className="pn-aviso is-error" role="alert">
          <div className="pn-aviso-t">
            <b>
              {getUserFacingMessage(
                events.error,
                'Não foi possível carregar os eventos.'
              )}
            </b>
          </div>
          {isRetryableError(events.error) ? (
            <button
              type="button"
              className="pm-neutro"
              onClick={() => void events.refetch()}
            >
              Tentar novamente
            </button>
          ) : null}
        </div>
      </>
    )
  return (
    <Semana
      key={bar.id}
      bar={bar}
      foco={foco}
      eventos={events.data}
      sugestoes={sugestoes}
    />
  )
}

const Carregando = () => (
  <div className="pm-hoje is-carregando" aria-busy="true">
    <span className="sr-only" role="status">
      Carregando a semana…
    </span>
    <div aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
    <i aria-hidden="true" />
  </div>
)

function Semana({
  bar,
  foco,
  eventos,
  sugestoes
}: {
  bar: Bar
  foco?: string
  eventos: readonly AdminEvent[]
  sugestoes: Sugestoes
}) {
  const trpc = useTRPC()
  const now = useMinuteNow()
  const { elite, novoJogo } = usePainel()
  const policy = useMyEventCreationPolicy()
  const going = useGoing()
  const numeros = useEventNumbers()
  const abertos = useQuery({
    ...trpc.share.eventOpens.queryOptions(),
    meta: { errorToast: false }
  })
  const [local, mudarLocal] = useSemanaLocal(bar.id, now)
  // O jogo que não bate com a lista (WEB-582): com vários, o primeiro.
  const [editando, setEditando] = useState<NovoJogoMode | null>(null)
  const { pendentes, alternar, porTodos, corrigir } = useJogosNoAr((folha) =>
    setEditando((atual) => atual ?? folha)
  )
  const passos = usePrimeirosPassosVisivel()
  const { ativo: passeando } = usePasseio()

  const [formato, setFormato] = useState<Formato>('story')
  const [divulgando, setDivulgando] = useState<{ id: string | null } | null>(
    null
  )
  const [ofertando, setOfertando] = useState<{
    id: string | null
    escrever?: boolean
  } | null>(null)
  const [tirando, setTirando] = useState<JogoDaSemana | null>(null)
  const [semVaga, setSemVaga] = useState<string | null>(null)
  const [mandados, setMandados] = useState<readonly string[]>([])
  const titulo = useRef<HTMLHeadingElement>(null)

  /* ─── Os jogos ─── */
  const jogos = montarSemana(
    eventos,
    sugestoes.data ?? [],
    local.ajustes,
    now,
    foco
  )
  // Com o bar fora do ar nenhum jogo aparece, nem o que já foi publicado.
  const ar =
    bar.isActive &&
    jogos.some((jogo) => jogo.noAr && pendentes[jogo.chave] !== false)
  const limite =
    policy.data?.status === 'limited' ? policy.data.remaining : null
  const prontos = ar
    ? null
    : marcados(jogos, local.escolhas, local.nada ? 0 : limite)
  const naMesa = new Set(
    jogos
      .filter(
        (jogo) =>
          pendentes[jogo.chave] ?? (jogo.noAr || prontos?.has(jogo.chave))
      )
      .map((jogo) => jogo.chave)
  )
  const escolhidos = jogos.filter((jogo) => naMesa.has(jogo.chave))
  const n = escolhidos.length
  const gravando = Object.keys(pendentes).length > 0
  const publicando = !ar && Object.values(pendentes).some(Boolean)
  const vazio = jogos.length === 0
  const comecou = (jogo: JogoDaSemana) => Date.parse(jogo.startsAt) <= now
  const aoVivo = (jogo: JogoDaSemana) =>
    jogo.noAr && jogo.evento !== null && isEventLive(jogo.evento, now)

  /* ─── Quem vai ─── */
  const pessoas = new Map(
    (going.data ?? []).map((g) => [g.id, g.people.map((p) => p.name)])
  )
  const quem = (jogo: JogoDaSemana) =>
    (jogo.evento && pessoas.get(jogo.evento.id)) || []
  const temGente = (jogo: JogoDaSemana) =>
    quem(jogo).length > 0 || Boolean(jogo.evento?.deletion?.hasAttendance)
  const vao = escolhidos.reduce((soma, jogo) => soma + quem(jogo).length, 0)
  const frio = ar && !escolhidos.some(temGente)
  const abertura = new Map(
    (abertos.data ?? []).map((item) => [item.eventId, item.opens])
  )

  /* ─── O balcão ─── */
  const naPorta = (going.data ?? []).filter((g) => balcaoAberto(g, now))
  const vivo = escolhidos.find(aoVivo)
  const proximo = escolhidos.find(
    (jogo) =>
      !comecou(jogo) && jogo.evento && diaDoJogo(jogo.startsAt, now) !== 'Hoje'
  )
  const convidar = ar && !naPorta.length && vivo && !temGente(vivo) && proximo
  const porta = naPorta.length ? (
    <Porta jogos={naPorta} eventos={eventos} now={now} />
  ) : convidar ? (
    <Convite
      bar={bar}
      aoVivo={vivo}
      proximo={proximo}
      dia={diaDoJogo(proximo.startsAt, now)}
    />
  ) : null

  /* ─── Divulgar ─── */
  const paraDivulgar = escolhidos.map(
    (jogo): JogoParaDivulgar => ({
      id: jogo.evento?.id ?? jogo.chave,
      titulo: jogo.titulo,
      campeonato: jogo.campeonato,
      bolacha: jogo.bolacha,
      startsAt: jogo.startsAt,
      dia: diaCurto(jogo.startsAt, now)
    })
  )
  const semana = semanaDoBar(bar, paraDivulgar)
  const mandou = (id: string | null) => {
    if (id) setMandados((atual) => [...atual, id])
    else mudarLocal(() => ({ cartaz: semana.versao }))
  }
  const { mandar, ocupado } = useEnviarCartaz(() => mandou(null))
  const mandarSemana = (destino: Destino) =>
    void mandar(destino, semana.envio(formato))

  /* ─── Oferta ─── */
  const comOferta = escolhidos.flatMap((jogo): JogoDaOferta[] =>
    jogo.evento
      ? [
          {
            id: jogo.evento.id,
            titulo: jogo.titulo,
            campeonato: jogo.campeonato,
            bolacha: jogo.bolacha,
            dia: diaCurto(jogo.startsAt, now),
            houseOffer: jogo.evento.houseOffer,
            noHouseOffer: jogo.evento.noHouseOffer
          }
        ]
      : []
  )
  const ofertaDaCasa = useSalvarOferta(bar.houseOffer, comOferta)

  /* ─── Pôr e tirar ─── */
  const trocar = async (jogo: JogoDaSemana) => {
    const liga = !naMesa.has(jogo.chave)
    setSemVaga(null)
    if (liga && limite !== null && (ar ? limite < 1 : n >= limite)) {
      setSemVaga(jogo.chave)
      return
    }
    // Tirou o último do ar: a semana volta a ficar pronta sem ele marcado.
    mudarLocal(({ escolhas }) => ({
      escolhas: { ...escolhas, [jogo.chave]: liga }
    }))
    if (!ar && !jogo.noAr) return
    const avisa = !liga && temGente(jogo)
    if ((await alternar(jogo, liga)) && avisa)
      toast.success('Tirado do ar. Quem ia já está sendo avisado.')
  }
  const porNoAr = async () => {
    const entraram = await porTodos(escolhidos)
    if (entraram) titulo.current?.focus()
  }

  /* ─── O recado ─── */
  const primeiro = escolhidos.find((jogo) => !comecou(jogo))
  const deHoje = escolhidos.find(
    (jogo) =>
      !comecou(jogo) &&
      temGente(jogo) &&
      diaDoJogo(jogo.startsAt, now) === 'Hoje' &&
      !local.passa.includes(jogo.evento?.id ?? '')
  )
  const calado = !ar || Boolean(porta) || passos || Boolean(passeando)
  const espalhar =
    !calado &&
    frio &&
    n > 1 &&
    primeiro?.evento &&
    !abertura.get(primeiro.evento.id) &&
    !mandados.includes(primeiro.evento.id)
      ? primeiro
      : null
  const conferir = !calado && !espalhar ? (deHoje ?? null) : null
  const { alerta, agoraNao } = useAlertaDePerfil(
    !calado && !espalhar && !conferir
  )
  const dispensar = (
    <button
      type="button"
      className="pm-neutro is-so"
      aria-label="Agora não"
      onClick={() => void agoraNao()}
    >
      <Fechar size={20} />
    </button>
  )
  const recado = calado ? null : espalhar ? (
    <Recado
      fala
      estado="megafone"
      titulo={
        diaDoJogo(espalhar.startsAt, now) === 'Hoje'
          ? 'Comece pelo jogo de hoje'
          : `Comece por ${espalhar.titulo}`
      }
      texto={`O cartaz de ${espalhar.titulo} está pronto. É só mandar no grupo dos clientes.`}
      acoes={
        <button
          type="button"
          className="pm-neutro"
          onClick={() => setDivulgando({ id: espalhar.evento?.id ?? null })}
        >
          Ver o cartaz
        </button>
      }
    />
  ) : conferir ? (
    <Recado
      estado="apito"
      titulo={`${
        !quem(conferir).length
          ? 'Tem gente marcada para hoje'
          : quem(conferir).length <= COM_NOME
            ? `${quemMarcou(quem(conferir))} hoje`
            : `${quem(conferir).length} pessoas vão hoje`
      }. Vai passar mesmo?`}
      texto={`${conferir.titulo}. Se não for, tiramos do ar e avisamos quem ia.`}
      acoes={
        <>
          <button
            type="button"
            className="pm-neutro"
            onClick={() =>
              mudarLocal(({ passa }) => ({
                passa: [...passa, conferir.evento?.id ?? '']
              }))
            }
          >
            Vai passar
          </button>
          <button
            type="button"
            className="pm-neutro"
            disabled={conferir.chave in pendentes}
            onClick={() => void trocar(conferir)}
          >
            Não vai
          </button>
        </>
      }
    />
  ) : alerta === 'oferta' ? (
    <Recado
      fala={frio}
      estado="chopp"
      titulo="Dê um motivo para o torcedor vir"
      texto="Escolha a oferta da casa uma vez. Vale em todos os jogos, para quem mostra o código no balcão."
      acoes={dispensar}
    >
      <OpcoesDeOferta
        texto=""
        disabled={ofertaDaCasa.salvando}
        onEscolher={(texto) => void ofertaDaCasa.salvar(null, texto)}
        onOutra={() => setOfertando({ id: null, escrever: true })}
      />
    </Recado>
  ) : alerta ? (
    <Recado
      fala={frio}
      estado={
        alerta === 'horario'
          ? 'gota'
          : alerta === 'whatsapp'
            ? 'sino'
            : 'pleased'
      }
      titulo={
        alerta === 'horario'
          ? 'Que horas você abre?'
          : ALERTA_TEXTO[alerta].titulo
      }
      texto={
        alerta === 'horario'
          ? 'É o que o torcedor confere antes de sair de casa.'
          : ALERTA_TEXTO[alerta].texto
      }
      acoes={
        <>
          <Link
            to="/admin/meu-espaco"
            hash={ALERTA_TEXTO[alerta].campo}
            className="pm-neutro"
          >
            {ALERTA_TEXTO[alerta].acao}
          </Link>
          {dispensar}
        </>
      }
    />
  ) : (
    <Recado
      fala={frio}
      estado="pleased"
      titulo="Tudo pronto por hoje"
      texto={
        elite
          ? 'Três horas antes do jogo, o código do balcão aparece aqui em cima.'
          : 'Mande o cartaz para os seus clientes.'
      }
    />
  )

  /* ─── Ações que mudam de lugar no celular ─── */
  const botaoPor =
    !ar && n && bar.isActive ? (
      <button
        type="button"
        className="pm-vai"
        disabled={gravando || !policy.data}
        aria-busy={publicando}
        onClick={() => void porNoAr()}
      >
        {publicando ? (
          <Loader size={22} className="animate-spin" aria-hidden="true" />
        ) : null}
        Pôr {countLabel(n, 'jogo', 'jogos')} no ar
      </button>
    ) : null
  const botaoMandar = (
    <button
      type="button"
      className={porta ? 'pm-neutro is-alto' : 'pm-vai'}
      disabled={ocupado !== null}
      aria-busy={ocupado === 'whatsapp'}
      onClick={() => mandarSemana('whatsapp')}
    >
      {ocupado === 'whatsapp' ? (
        <Loader size={22} className="animate-spin" aria-hidden="true" />
      ) : null}
      {!local.cartaz
        ? 'Mandar o cartaz no WhatsApp'
        : local.cartaz === semana.versao
          ? 'Mandar de novo'
          : 'Mandar o cartaz novo'}
    </button>
  )
  const botoesDoCartaz = (
    <div className="pm-env-b">
      {(
        [
          ['link', 'Copiar link'],
          ['baixar', 'Baixar'],
          ['imprimir', 'Imprimir']
        ] as const
      ).map(([destino, nome]) => (
        <button
          key={destino}
          type="button"
          className="pm-neutro"
          disabled={ocupado !== null}
          aria-busy={ocupado === destino}
          onClick={() => mandarSemana(destino)}
        >
          {ocupado === destino ? (
            <Loader size={18} className="animate-spin" aria-hidden="true" />
          ) : null}
          {nome}
        </button>
      ))}
    </div>
  )

  const folhas = (
    <>
      {editando ? (
        <NovoJogo mode={editando} onClose={() => setEditando(null)} />
      ) : null}
      {divulgando ? (
        <Divulgar
          bar={bar}
          jogos={paraDivulgar}
          inicial={divulgando.id}
          onClose={() => setDivulgando(null)}
          onMandou={mandou}
        />
      ) : null}
      {ofertando ? (
        <FolhaDaOferta
          casa={bar.houseOffer}
          jogos={comOferta}
          inicial={ofertando.id}
          escrever={ofertando.escrever}
          onClose={() => setOfertando(null)}
        />
      ) : null}
      <TirarDoAr
        jogo={tirando}
        gente={tirando ? quem(tirando).length : 0}
        onFechar={() => setTirando(null)}
        onTirar={(jogo) => {
          setTirando(null)
          void trocar(jogo)
        }}
      />
    </>
  )

  if (vazio && sugestoes.isPending && !sugestoes.errorUpdateCount)
    return <Carregando />
  if (vazio)
    return (
      <>
        <Avisos />
        <SemJogo
          falhou={!sugestoes.data}
          tentando={sugestoes.isFetching}
          onTentar={() => void sugestoes.refetch()}
          onNovo={novoJogo}
          cartaz={<CartazDaSemana dados={semana.dados} formato="story" />}
          botoes={bar.isActive ? botoesDoCartaz : null}
        />
        {folhas}
      </>
    )

  const h1 = ar
    ? frio && !porta
      ? 'No ar. Agora espalhe'
      : `${countLabel(n, 'jogo', 'jogos')} no ar`
    : n
      ? 'Sua semana está pronta'
      : limite === 0
        ? 'Os jogos do seu plano acabaram'
        : 'Semana sem jogo'
  const sub = ar
    ? frio
      ? `${porta ? plural(n, 'Já aparece', 'Já aparecem') : countLabel(n, 'jogo já aparece', 'jogos já aparecem')} para quem procura onde assistir. Ninguém marcou ainda.`
      : vao > COM_NOME
        ? `${vao} pessoas já marcaram que vão. Tire o que não for passar, e avisamos quem ia.`
        : 'Tire o que não for passar, e avisamos quem ia.'
    : n
      ? bar.isActive
        ? 'Só você vê. Tire o que não vai passar e ponha o resto no ar.'
        : 'Só você vê. Com um plano ativo, um toque põe tudo no ar.'
      : limite === 0
        ? 'No Pro, todos estes vão ao ar com um toque.'
        : local.nada
          ? 'Combinado, nada vai ao ar. Mudou de ideia? Ponha um jogo de volta.'
          : 'Ponha um jogo, ou pule esta semana.'

  return (
    <>
      <Avisos />
      <div className={`pm-hoje${porta ? ' is-aberta' : ''}`}>
        {porta}
        <div className="pm-esq">
          <Resultado />
          <div className={`pm-tit${ar ? '' : ' is-jules'}`}>
            {ar ? null : <JulesDoPainel estado={n ? 'pleased' : 'limit'} />}
            <h1 ref={titulo} tabIndex={-1}>
              {h1}
            </h1>
            {ar ? (
              <Link
                to="/pub/$pubId"
                params={{ pubId: bar.id }}
                className="pm-lk pm-largo"
              >
                Ver como o torcedor vê
              </Link>
            ) : (
              <span className="pm-largo">{botaoPor}</span>
            )}
          </div>
          <p className="pm-sub">
            {!ar && n ? <span className="pm-rascunho">Rascunho</span> : null}{' '}
            {sub}
          </p>

          {recado}
          {going.isLoadingError ? (
            <p className="pm-falhou" role="alert">
              Não foi possível carregar quem vai.{' '}
              <button type="button" onClick={() => void going.refetch()}>
                Tentar de novo
              </button>
            </p>
          ) : null}

          <ul className="pm-jogos" data-passeio="hoje">
            {jogos.map((jogo) => {
              const ligado = naMesa.has(jogo.chave)
              const { evento, sugestao } = jogo
              const marcaram = quem(jogo)
              const numero = evento ? numeros.get(evento.id) : undefined
              const abriram = evento ? (abertura.get(evento.id) ?? 0) : 0
              const porque = sugestao ? (
                <>
                  {sugestao.classic ? (
                    <b className="pm-classico">Clássico.</b>
                  ) : null}{' '}
                  {motivo(sugestao)}
                </>
              ) : null
              const nota =
                semVaga === jogo.chave ? (
                  <span className="is-forte" role="status">
                    O seu plano põe{' '}
                    {policy.data?.status === 'limited' ? policy.data.limit : ''}{' '}
                    por mês. Tire um, ou{' '}
                    <Link to="/plan" search={{ origin: 'admin' }}>
                      passe para o Pro
                    </Link>{' '}
                    e ponha todos.
                  </span>
                ) : !ar && !jogo.noAr ? (
                  (porque ?? 'Você deixou em rascunho.')
                ) : !ligado ? (
                  <>Fora do ar. {porque}</>
                ) : elite &&
                  evento &&
                  temOfertaPropria(evento, bar.houseOffer) ? (
                  <button
                    type="button"
                    onClick={() => setOfertando({ id: evento.id })}
                  >
                    {evento.houseOffer && !evento.noHouseOffer
                      ? `Só aqui: ${evento.houseOffer}`
                      : 'Sem oferta neste jogo'}
                  </button>
                ) : marcaram.length && marcaram.length <= COM_NOME ? (
                  <span className="is-forte">{quemMarcou(marcaram)}.</span>
                ) : !marcaram.length && temGente(jogo) ? (
                  <span className="is-forte">Tem gente marcada.</span>
                ) : !marcaram.length && numero?.interested ? (
                  <span className="is-forte">
                    Já pediram rota ou chamaram por este jogo.
                  </span>
                ) : !marcaram.length && numero?.views ? (
                  <span className="is-forte">
                    Já abriram sua página por este jogo.
                  </span>
                ) : null
              return (
                <LinhaDoJogo
                  key={jogo.chave}
                  jogo={jogo}
                  now={now}
                  ligado={ligado}
                  travado={jogo.noAr && comecou(jogo)}
                  ocupado={jogo.chave in pendentes}
                  emFoco={Boolean(foco) && sugestao?.catalogId === foco}
                  selo={
                    aoVivo(jogo) ? (
                      <span className="pm-selo is-vivo">Ao vivo</span>
                    ) : jogo.noAr && marcaram.length > COM_NOME ? (
                      <span className="pm-selo">{marcaram.length} vão</span>
                    ) : undefined
                  }
                  nota={nota}
                  onAlternar={() =>
                    jogo.noAr && ligado && temGente(jogo)
                      ? setTirando(jogo)
                      : void trocar(jogo)
                  }
                  onCorrigir={async (ajuste) => {
                    if (evento) return corrigir(jogo, ajuste)
                    mudarLocal(({ ajustes }) => ({
                      ajustes: { ...ajustes, [jogo.chave]: ajuste }
                    }))
                    return true
                  }}
                >
                  {ar && ligado && evento && !hasEventEnded(evento, now) ? (
                    <div className="pm-jogo-a">
                      <button
                        type="button"
                        aria-label={`Divulgar ${jogo.titulo}${abriram ? `. ${countLabel(abriram, 'pessoa abriu', 'pessoas abriram')} seu link` : ''}`}
                        onClick={() => setDivulgando({ id: evento.id })}
                      >
                        <Icone nome="megafone" size={18} />
                        {abriram
                          ? `${abriram} ${plural(abriram, 'abriu', 'abriram')} seu link`
                          : mandados.includes(evento.id)
                            ? 'Divulgado agora'
                            : 'Divulgar'}
                      </button>
                      {marcaram.length ? (
                        <Link to="/admin/quem-vai">Quem vai</Link>
                      ) : null}
                    </div>
                  ) : null}
                </LinhaDoJogo>
              )
            })}
            {ar && jogos.length < 4 ? (
              <li className="pm-jogo is-outro">
                <button type="button" onClick={novoJogo}>
                  <span className="pm-jogo-b">
                    <Mais size={26} peso={2} />
                  </span>
                  <span className="pm-jogo-t">
                    <span className="pm-jogo-n">Pôr outro jogo</span>
                    <span className="pm-jogo-s">
                      Cada jogo é mais uma busca em que você aparece.
                    </span>
                  </span>
                </button>
              </li>
            ) : null}
          </ul>

          {!ar && n && !jogos.some((jogo) => jogo.noAr) ? (
            <button
              type="button"
              className="pm-lk pm-nada"
              disabled={gravando}
              onClick={() => mudarLocal(() => ({ nada: true, escolhas: {} }))}
            >
              Não vou passar nada esta semana
            </button>
          ) : null}
          {!sugestoes.data ? (
            <p className="pm-falhou">
              As sugestões não carregaram.{' '}
              <button
                type="button"
                disabled={sugestoes.isFetching}
                onClick={() => void sugestoes.refetch()}
              >
                Tentar de novo
              </button>
            </p>
          ) : null}

          <PrimeirosPassos />
          {elite && ar && n && alerta !== 'oferta' ? (
            <LinhaDaOferta
              casa={bar.houseOffer}
              jogos={comOferta}
              onTrocar={() => setOfertando({ id: null })}
            />
          ) : null}
          {jogos.length < 3 ? <TimesDaCasaEmHoje /> : null}
          {temCatalogo(sugestoes.data) ? <AtribuicaoFootballData /> : null}
        </div>

        <aside className="pm-dir" aria-label="Cartaz da semana">
          <EscolheFormato formato={formato} onChange={setFormato} />
          <CartazDaSemana dados={semana.dados} formato={formato} />
          <div className="pm-env">
            {ar ? (
              <div className={porta ? undefined : 'pm-largo'}>
                {botaoMandar}
              </div>
            ) : (
              <p>
                {n
                  ? 'Prévia. Sai daqui para o WhatsApp, o Instagram e a parede quando os jogos forem ao ar.'
                  : 'Este serve o ano todo: o QR abre a sua página, com o que estiver no ar.'}
              </p>
            )}
            {ar || (!n && bar.isActive) ? botoesDoCartaz : null}
          </div>
        </aside>
        {ar ? (
          porta ? null : (
            <div className="pm-pe">{botaoMandar}</div>
          )
        ) : botaoPor ? (
          <div className="pm-pe">{botaoPor}</div>
        ) : null}
      </div>
      {folhas}
    </>
  )
}

/** O que a Onside trouxe em 30 dias, numa frase. Com pouca gente, não diz. */
function Resultado() {
  const trpc = useTRPC()
  const [range] = useState(() => getAnalyticsRange('30d'))
  const { data } = useQuery({
    ...trpc.commercialAnalytics.getMyAnalyticsOverview.queryOptions(range),
    meta: { errorToast: false }
  })
  if (!data || data.uniqueVisitors < 10) return null
  const { uniqueVisitors: viram, interestedPeople: pediram } = data
  return (
    <p className="pm-resultado">
      Em 30 dias, <b>{viram.toLocaleString('pt-BR')}</b> pessoas viram sua casa
      pela Onside
      {pediram ? (
        <>
          {' '}
          e <b>{pediram.toLocaleString('pt-BR')}</b>{' '}
          {plural(pediram, 'pediu rota ou chamou', 'pediram rota ou chamaram')}
        </>
      ) : null}
      .
    </p>
  )
}

/** Semana curta: os times da casa trazem os jogos deles primeiro. */
function TimesDaCasaEmHoje() {
  const trpc = useTRPC()
  const { data } = useQuery({
    ...trpc.pub.getMyHouseTeams.queryOptions(),
    meta: { errorToast: false }
  })
  if (!data || data.length) return null
  return (
    <section className="pm-casas">
      <h2>Que times a casa acompanha?</h2>
      <p>Marque os seus, e a próxima semana já vem com eles na frente.</p>
      <Link to="/admin/meu-espaco" hash="esp-tdc" className="pm-neutro">
        Escolher os times
      </Link>
    </section>
  )
}

/** Sem jogo no ar e sem sugestão: a torcida espera, com o Jules no meio. */
function SemJogo({
  falhou,
  tentando,
  onTentar,
  onNovo,
  cartaz,
  botoes
}: {
  falhou: boolean
  tentando: boolean
  onTentar: () => void
  onNovo: () => void
  cartaz: ReactNode
  /** Com o bar fora do ar não há cartaz para mandar. */
  botoes: ReactNode
}) {
  const estreita = useTelaEstreita()
  const lugares = estreita ? 14 : 27
  const principal = (
    <button
      type="button"
      className="pm-vai"
      disabled={falhou && tentando}
      aria-busy={falhou && tentando}
      onClick={falhou ? onTentar : onNovo}
    >
      {falhou ? 'Tentar de novo' : 'Pôr um jogo'}
    </button>
  )
  return (
    <div className="pm-hoje is-vazia">
      <section className="pm-cena" data-passeio="hoje">
        <div className="pm-cena-q">
          <h1>
            {falhou
              ? 'As sugestões não carregaram'
              : 'O que passa aí esta semana?'}
          </h1>
          <p>
            {falhou
              ? 'O problema é nosso, não a sua semana. Tente de novo, ou ponha um jogo à mão.'
              : 'Desta vez não temos sugestão nova. Ponha o que você vai passar, e ele vai para o ar e para o cartaz.'}
          </p>
          <div>
            <span className="pm-largo">{principal}</span>
            {falhou ? (
              <button
                type="button"
                className="pm-neutro is-alto"
                onClick={onNovo}
              >
                Pôr um jogo
              </button>
            ) : null}
          </div>
        </div>
        <JulesDoPainel estado={falhou ? 'down' : 'empty'} />
        <div className="pm-cena-p">
          <Torcida
            lugares={lugares}
            presentes={lugares}
            largura={estreita ? 300 : 640}
            morro={estreita ? 5 : 9}
            troca={7}
          />
          <Balcao />
        </div>
      </section>
      <div className="pm-esq">
        <PrimeirosPassos />
        <TimesDaCasaEmHoje />
      </div>
      {botoes ? (
        <aside className="pm-perm" aria-label="Cartaz permanente">
          {cartaz}
          <div>
            <h2>Um cartaz que serve o ano todo</h2>
            <p>O QR abre a sua página, com o que estiver no ar.</p>
            {botoes}
          </div>
        </aside>
      ) : null}
      <div className="pm-pe">{principal}</div>
    </div>
  )
}

/** Jogo com gente marcada só sai do ar com um sim: quem ia é avisado. */
function TirarDoAr({
  jogo,
  gente,
  onFechar,
  onTirar
}: {
  jogo: JogoDaSemana | null
  gente: number
  onFechar: () => void
  onTirar: (jogo: JogoDaSemana) => void
}) {
  const id = useId()
  const manter = useRef<HTMLButtonElement>(null)
  return (
    <Dialogo
      open={jogo !== null}
      onClose={onFechar}
      labelledBy={`${id}-t`}
      describedBy={`${id}-d`}
      initialFocus={manter}
    >
      <h2 id={`${id}-t`} className="dlg3-t">
        Tirar {jogo?.titulo} do ar?
      </h2>
      <p id={`${id}-d`} className="dlg3-p">
        {gente
          ? `${gente} ${plural(gente, 'pessoa marcou', 'pessoas marcaram')} que ${plural(gente, 'vai', 'vão')}. Avisamos por você.`
          : 'Tem gente marcada. Avisamos quem ia.'}
      </p>
      <div className="dlg3-a">
        <button
          type="button"
          className="pn-btn pn-sm pn-ink"
          onClick={() => jogo && onTirar(jogo)}
        >
          Tirar do ar
        </button>
        <button
          ref={manter}
          type="button"
          className="pn-btn pn-sm pn-ghost"
          onClick={onFechar}
        >
          Deixar no ar
        </button>
      </div>
    </Dialogo>
  )
}
