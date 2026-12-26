import { eventWords } from '@findsports_oficial/db/event-noun'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useMinuteNow } from '@/components/app/minute-tick'
import { type MapBar, OnsideMap } from '@/components/app/onside-map'
import { brasiliaTime } from '@/components/painel/noite'
import { AchouJules, buscouJules } from '@/components/torcedor/achou-jules'
import { useAvisoDaArea } from '@/components/torcedor/explorar/aviso-da-area'
import {
  CartaoBar,
  CartaoSemJogo
} from '@/components/torcedor/explorar/cartao-bar'
import { JogosDoDia } from '@/components/torcedor/explorar/jogos-do-dia'
import { Carrossel, Dias, Regua } from '@/components/torcedor/explorar/regua'
import { Ic } from '@/components/torcedor/icones'
import { TorcedorShell, useTorcedor } from '@/components/torcedor/shell'
import { normalizeRadiusKm, SAO_PAULO_CITY } from '@/domain/discovery'
import {
  type BarDoJogo,
  type BarSemJogo,
  baresDoJogo,
  baresSemJogo,
  diaPorExtenso,
  diasDaRegua,
  distancia,
  eliteNoClassico,
  estadoDoJogo,
  type JogoDaRegua,
  jogoInicial,
  jogosDaBusca,
  jogosDoDia,
  type Ordem
} from '@/domain/explorar'
import { canRecordCommercialEvents } from '@/domain/viewer'
import { useSession } from '@/hooks/use-session'
import { analytics } from '@/lib/analytics'
import { trackCommercialEvent } from '@/lib/commercial-tracking'
import { PWA_LINKS, PWA_META } from '@/lib/pwa'
import { getUserFacingMessage, isRetryableError } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

type Busca = {
  dia?: string
  jogo?: string
  raio?: number
  /**
   * O visitante via São Paulo (sem localização) e entrou pelo "Avisar quando
   * tiver": segue lá, e não na cidade do perfil.
   */
  lugar?: 'sp'
}

/** Os raios da busca (o protótipo vai de 0,5 a 5 km; os bares estão mais espalhados). */
const RAIOS = [1, 3, 5, 10, 25]
const ORDEM_ROTULO: Record<Ordem, string> = {
  perto: 'Mais perto',
  gente: 'Mais gente indo',
  nota: 'Melhor nota'
}
const ORDENS: Ordem[] = ['perto', 'gente', 'nota']

export const Route = createFileRoute('/(dashboard)/dashboard')({
  head: () => ({
    meta: [
      { title: 'O que passa hoje nos bares — Onside' },
      {
        name: 'description',
        content:
          'Escolha o que quer ver e veja os bares perto de você que vão passar, com telão, som e quem vai.'
      },
      { name: 'robots', content: 'noindex' },
      ...PWA_META
    ],
    links: [...PWA_LINKS]
  }),
  validateSearch: (search: Record<string, unknown>): Busca => ({
    ...(typeof search.dia === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.dia)
      ? { dia: search.dia }
      : {}),
    ...(typeof search.jogo === 'string' ? { jogo: search.jogo } : {}),
    ...(typeof search.raio === 'number' && RAIOS.includes(search.raio)
      ? { raio: search.raio }
      : {}),
    ...(search.lugar === 'sp' ? { lugar: 'sp' as const } : {})
  }),
  component: Explorar
})

/** Os filtros do protótipo, nas características do bar (`lib/amenities`). */
const FILTROS: [string, string, number | null][] = [
  ['screen', 'Telão', 1],
  ['sound', 'Som ligado', 2],
  ['out', 'Área externa', 4],
  ['metro', 'Perto do metrô', 22],
  ['offer', 'Oferta da casa', null],
  ['late', 'Cozinha até tarde', 11]
]

function useCelular() {
  const [celular, setCelular] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)')
    const mudar = () => setCelular(mq.matches)
    mudar()
    mq.addEventListener('change', mudar)
    return () => mq.removeEventListener('change', mudar)
  }, [])
  return celular
}

function Explorar() {
  // A busca mora no cabeçalho da casca; o Explorar a lê.
  const [busca, setBusca] = useState('')
  return (
    <TorcedorShell aba="explorar" busca={{ valor: busca, onMudar: setBusca }}>
      <ExplorarConteudo busca={busca} />
    </TorcedorShell>
  )
}

function ExplorarConteudo({ busca }: { busca: string }) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const session = useSession()
  const { fan, agir, avisar } = useTorcedor()
  const search = Route.useSearch()
  const now = useMinuteNow()
  const celular = useCelular()
  const hoje = brasiliaDay(now)
  const dias = diasDaRegua(hoje, search.dia)
  const dia =
    search.dia && dias.some((d) => d.day === search.dia) ? search.dia : hoje
  const rotuloDoDia = dias.find((d) => d.day === dia)?.rotulo ?? 'Hoje'
  const raio =
    search.raio ??
    RAIOS.find((r) => r >= normalizeRadiusKm(session?.user.searchRadiusKm)) ??
    5
  const [ligados, setLigados] = useState<string[]>([])
  const [ordem, setOrdem] = useState<Ordem>('perto')
  const [quente, setQuente] = useState<string | null>(null)
  const [mapaAberto, setMapaAberto] = useState(false)
  const [tocado, setTocado] = useState<string | null>(null)

  // Centro: o aparelho, senão a cidade do perfil, senão São Paulo.
  const [aparelho, setAparelho] = useState<{ lat: number; lng: number } | null>(
    null
  )
  const pedirLocal = useCallback(
    (avisarErro = false) => {
      if (!navigator.geolocation) return
      navigator.geolocation.getCurrentPosition(
        (p) => setAparelho({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => {
          if (avisarErro) avisar('O navegador não liberou sua localização.')
        },
        { timeout: 10_000, maximumAge: 5 * 60_000 }
      )
    },
    [avisar]
  )
  useEffect(() => {
    navigator.permissions
      ?.query({ name: 'geolocation' })
      .then((status) => {
        if (status.state === 'granted') pedirLocal()
      })
      .catch(() => {})
  }, [pedirLocal])
  const cidadeQuery = useQuery({
    ...trpc.pubs.getMyCity.queryOptions(),
    enabled: fan,
    meta: { errorToast: false }
  })
  const cidade = (search.lugar ? null : cidadeQuery.data) ?? SAO_PAULO_CITY
  const centro = aparelho ?? { lat: cidade.lat, lng: cidade.lng }
  const ondeRotulo = aparelho ? 'Perto de você' : `${cidade.name}, ${cidade.uf}`
  const esperandoCidade =
    fan && cidadeQuery.isPending && !aparelho && !search.lugar

  const quadro = useQuery({
    ...trpc.pubs.gameBoard.queryOptions({
      lat: centro.lat,
      lng: centro.lng,
      radiusKm: raio,
      day: dia
    }),
    enabled: !esperandoCidade,
    placeholderData: (anterior) => anterior,
    meta: { errorToast: false }
  })
  // Os bares perto sem jogo no dia vão abaixo dos que passam o jogo (dono,
  // 07/11/2026): o mesmo centro, raio e dia da régua.
  const semJogoQuery = useQuery({
    ...trpc.pubs.barsWithoutGame.queryOptions({
      lat: centro.lat,
      lng: centro.lng,
      radiusKm: raio,
      day: dia
    }),
    enabled: !esperandoCidade,
    placeholderData: (anterior) => anterior,
    meta: { errorToast: false }
  })
  // Quanto passa em cada dia da semana: o dia sem nada fica apagado na régua.
  const diasQuery = useQuery({
    ...trpc.pubs.gameDays.queryOptions({
      lat: centro.lat,
      lng: centro.lng,
      radiusKm: raio
    }),
    enabled: !esperandoCidade,
    placeholderData: (anterior) => anterior,
    meta: { errorToast: false }
  })
  // A semana vira à meia-noite de Brasília; a entrada da consulta não tem o dia.
  const hojeDaContagem = useRef(hoje)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando o dia vira
  useEffect(() => {
    if (hojeDaContagem.current === hoje) return
    hojeDaContagem.current = hoje
    void diasQuery.refetch()
  }, [hoje])
  const contagem = diasQuery.data
    ? new Map(diasQuery.data.map((d) => [d.day, d.games]))
    : undefined
  const config = useQuery(trpc.appConfig.getPublic.queryOptions())
  const notaPublica = config.data?.['rating.public_display'] === true

  const favoritos = useQuery({
    ...trpc.pubs.getFavorites.queryOptions(),
    enabled: fan,
    meta: { errorToast: false }
  })
  const salvos = useMemo(
    () => new Set((favoritos.data ?? []).map((f) => f.barId)),
    [favoritos.data]
  )
  const meus = useQuery({
    ...trpc.attendance.mine.queryOptions(),
    enabled: fan,
    meta: { errorToast: false }
  })
  const vou = useMemo(
    () => new Set((meus.data ?? []).map((m) => m.eventId)),
    [meus.data]
  )
  const tirar = useMutation(
    trpc.pubs.unfavorite.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.pubs.getFavorites.queryKey()
        })
    })
  )

  const todos: JogoDaRegua[] = quadro.data?.games ?? []
  const jogos = jogosDaBusca(todos, busca)
  const jogo = jogoInicial(jogos, search.jogo, now)
  const estado = jogo ? estadoDoJogo(jogo, now) : 'next'
  // Ninguém por perto publicou no dia (WEB-578): entram os jogos do dia, com
  // ou sem bar. A consulta espera a régua do dia certo voltar vazia.
  const semBar = quadro.isSuccess && !jogo && !busca.trim()
  const doDiaQuery = useQuery({
    ...trpc.pubs.gamesOfDay.queryOptions({ day: dia }),
    enabled: semBar && !quadro.isPlaceholderData,
    meta: { errorToast: false }
  })
  const doDia = doDiaQuery.data
  const palavras = eventWords(jogo?.sport?.slug)
  const amenities = FILTROS.flatMap(([id, , valor]) =>
    ligados.includes(id) && valor !== null ? [valor] : []
  )
  const lista = baresDoJogo(jogo, {
    amenities,
    oferta: ligados.includes('offer'),
    busca,
    ordem
  })
  const total = jogo?.bars.length ?? 0
  // Com a régua por carregar ou em erro a tela é o aviso; os sem jogo esperam.
  const semJogo =
    quadro.isSuccess && semJogoQuery.data
      ? baresSemJogo(semJogoQuery.data, {
          amenities,
          oferta: ligados.includes('offer'),
          busca
        })
      : []

  /*
   * "Entrega nos clássicos" (WEB-130), com as regras da busca antiga: só
   * torcedor de verdade (sem impersonação), só na ordem padrão (onde o Elite
   * do clássico vai na frente) e só com a régua assentada. A exposição sai
   * uma vez por jogo nesta tela; o clique, a cada abertura.
   */
  const entregaGarantida =
    canRecordCommercialEvents(
      session?.user.role,
      session?.session.impersonatedBy
    ) &&
    ordem === 'perto' &&
    quadro.isSuccess &&
    !quadro.isPlaceholderData
  const expostos = useRef(new Set<string>())
  useEffect(() => {
    if (!entregaGarantida) return
    for (const bar of lista) {
      if (!eliteNoClassico(bar) || expostos.current.has(bar.eventId)) continue
      expostos.current.add(bar.eventId)
      trackCommercialEvent({
        pubId: bar.barId,
        type: 'classic_exposure',
        sourceEventId: bar.eventId
      })
    }
  }, [entregaGarantida, lista])
  const medirClique = (bar: BarDoJogo | undefined) => {
    if (!bar || !entregaGarantida || !eliteNoClassico(bar)) return
    trackCommercialEvent({
      pubId: bar.barId,
      type: 'classic_click',
      sourceEventId: bar.eventId
    })
  }

  const irPara = (mudar: Busca) =>
    navigate({
      to: '/dashboard',
      search: (atual: Busca) => ({ ...atual, ...mudar }),
      replace: true
    })
  const avisoDaArea = useAvisoDaArea({
    centro,
    raio,
    visivel: semBar,
    onVisitante: () =>
      irPara({ dia, raio, ...(aparelho ? {} : { lugar: 'sp' }) })
  })

  const salvar = (bar: BarDoJogo) => {
    if (salvos.has(bar.barId)) {
      tirar.mutate(
        { barId: bar.barId },
        {
          onSuccess: () => avisar(`${bar.name} saiu de Seus bares.`),
          onError: (e) =>
            avisar(
              getUserFacingMessage(e, 'Não deu para tirar. Tente de novo.')
            )
        }
      )
      return
    }
    analytics.barIntent({ bar_id: bar.barId, action: 'favorite' })
    agir({
      tipo: 'fav',
      acao: { tipo: 'fav', id: bar.barId },
      contexto: {
        foto: bar.photoUrl,
        titulo: bar.name,
        sub: `${bar.neighborhood} · ${distancia(bar.distanceKm)}`
      }
    })
  }
  const marcar = (bar: BarDoJogo) => {
    if (!jogo) return
    agir({
      tipo: 'vou',
      acao: { tipo: 'vou', id: bar.eventId },
      contexto: {
        foto: bar.photoUrl,
        titulo: bar.name,
        sub: `${jogo.title} · ${rotuloDoDia.toLowerCase()} ${brasiliaTime(jogo.startsAt)}`
      }
    })
  }
  const lembrar = () => {
    const primeiro = jogo?.bars[0]
    if (!jogo || !primeiro) return
    agir({
      tipo: 'lembrar',
      acao: { tipo: 'lembrar', id: primeiro.eventId },
      contexto: {
        hora: brasiliaTime(jogo.startsAt),
        titulo: jogo.title,
        sub: `${jogo.championship} · ${rotuloDoDia.toLowerCase()}`
      }
    })
  }
  const mandar = async () => {
    const url = window.location.href
    try {
      if (navigator.share) {
        await navigator.share({
          title: jogo ? `${jogo.title}: onde passa` : 'O que passa nos bares',
          url
        })
      } else {
        await navigator.clipboard.writeText(url)
        avisar('Link copiado. É só colar no grupo.')
      }
    } catch {
      // Compartilhar cancelado.
    }
  }

  const titulo = jogo ? (
    <TituloDoJogo titulo={jogo.title} />
  ) : semBar && !(doDia && !jogosDoDia(doDia.games, now).length) ? (
    `Jogos de ${diaPorExtenso(dia, hoje)}`
  ) : (
    'Nada na tela por perto'
  )
  const hora = jogo
    ? estado === 'live'
      ? 'Rolando agora'
      : brasiliaTime(jogo.startsAt)
    : ''

  const chips = (id: string) => (
    <fieldset className="chips" aria-label="Filtros">
      <label className="chip rad" htmlFor={id}>
        <Ic n="pin" s={16} />
        <span className="sr">Raio</span>
        {/* O que se vê é este texto, de 14 px como os chips vizinhos. O
            select vai por cima, transparente e com 16 px, para o iOS não dar
            zoom ao tocar. */}
        <span className="sel-v" aria-hidden="true">
          <span>Até {raio} km</span>
          {/* Larga como a opção mais longa, como o select nativo era. */}
          {RAIOS.map((r) => (
            <span key={r} data-fantasma="">
              Até {r} km
            </span>
          ))}
        </span>
        <select
          id={id}
          value={raio}
          onChange={(e) => void irPara({ raio: Number(e.target.value) })}
        >
          {RAIOS.map((r) => (
            <option key={r} value={r}>
              Até {r} km
            </option>
          ))}
        </select>
      </label>
      {FILTROS.map(([chave, rotulo]) => {
        const on = ligados.includes(chave)
        return (
          <button
            key={chave}
            type="button"
            className={`chip${on ? ' on' : ''}`}
            aria-pressed={on}
            onClick={() =>
              setLigados((atual) =>
                on ? atual.filter((x) => x !== chave) : [...atual, chave]
              )
            }
          >
            {rotulo}
          </button>
        )
      })}
      {/* No celular o protótipo não tem ordem; aqui ela vai no fim da fileira. */}
      <label className="sort">
        <span>Ordenar</span>
        <span className="sort-v">
          <span className="sel-v" aria-hidden="true">
            <span>{ORDEM_ROTULO[ordem]}</span>
            {(notaPublica ? ORDENS : ORDENS.slice(0, 2)).map((o) => (
              <span key={o} data-fantasma="">
                {ORDEM_ROTULO[o]}
              </span>
            ))}
          </span>
          <select
            value={ordem}
            onChange={(e) => setOrdem(e.target.value as Ordem)}
          >
            <option value="perto">{ORDEM_ROTULO.perto}</option>
            <option value="gente">{ORDEM_ROTULO.gente}</option>
            {notaPublica ? (
              <option value="nota">{ORDEM_ROTULO.nota}</option>
            ) : null}
          </select>
        </span>
      </label>
    </fieldset>
  )

  const cartoes = (curto: boolean) =>
    jogo
      ? lista.map((bar, i) => (
          <CartaoBar
            key={bar.barId}
            bar={bar}
            jogo={jogo}
            estado={estado}
            rotuloDoDia={rotuloDoDia}
            salvo={salvos.has(bar.barId)}
            vou={vou.has(bar.eventId)}
            quente={quente === bar.barId}
            atraso={curto ? 0 : i * 45}
            curto={curto}
            onSalvar={() => salvar(bar)}
            onVou={() => marcar(bar)}
            onQuente={celular ? undefined : setQuente}
            onAbrir={() => medirClique(bar)}
          />
        ))
      : null

  const cartoesSemJogo = (curto: boolean) =>
    semJogo.length ? (
      <>
        <div className="semjogo">
          <h2>Sem nada marcado {rotuloDoDia.toLowerCase()}</h2>
          <p>
            Bares até {raio} km que ainda não publicaram nada para{' '}
            {rotuloDoDia.toLowerCase()}.
          </p>
        </div>
        {semJogo.map((bar) => (
          <CartaoSemJogo
            key={bar.barId}
            bar={bar}
            quente={!curto && quente === bar.barId}
            onQuente={curto ? undefined : setQuente}
          />
        ))}
      </>
    ) : null

  const proximoRaio = RAIOS[RAIOS.indexOf(raio) + 1]
  const vazio = quadro.isError ? (
    <div className="empty" role="alert">
      <b>Não carregou</b>
      <p>
        {getUserFacingMessage(
          quadro.error,
          'Não deu para buscar o que passa agora.'
        )}
      </p>
      {isRetryableError(quadro.error) ? (
        <button
          className="btn b-ink sm"
          type="button"
          onClick={() => void quadro.refetch()}
        >
          Tentar de novo
        </button>
      ) : null}
    </div>
  ) : quadro.isPending ? (
    <div className="empty" role="status" aria-busy="true">
      <b>Procurando o que passa</b>
      <p>Os bares perto de você que vão passar.</p>
    </div>
  ) : !jogo && buscouJules(busca) ? (
    <AchouJules />
  ) : semBar ? (
    <JogosDoDia
      dia={dia}
      hoje={hoje}
      raio={raio}
      proximoRaio={proximoRaio}
      onRaio={(r) => void irPara({ raio: r })}
      onDia={(d) => void irPara({ dia: d, jogo: undefined })}
      dados={doDia}
      erro={doDiaQuery.isError}
      onTentar={
        isRetryableError(doDiaQuery.error)
          ? () => void doDiaQuery.refetch()
          : undefined
      }
      now={now}
      avisoDaArea={avisoDaArea}
    />
  ) : !jogo ? (
    <div className="empty">
      <b>Nada na tela por perto</b>
      <p>Nada com essa busca neste dia. Tente outro time, bar ou bairro.</p>
      {proximoRaio ? (
        <button
          className="btn b-ink sm"
          type="button"
          onClick={() => void irPara({ raio: proximoRaio })}
        >
          Ver até {proximoRaio} km
        </button>
      ) : null}
    </div>
  ) : !lista.length ? (
    <div className="empty">
      <b>Nenhum bar com tudo isso</b>
      <p>
        {total} {total === 1 ? 'bar passa' : 'bares passam'} {palavras.this}{' '}
        {palavras.one}. Aumente o raio ou tire um filtro.
      </p>
      <button
        className="btn b-ink sm"
        type="button"
        onClick={() => setLigados([])}
      >
        Limpar filtros
      </button>
    </div>
  ) : null

  const pinos: MapBar[] = lista.map((bar) => ({
    id: bar.barId,
    name: bar.name,
    lat: bar.latitude,
    lng: bar.longitude,
    pin:
      estado === 'live'
        ? bar.elite
          ? ('elite-live' as const)
          : ('live' as const)
        : bar.elite
          ? ('elite' as const)
          : ('starter' as const)
  }))
  for (const bar of semJogo) {
    pinos.push({
      id: bar.barId,
      name: bar.name,
      lat: bar.latitude,
      lng: bar.longitude,
      pin: 'quiet'
    })
  }
  const abrirBar = (id: string) => {
    const bar = lista.find((b) => b.barId === id)
    medirClique(bar)
    analytics.barOpened({
      bar_id: id,
      source: 'map',
      bar_plan: bar?.elite ? 'elite' : undefined
    })
    void navigate({
      to: '/pub/$pubId',
      params: { pubId: id },
      search: bar ? { eventId: bar.eventId } : undefined
    })
  }
  const mapa = (
    <OnsideMap
      bars={pinos}
      center={centro}
      showUserLocation={Boolean(aparelho)}
      radiusKm={raio}
      hoveredId={celular ? tocado : quente}
      onHover={celular ? undefined : setQuente}
      onSelect={celular ? setTocado : abrirBar}
    />
  )

  if (celular) {
    const escolhido: Escolhido | undefined =
      lista.find((b) => b.barId === tocado) ??
      semJogo.find((b) => b.barId === tocado)
    return (
      <Celular
        topo={
          <>
            <Dias
              dias={dias}
              contagem={contagem}
              dia={dia}
              onDia={(d) => void irPara({ dia: d, jogo: undefined })}
            />
            <Carrossel
              jogos={jogos}
              escolhido={jogo?.key}
              onJogo={(key) => {
                setTocado(null)
                void irPara({ jogo: key })
              }}
              now={now}
            />
          </>
        }
        mapa={mapa}
        escolhido={escolhido}
        onSoltar={() => setTocado(null)}
        onAbrir={() => medirClique(lista.find((b) => b.barId === tocado))}
        cabeca={
          <>
            <h1 className="disp">{titulo}</h1>
            <p>
              {jogo
                ? `${hora} · ${lista.length} ${lista.length === 1 ? 'bar' : 'bares'} até ${raio} km · ${total} no total`
                : `${ondeRotulo} · até ${raio} km`}
            </p>
          </>
        }
        chips={chips('rad-m')}
        alta={semBar}
      >
        <div className="mcards">
          {vazio ?? cartoes(true)}
          {jogo ? (
            <button
              className="btn b-ghost"
              type="button"
              style={{ marginTop: 6 }}
              onClick={() => void mandar()}
            >
              Mandar {palavras.this} {palavras.one} pro grupo
            </button>
          ) : null}
          {cartoesSemJogo(true)}
        </div>
      </Celular>
    )
  }

  // Sem bar por perto, na linha do título: flutuando, cobriria o "Ver mais".
  const botaoMapa = (
    <button
      className={`btn b-ink mapbtn${semBar && !mapaAberto ? ' no-titulo' : ''}`}
      type="button"
      onClick={() => setMapaAberto((aberto) => !aberto)}
    >
      {mapaAberto ? 'Ver lista' : 'Ver mapa'}
    </button>
  )

  return (
    <>
      <Regua
        dias={dias}
        contagem={contagem}
        dia={dia}
        onDia={(d) => void irPara({ dia: d, jogo: undefined })}
        jogos={jogos}
        escolhido={jogo?.key}
        onJogo={(key) => void irPara({ jogo: key })}
        now={now}
        soDias={semBar}
      />
      <div className={`main${mapaAberto ? ' showmap' : ''}`}>
        <section className="list" aria-labelledby="lt">
          <div className="lh">
            <div>
              <h1 id="lt" className="disp">
                {titulo}
              </h1>
              <p>
                {jogo
                  ? `${hora} · ${jogo.championship} · ${total} ${total === 1 ? 'bar passa' : 'bares passam'} · ${lista.length} até ${raio} km de você`
                  : `${ondeRotulo} · até ${raio} km`}
              </p>
            </div>
            {jogo && estado === 'next' ? (
              <div className="acts">
                <button
                  className="btn b-ghost sm"
                  type="button"
                  onClick={lembrar}
                >
                  <Ic n="bell" s={19} />
                  Me lembrar
                </button>
                <button
                  className="btn b-ghost sm"
                  type="button"
                  onClick={() => void mandar()}
                >
                  <Ic n="share" s={19} />
                  Mandar pro grupo
                </button>
              </div>
            ) : null}
            {semBar ? botaoMapa : null}
          </div>
          {chips('rad-d')}
          <div className="cards">
            {vazio ?? cartoes(false)}
            {cartoesSemJogo(false)}
          </div>
        </section>
        <div className="mapcol">
          <div className="map">
            {mapa}
            <div className="mapbar">
              <span className="chip" style={{ cursor: 'default' }}>
                {pinos.length} no mapa · até {raio} km
              </span>
              {aparelho ? null : (
                <button
                  className="chip"
                  type="button"
                  onClick={() => pedirLocal(true)}
                >
                  <Ic n="pin" s={16} />
                  Usar minha localização
                </button>
              )}
            </div>
            <div className="legend">
              <span>
                <i style={{ background: '#12120f' }} />
                na tela
              </span>
              <span>
                <i
                  style={{
                    background: '#c9f135',
                    boxShadow: 'inset 0 0 0 1.5px #12120f'
                  }}
                />
                Elite
              </span>
              <span>
                <i style={{ background: '#e8320c' }} />
                ao vivo
              </span>
              {semJogo.length ? (
                <span>
                  <i className="oco" />
                  sem nada marcado
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      {semBar ? null : botaoMapa}
    </>
  )
}

function TituloDoJogo({ titulo }: { titulo: string }) {
  const [a, b] = titulo.split(' × ')
  if (b === undefined) return <>{titulo}</>
  return (
    <>
      {a} <span className="hl">×</span> {b}
    </>
  )
}

type Snap = 'full' | 'half' | 'peek'

/** O bar tocado no mapa do celular: com o jogo ou sem jogo no dia. */
type Escolhido = BarDoJogo | BarSemJogo

/**
 * O celular do protótipo (`.mx`): o mapa inteiro, os jogos em cima e a folha
 * de bares, que se arrasta em três alturas. Bar tocado no mapa ganha o cartão
 * curto (`.mpick`) e a folha desce.
 */
function Celular({
  topo,
  mapa,
  escolhido,
  onSoltar,
  onAbrir,
  cabeca,
  chips,
  alta,
  children
}: {
  topo: ReactNode
  mapa: ReactNode
  escolhido: Escolhido | undefined
  onSoltar: () => void
  onAbrir: () => void
  cabeca: ReactNode
  chips: ReactNode
  /** Sem bar com jogo no mapa: a folha abre logo abaixo dos dias. */
  alta: boolean
  children: ReactNode
}) {
  const mx = useRef<HTMLDivElement>(null)
  const mtop = useRef<HTMLDivElement>(null)
  const [snap, setSnap] = useState<Snap>('half')
  const [y, setY] = useState<number | null>(null)
  const [, setMedida] = useState(0)
  const arraste = useRef<{ y0: number; t0: number; moveu: number } | null>(null)
  const alturas = () => {
    const H = mx.current?.clientHeight ?? 700
    const t = mtop.current?.offsetHeight ?? 120
    return {
      full: t - 14,
      half: alta ? t + 47 : Math.round(H * 0.46),
      peek: H - 150
    }
  }
  // Pela caixa, não pela janela: o aviso de cookies encolhe o mapa ao
  // aparecer e o devolve ao sumir (`torcedor.css`).
  useEffect(() => {
    const medir = () => setMedida((n) => n + 1)
    medir()
    if (!mx.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(medir)
    observer.observe(mx.current)
    // O topo muda de altura quando o dia ganha ou perde a fileira de jogos.
    if (mtop.current) observer.observe(mtop.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (escolhido) setSnap('peek')
  }, [escolhido])

  const posicao = y ?? alturas()[snap]
  const baixo = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    arraste.current = { y0: e.clientY, t0: posicao, moveu: 0 }
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const mover = (e: React.PointerEvent) => {
    const a = arraste.current
    if (!a) return
    const d = e.clientY - a.y0
    a.moveu = Math.max(a.moveu, Math.abs(d))
    const s = alturas()
    setY(Math.min(s.peek + 20, Math.max(s.full - 10, a.t0 + d)))
  }
  const soltar = () => {
    const a = arraste.current
    if (!a) return
    arraste.current = null
    const s = alturas()
    if (a.moveu < 6) {
      setSnap((atual) =>
        atual === 'peek' ? 'half' : atual === 'half' ? 'full' : 'peek'
      )
    } else {
      const atual = y ?? s[snap]
      setSnap(
        (['full', 'half', 'peek'] as const).reduce((m, k) =>
          Math.abs(s[k] - atual) < Math.abs(s[m] - atual) ? k : m
        )
      )
    }
    setY(null)
  }
  const alca = {
    onPointerDown: baixo,
    onPointerMove: mover,
    onPointerUp: soltar,
    onPointerCancel: soltar
  }
  const H = mx.current?.clientHeight ?? 0

  return (
    <div className="mx" ref={mx}>
      <div className="map">{mapa}</div>
      <div className="mtop" ref={mtop}>
        {topo}
      </div>
      {escolhido ? (
        <div className="mpick" style={{ bottom: H - posicao + 12 }}>
          <Link
            to="/pub/$pubId"
            params={{ pubId: escolhido.barId }}
            search={
              'eventId' in escolhido
                ? { eventId: escolhido.eventId }
                : undefined
            }
            onClick={onAbrir}
            className="mpick-a"
          >
            {escolhido.photoUrl ? (
              <img src={escolhido.photoUrl} alt="" width={72} height={72} />
            ) : (
              <span className="ph-vazio" />
            )}
            <span>
              <b>{escolhido.name}</b>
              <span>
                {distancia(escolhido.distanceKm)}
                {'going' in escolhido && escolhido.going
                  ? ` · ${escolhido.going.count} vão`
                  : ''}
              </span>
            </span>
          </Link>
          <button
            type="button"
            className="btn b-ghost ic x"
            aria-label="Fechar"
            onClick={onSoltar}
          >
            <Ic n="close" s={16} />
          </button>
        </div>
      ) : null}
      <section
        className={`msheet${y !== null ? ' drag' : ''}`}
        aria-label="Bares"
        style={
          {
            transform: `translateY(${posicao}px)`,
            // A folha tem a altura do mapa e desce por `translateY`: o que
            // passa da borda de baixo fica escondido. A lista desconta isso
            // no fim, senão os últimos bares nunca chegam à tela.
            '--msheet-fora': `${alturas()[snap]}px`
          } as React.CSSProperties
        }
      >
        <div className="grab" {...alca}>
          <span />
        </div>
        <div className="mhd" {...alca}>
          {cabeca}
        </div>
        {chips}
        <div className="msc">{children}</div>
      </section>
    </div>
  )
}
