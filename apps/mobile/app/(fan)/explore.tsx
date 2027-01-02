import { eventCount, eventWords } from '@findsports_oficial/db/event-noun'
import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { SEARCH_RADIUS_MAX_KM } from '@findsports_oficial/db/search-radius'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { LinearGradient } from 'expo-linear-gradient'
import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import MapView, { Marker } from 'react-native-maps'
import Animated, {
  cancelAnimation,
  type EntryExitAnimationFunction,
  Extrapolation,
  FadeIn,
  FadeOut,
  interpolate,
  LinearTransition,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { BarDetail } from '@/app/bar/[id]'
import {
  dayLabel,
  dropBox,
  MapDrop,
  MapGroup,
  MeDot,
  Photo,
  QuietDot,
  RadiusCircle
} from '@/components/explore'
import {
  AccountNudge,
  BarFloat,
  BoardCard,
  DayPill,
  DayRow,
  GameRow,
  GameTitle,
  ListEnd,
  LiveGroupHead,
  NoGamesBlock,
  QuietCard,
  QuietDivider,
  RadiusRuler,
  SheetChip,
  sheetLine,
  WidenBlock
} from '@/components/explore-board'
import { useExploreState, useSearchOrigin } from '@/components/explore-state'
import { Glass } from '@/components/glass'
import { useLayout, useNavInsets } from '@/components/layout'
import { EASE, haptic, ScalePress, SWAP } from '@/components/motion'
import { OnsideMark } from '@/components/onside-mark'
import { useSoon } from '@/components/soon'
import { isLost } from '@/components/states'
import { useTabBarSpace } from '@/components/tab-bar'
import { usePalette } from '@/components/theme'
import { useTourTarget } from '@/components/tour'
import {
  ACID,
  ErrorState,
  Icon,
  INK,
  LIVE,
  PAPER,
  PillButton,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { useFan, useWithAccount } from '@/lib/account'
import { answerPins } from '@/lib/ai-chat'
import type { ChatBar } from '@/lib/ai-events'
import { authClient } from '@/lib/auth-client'
import { formatTime } from '@/lib/explore'
import {
  type BoardBar,
  barCount,
  barsByRadius,
  barsOfGame,
  chosenGame,
  dayChoices,
  distance,
  distinctBars,
  gameRow,
  listedBars,
  nextGameDay,
  type QuietBar,
  quietBars,
  type RowGame,
  withChosenDay
} from '@/lib/explore-board'
import { useFavorites } from '@/lib/favorites'
import {
  applyShortcut,
  defaultShortcuts,
  RADII,
  searchRadius,
  shortcutLabel,
  shortcutOn
} from '@/lib/filters'
import { useSafeAreaInsets } from '@/lib/insets'
import { readTodayCode } from '@/lib/maintenance'
import {
  expandGroup,
  frameRegion,
  hoodNames,
  indexCache,
  type Layer,
  type MapBar,
  mapLayers,
  type Region
} from '@/lib/map-layers'
import { MAP_STYLE } from '@/lib/map-style'
import { useOnline } from '@/lib/query-client'
import { trpc } from '@/lib/trpc'

/*
 * "Explorar" (2d e 2e do design): o mapa dos bares com jogo por perto, o
 * cabeçalho com a saudação, os filtros em chips de vidro, a lista numa folha
 * que arrasta; a barra de abas e o menu "Você" ficam em `_layout`. O mapa
 * é o nativo: Apple Maps apagado no iOS, Google Maps com as cores da Onside
 * no Android (`lib/map-style.ts`).
 */

/** O dia de hoje em Brasília, como a régua recebe (`AAAA-MM-DD`). */
const today = () => brasiliaDay(Date.now())

/** Um bar da lista: com o jogo (régua) ou sem jogo marcado. */
type AnyBar = BoardBar | QuietBar

/**
 * Saudação e lugar cabem nos 40 pt do avatar até 1,1×: o cabeçalho tem medida
 * fixa sobre o mapa (atalhos, folha e câmera contam a partir dele), e acima
 * disso a segunda linha empurraria o título para cima dos atalhos.
 */
const HEAD_FONT_SCALE = 1.1

export default function Explore() {
  const router = useRouter()
  // As peças que o passeio guiado cerca (rodada 5, 3b).
  const tourGames = useTourTarget('jogos')
  const tourSheet = useTourTarget('folha')
  const tourFilters = useTourTarget('filtros')
  const tourDays = useTourTarget('dias')
  const insets = useSafeAreaInsets()
  const palette = usePalette()
  const session = authClient.useSession()
  const soon = useSoon()
  const tabSpace = useTabBarSpace()
  const layout = useLayout()
  // A área do app (no Android em tela grande, sem a barra de tarefas).
  const { width, height } = layout
  const navInsets = useNavInsets()
  // Celular (e Duo fechado): o mapa na tela toda e a lista numa folha. No
  // tablet e no dobrável aberto (T1 do design adaptativo), a lista à esquerda
  // e o mapa ao lado (`split`), ou o mapa em cima e a lista numa folha
  // embaixo (`stack`, rodada 9).
  const phone = layout.kind === 'phone' || layout.kind === 'duoClosed'
  const stack = layout.kind === 'stack'
  // Meio dobrado na mesa (Duo em laptop, Flex Mode): o mapa em cima, a lista
  // embaixo da dobra. Tela de fora do Flip: só o bar mais perto (`Cover`).
  const table = layout.kind === 'table'
  // Tablet deitado (iPad, Galaxy Tab; rodada 9): tocar no bar da lista o
  // escolhe, com o contorno acid, e o mapa centra na gota dele; tocar de novo
  // abre a página. No dobrável aberto e no Duo, a página do bar abre na outra
  // metade, no lugar do mapa, sem nada atravessando a dobra.
  const tablet =
    layout.kind === 'split' &&
    (layout.nav === 'rail' || (layout.nav === 'float' && Platform.OS === 'ios'))
  const besideList = layout.kind === 'split' && !tablet
  const cover = layout.kind === 'cover'
  // O dobrável aberto tem a lista mais justa (12 dos lados, não 22).
  const pad = stack
    ? 24
    : Platform.OS === 'android' && layout.nav === 'float'
      ? 12
      : 22
  useStatusBar(palette.dark ? 'light' : 'dark')

  // De onde a busca parte: o aparelho (se já deu permissão), a cidade do
  // perfil ou São Paulo. Localização, filtros e folha vêm do estado que
  // outras telas também leem (filtros, atalhos, busca com IA).
  const state = useExploreState()
  const { device, district, liveOnly, filters } = state
  // Sem conta: sem cidade do perfil nem preferências (o app abre aberto).
  const fan = useFan()
  const withAccount = useWithAccount()
  const { center, city: cityData, known, reading: city } = useSearchOrigin()
  const radiusKm = searchRadius(filters, session.data?.user.searchRadiusKm ?? 3)
  // "Ampliar" dobra o raio só nesta visita; o do perfil não muda.
  const wider = Math.min(radiusKm * 2, SEARCH_RADIUS_MAX_KM)

  const favorites = useFavorites()
  // Atalhos do topo do mapa (19e): os da pessoa, ou os padrão com o esporte
  // principal dela.
  const sportList = useQuery(trpc.pubs.getSports.queryOptions())
  const prefs = useQuery({
    ...trpc.pubs.getMyPreferences.queryOptions(),
    enabled: fan
  })
  const sports = sportList.data ?? []
  const shortcuts =
    state.shortcuts ?? defaultShortcuts(prefs.data?.[0]?.sport.slug ?? null)

  // A busca começa pelo jogo (rodada 1 do redesign): a régua do dia traz os
  // jogos perto e os bares de cada um, como no web do torcedor
  // (`lib/explore-board.ts`). O dia vem dos filtros; sem dia, hoje.
  const day = filters.date ?? today()
  const boardInput = { ...center, radiusKm, day }
  const board = useQuery({
    ...trpc.pubs.gameBoard.queryOptions(boardInput),
    enabled: known,
    // Trocar um filtro mantém a lista e os pinos de antes até chegar a nova,
    // em vez de piscar "Buscando bares…".
    placeholderData: keepPreviousData
  })
  // "Ver meu código" (26a): o código de hoje guardado no aparelho, o mesmo da
  // manutenção; sem ele, o botão sai.
  // Sem a cidade a régua nem chega a ser pedida: a falha dela já é a da tela, e
  // com ela de volta a régua sai sozinha.
  const origin = known ? board : city
  const failed = isLost(origin)
  const retry = () => origin.refetch()
  const retrying = board.isFetching || city.isFetching
  const saved = failed ? readTodayCode(session.data?.user.id) : null
  const codeOnDevice = saved
    ? () =>
        router.push({
          pathname: '/codigo/[eventId]',
          params: { eventId: saved.eventId }
        })
    : undefined
  const now = Date.now()
  const sportSlug =
    sports.find((sport) => sport.id === filters.sportId)?.slug ?? null
  const row = gameRow(
    board.data?.games ?? [],
    sportSlug,
    now,
    filters.league ?? null
  )
  const liveGames = row.filter((game) => game.live)
  const liveCount = liveGames.length
  // A régua de distância do chip (TestFlight 14, 6B): as paradas da folha
  // de filtros, cada uma com quantos bares a lista teria, contados da régua do
  // maior raio. Ela também guarda o jogo escolhido onde ele não passa no raio.
  const [ruler, setRuler] = useState(false)
  const profileKm = session.data?.user.searchRadiusKm ?? 3
  const radii = [...new Set([...RADII, profileKm, radiusKm])].sort(
    (a, b) => a - b
  )
  const widest = radii[radii.length - 1] ?? radiusKm
  const rulerBoard = useQuery({
    ...trpc.pubs.gameBoard.queryOptions({ ...boardInput, radiusKm: widest }),
    enabled: known && (ruler || state.game !== null)
  })
  const rulerRow = gameRow(
    rulerBoard.data?.games ?? [],
    sportSlug,
    now,
    filters.league ?? null
  )
  const found = chosenGame(row, state.game, rulerRow)
  // Enquanto a régua do maior raio não responde, o escolhido que saiu do raio
  // (de 3 km para 1 km, antes de ela chegar) fica, sem bares: não vira "Todos"
  // por um instante. Com a resposta, sai se a data ou os filtros o tiraram.
  const [held, setHeld] = useState<RowGame | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando o escolhido muda
  useEffect(() => {
    if (found) setHeld(found)
  }, [found?.key])
  const game =
    found ??
    (held && held.key === state.game && rulerBoard.isPending
      ? { ...held, bars: [] }
      : undefined)
  // O escolhido não passa neste raio: a folha continua nele, sem bares.
  const away = !liveOnly && !!game && !row.some((g) => g.key === game.key)
  // Na fileira ele fica logo depois do "Todos", que é como se sai dele.
  const strip = liveOnly ? liveGames : away ? [game, ...row] : row
  // "Todos" (TestFlight 17): nenhum jogo escolhido, os bares de todos os
  // jogos do dia, cada um uma vez. É como a folha abre.
  const all = !liveOnly && !game && row.length > 0
  // "Ao vivo" (3c): um cartão escuro por jogo rolando, com os bares dele.
  const choice = {
    amenities: filters.amenities,
    liveOnly,
    game: game?.key ?? null
  }
  const bars = listedBars(row, choice)
  // Um bar com dois jogos ao vivo aparece nos dois: conta uma vez.
  const count = distinctBars(bars)
  // Com menos de cinco bares no jogo, a lista continua com os bares perto
  // sem jogo marcado (decisão do dono em 21/10/2026), fora do "Ao vivo" e
  // sem "Só bares com jogo publicado". No "Todos" eles vêm sempre: são os
  // bares do dia que faltam.
  const few =
    !!board.data && !liveOnly && !filters.gamesOnly && bars.length < FEW_BARS
  const withQuiet = few || (all && !filters.gamesOnly)
  const nearby = useQuery({
    ...trpc.pubs.barsWithoutGame.queryOptions(boardInput),
    enabled: known && withQuiet,
    placeholderData: keepPreviousData
  })
  const quiet = withQuiet
    ? quietBars(nearby.data ?? [], filters.amenities, bars)
    : []
  // Nenhum jogo no raio, ou não o escolhido (fora do "Ao vivo"): o vazio 4A,
  // com o raio maior e o próximo dia com jogo.
  const noGames = !!board.data && !liveOnly && (away || row.length === 0)
  // O ganho do "Ampliar", em número: quantos bares a mais passam o jogo.
  const widerBoard = useQuery({
    ...trpc.pubs.gameBoard.queryOptions({ ...boardInput, radiusKm: wider }),
    enabled: known && (few || noGames) && wider > radiusKm
  })
  // Pela mesma regra da lista, que é a que a folha mostra depois do toque.
  const widerGain =
    widerBoard.data && (all || game)
      ? Math.max(
          0,
          distinctBars(
            listedBars(
              gameRow(
                widerBoard.data.games,
                sportSlug,
                now,
                filters.league ?? null
              ),
              choice
            )
          ) - count
        )
      : null
  // Sem jogo nenhum, o ganho são os bares com qualquer jogo no raio maior.
  const widerAny = widerBoard.data
    ? new Set(
        gameRow(widerBoard.data.games, sportSlug, now, filters.league ?? null)
          .flatMap((g) => barsOfGame(g, filters.amenities))
          .map((bar) => bar.barId)
      ).size
    : null
  const rulerCounts = rulerBoard.data
    ? barsByRadius(rulerRow, choice, radii)
    : null
  const gameDays = useQuery({
    ...trpc.pubs.gameDays.queryOptions({
      lat: center.lat,
      lng: center.lng,
      radiusKm,
      // O esporte e o campeonato da régua, senão o dia conta jogo de outro.
      sportId: filters.sportId ?? undefined,
      championship: filters.league ?? undefined,
      amenities: filters.amenities.length ? filters.amenities : undefined
    }),
    // A lista do dia mostra a semana com os números: no celular, sempre.
    enabled: known && (noGames || phone)
  })
  const nextDay = gameDays.data ? nextGameDay(gameDays.data, day) : null

  const open = (bar: AnyBar) => {
    // Nome e foto vão junto: a página desenha o topo antes da resposta.
    const params = {
      id: bar.barId,
      km: String(bar.distanceKm),
      name: bar.name,
      photo: bar.photoUrl ?? undefined,
      // Distância do aparelho, não do centro da cidade: vale "N min a pé".
      walk: device ? '1' : undefined
    }
    if (tablet && selected !== bar.barId) return pick(bar)
    if (!besideList) return router.push({ pathname: '/bar/[id]', params })
    // Tocar de novo no bar aberto volta ao mapa.
    if (state.beside?.id === bar.barId) return state.setBeside(null)
    haptic.select()
    state.setBeside(params)
  }
  // "Vou assistir aqui" no próximo jogo do bar (o card ao lado no 13″, a
  // tela de fora do Flip).
  const go = (bar: BoardBar) =>
    withAccount(
      () =>
        router.push({
          pathname: '/vou/[barId]',
          params: { barId: bar.barId, eventId: bar.eventId }
        }),
      { kind: 'vou', barId: bar.barId, eventId: bar.eventId }
    )
  // Bar da resposta da busca com IA que a busca daqui não tem: sem o card da
  // folha (ele é da busca), o toque na gota abre a página dele direto.
  const openAnswer = (bar: ChatBar) =>
    router.push({
      pathname: '/bar/[id]',
      params: {
        id: bar.id,
        km: bar.distanceKm === null ? undefined : String(bar.distanceKm),
        name: bar.name,
        photo: bar.photoUrl ?? undefined,
        walk: device ? '1' : undefined
      }
    })

  // A folha: alta (lista inteira), no meio (como abre: só o título e um
  // card, para sobrar mapa, 20d) e baixa (só o título). A alta para 20 pt
  // abaixo da fileira de jogos (`.sheet` alta do redesign, top 250): o dia e
  // os jogos continuam à mão.
  const top = insets.top + HEAD + 20
  const [selected, setSelected] = useState<string | null>(null)
  // Em pé, onde acaba a busca por cima do mapa (a faixa livre começa ali).
  const [headBottom, setHeadBottom] = useState(220)
  // O jogo tocado em "O jogo de hoje" chega pela URL (`?jogo=`).
  const { jogo, de } = useLocalSearchParams<{
    jogo?: string
    de?: string
  }>()
  const { setGame } = state
  useEffect(() => {
    if (!jogo) return
    setGame(jogo)
    setSelected(null)
  }, [jogo, setGame])
  // Nada para listar: a folha desce até o título e o mapa fica com a tela
  // (TestFlight, 08/12/2026). Voltando a ter bar, ela volta ao meio.
  // Só com os sem jogo já lidos: a folha não desce e sobe de volta quando eles
  // chegam.
  const nothing =
    phone &&
    (failed ||
      (!!board.data &&
        (!few || (nearby.isFetched && !nearby.isPlaceholderData)) &&
        bars.length + quiet.length === 0))
  // A altura do vazio 4A (o raio, o texto e as saídas) ou do "Sinal caiu",
  // medida na tela.
  const [emptyHeight, setEmptyHeight] = useState(0)
  // Sem conta, o convite para criar uma vem abaixo do vazio e entra no teto.
  const [nudgeHeight, setNudgeHeight] = useState(0)
  const showsEmpty = nothing && (failed || noGames)
  // Sem o vazio 4A, a folha descida até o título escondia o porquê atrás das
  // abas: ele vai na linha, que fica sempre à vista (dono, 17/12/2026).
  const blank = nothing && !showsEmpty
  // Com o jogo escolhido fora do raio o convite sai: com a régua aberta a
  // folha subia por cima da fileira de jogos, onde está a volta ao "Todos".
  // Com a folha no título ele também sai: ficava apagado atrás das abas.
  const nudge = !fan && !failed && !(showsEmpty && away) && !blank
  // A régua aberta fica no vazio também (build 16: arrastar até um raio sem
  // bares não pode tirá-la da mão): a folha sobe a altura dela.
  const [rulerHeight, setRulerHeight] = useState(0)
  // O cabeçalho da folha (alça, título e a linha de baixo) e a fileira de
  // chips, medidos: com a fonte grande os dois crescem, e o porquê do vazio
  // quebra a linha.
  const [headHeight, setHeadHeight] = useState(0)
  const [chipsHeight, setChipsHeight] = useState(0)
  // O que vem embaixo dos chips: a régua (também no "Ao vivo" sem bar que
  // case), o vazio e, sem conta, o convite.
  const below = [
    ruler ? rulerHeight : 0,
    showsEmpty ? emptyHeight : 0,
    showsEmpty && emptyHeight && nudge ? nudgeHeight : 0
  ].filter(Boolean)
  // O título, a linha e os chips (~136 pt em 1×, medidos: crescem com a
  // fonte grande e com o porquê do vazio em duas linhas), as peças de baixo,
  // cada uma a 12 da anterior (e a primeira a mais 4, o pé da fileira de
  // chips), e a última acima da barra de abas.
  const emptyRest =
    height -
    top -
    tabSpace -
    (headHeight && chipsHeight ? headHeight + chipsHeight + 14 : 152) -
    below.reduce((sum, piece) => sum + piece + 12, below.length ? 4 : 0)
  // Com o vazio, a folha não sobe além dele: aberta inteira, sobrava a
  // tela toda em branco embaixo do "Mudar filtros" (TestFlight 13). Com a
  // régua e o convite ela passa do topo de sempre (negativo): cortar em zero
  // deixava o convite atrás das abas ao tocar no cabeçalho.
  const floor = showsEmpty && emptyHeight ? emptyRest : 0
  // No meio, a borda da folha fica a 372 pt do pé da tela (20a, 20b; 296
  // antes): título, chips e o primeiro bar inteiro acima das abas (7B).
  const snaps = [
    floor,
    Math.max(floor, height - top - 372),
    height - top - 150 - tabSpace
  ]
  // A parada vale na altura em que foi medida: dobrar o aparelho volta ao meio.
  // Se só o cabeçalho mudou (a faixa "Sem internet"), a folha fica onde estava
  // na tela (em tela baixa, até abrir de vez); aberta, acompanha.
  const rest = state.resting?.height === height ? state.resting : null
  const resting = rest
    ? rest.top && Math.max(floor, rest.top + rest.head - top)
    : snaps[1]
  const { setResting } = state
  const expanded = resting === 0
  const reduced = useReducedMotion()

  // Onde o mapa fica: a tela toda no celular; ao lado da lista no `split`
  // (sob a navegação do Duo, à direita); de borda a borda em cima no `stack`,
  // com a busca por cima e a folha da lista subindo sobre a base dele.
  // A câmera (abrir no raio, recentrar, abrir grupo) conta sobre esta área.
  const mapBox =
    phone || cover
      ? { left: 0, width, height }
      : table
        ? { left: 0, width, height: layout.split }
        : stack
          ? {
              left: navInsets.left,
              width: width - navInsets.left - navInsets.right,
              height: Math.round(height * 0.52)
            }
          : {
              // Do outro lado da dobra, quando há uma (livro, Fold aberto).
              left: navInsets.left + layout.split + layout.gap,
              width: width - navInsets.left - layout.split - layout.gap,
              height
            }
  // A faixa livre do mapa: no celular, entre os chips e a folha no meio.
  // Fixa: mudar o enquadramento a cada ponto da folha recentrava o mapa por
  // cima da mola. No `split`, entre a barra de status e a barra flutuante.
  const padding =
    phone || cover
      ? {
          top: insets.top + HEAD,
          bottom: height - (top + snaps[1])
        }
      : table
        ? // Os chips passam por cima do mapa, no topo.
          { top: insets.top + 64, bottom: 16 }
        : stack
          ? // A busca, os dias e os jogos por cima; a folha sobe 24 na base.
            { top: headBottom + 12, bottom: SHEET_OVER + 16 }
          : {
              top: insets.top + 16,
              bottom:
                (layout.nav === 'float' ? navInsets.bottom : insets.bottom) + 16
            }
  // A câmera abre no raio da pessoa (20d, regra 01): o círculo do raio na
  // faixa livre entre os chips e a folha. Nunca a cidade inteira. Abre no
  // zoom de bairro (20a); tocar num grupo leva ao de rua (20b).
  const screen = {
    width: mapBox.width,
    height: mapBox.height,
    top: padding.top,
    bottom: padding.bottom
  }
  const band = mapBox.height - padding.top - padding.bottom
  const shift = mapBox.height / 2 - (padding.top + band / 2)
  // O raio inteiro na faixa livre, em toda tela (rodada 9: no iPad e no
  // dobrável também, com o círculo tracejado).
  const region = frameRegion(
    { ...center, kmTall: radiusKm * 2, kmWide: radiusKm * 2 },
    screen
  )
  const map = useRef<MapView>(null)
  const online = useOnline()
  const frameRadius = () =>
    map.current?.animateToRegion(region, reduced ? 0 : 400)
  // A região à vista decide grupos, pontos e rótulos (Rodada 20).
  const [view, setView] = useState<Region>(region)
  const [indexOf] = useState(indexCache)
  // Os sem jogo entram no mapa como ponto oco, fora dos grupos e dos rótulos.
  const listed = [...bars, ...quiet]
  const chosen = listed.find((bar) => bar.barId === selected) ?? null
  // O jogo de cada bar da lista: o escolhido, ou no "Ao vivo" o dele.
  const gameOf = (bar: AnyBar) =>
    'eventId' in bar
      ? liveOnly || all
        ? row.find((g) => g.bars.some((b) => b.eventId === bar.eventId))
        : game
      : undefined
  const toMapBar = (bar: AnyBar): MapBar => {
    const its = gameOf(bar)
    return {
      id: bar.barId,
      name: bar.name,
      lat: bar.latitude,
      lng: bar.longitude,
      live: its?.live ?? false,
      elite: 'elite' in bar && bar.elite,
      distanceKm: bar.distanceKm,
      next: its ? Date.parse(its.startsAt) : Number.POSITIVE_INFINITY,
      // A pílula do ao vivo leva o nome (21a).
      label: bar.name
    }
  }
  // Os bares da resposta do "Ver no mapa" da busca com IA entram como gotas
  // até a pessoa mexer na busca ou voltar ao raio (`answer`).
  // Bar da resposta que o Explorar tem como "sem jogo" também vira gota: como
  // ponto oco, o "Ver no mapa" parecia não mostrar todos (TestFlight 17).
  const answerIds = new Set((state.answer ?? []).map((bar) => bar.id))
  const mapBars = [
    ...bars.map(toMapBar),
    ...answerPins(state.answer ?? [], new Set(bars.map((bar) => bar.barId)))
  ]
  const quietPins = quiet
    .filter((bar) => !answerIds.has(bar.barId))
    .map(toMapBar)
  // O índice dos grupos sem o bar tocado: ele nunca entra em grupo.
  const index = indexOf(mapBars.filter((b) => b.id !== selected))
  const chosenBar =
    [...mapBars, ...quietPins].find((b) => b.id === selected) ?? null
  const layers = mapLayers(
    index,
    chosenBar,
    view,
    mapBox,
    phone ? insets.top + HEAD + 20 : padding.top,
    phone ? top + snaps[1] : mapBox.height - padding.bottom
  )
  // 13″ e Tab S11 Ultra deitados: o bar tocado vai num card ao lado da lista,
  // sobre o mapa (a01p, a01u), e a gota dele fica sem o balão.
  const detail = layout.wide && layout.kind === 'split' ? chosen : null
  // O que vai na gota: a pílula do ao vivo, ou o balão do bar tocado.
  const dropProps = (
    layer: Exclude<Layer, { kind: 'group' }>
  ): {
    live: boolean
    label?: string
    callout?: { name: string; when: string | null }
  } => {
    if (layer.kind === 'label') return { live: true, label: layer.bar.name }
    if (layer.kind !== 'selected' || detail) return { live: layer.bar.live }
    const tapped = listed.find((b) => b.barId === layer.id)
    const its = tapped ? gameOf(tapped) : undefined
    // "HOJE 21:30 · 450 m", "SÁB 21:30 · 1,2 km" ou "AO VIVO" (21a, 3b).
    const when = its
      ? `${dayLabel(its.startsAt, now)
          .split(',')[0]
          ?.replace('.', '')
          .toLocaleUpperCase('pt-BR')} ${formatTime(its.startsAt)}`
      : null
    return {
      live: layer.bar.live,
      callout: {
        name: layer.bar.name,
        when: !its
          ? null
          : layer.bar.live
            ? 'AO VIVO'
            : `${when} · ${distance(layer.bar.distanceKm)}`
      }
    }
  }
  // Bar escolhido na lista do tablet: o mapa centra na gota (300 ms) no
  // meio da faixa livre.
  const pick = (bar: AnyBar) => {
    haptic.select()
    setSelected(bar.barId)
    map.current?.animateToRegion(
      {
        ...view,
        longitude: bar.longitude,
        latitude: bar.latitude - (shift * view.latitudeDelta) / mapBox.height
      },
      reduced ? 0 : 300
    )
  }
  const dimmed = (layer: Layer) =>
    selected !== null && layer.kind !== 'selected'
  const tapLayer = (layer: Layer) => {
    haptic.select()
    if (layer.kind === 'group') {
      // Aproxima com o grupo na faixa livre, não no meio da tela (atrás da
      // folha), com o mesmo deslocamento da câmera de abertura.
      const next = expandGroup(index, layer, view, mapBox.width)
      return map.current?.animateToRegion(
        {
          ...next,
          latitude: next.latitude - (shift * next.latitudeDelta) / mapBox.height
        },
        reduced ? 0 : 350
      )
    }
    const bar = listed.find((b) => b.barId === layer.id)
    if (!bar) {
      const answered = state.answer?.find((b) => b.id === layer.id)
      if (answered) openAnswer(answered)
      return
    }
    if (layer.kind === 'selected') return open(bar)
    setSelected(bar.barId)
    // A folha sobe 40 pt com o card (20c): bar perto da borda dela, ou do
    // cabeçalho, ficaria coberto. A câmera desliza só o bastante para ele
    // cair no meio da faixa livre, junto com a folha.
    const y =
      ((view.latitude + view.latitudeDelta / 2 - bar.latitude) /
        view.latitudeDelta) *
      mapBox.height
    // Abaixo dos chips sobra lugar para a gota grande e o balão (105 pt).
    const ceiling = (phone ? insets.top + HEAD + 24 : padding.top) + 105
    // No celular o cartão flutuante (3b) ocupa uns 330 pt acima das abas.
    const floor = phone
      ? height - tabSpace - 400
      : mapBox.height - padding.bottom - 24
    if (y < ceiling || y > floor) {
      const target = (ceiling + floor) / 2
      map.current?.animateToRegion(
        {
          ...view,
          latitude:
            view.latitude - ((y - target) / mapBox.height) * view.latitudeDelta
        },
        reduced ? 0 : 300
      )
    }
  }
  // No iPhone Duo, abrir ou fechar leva o app para a outra tela, e o mapa da
  // Apple fica em branco na tela nova: nasce outro, onde a pessoa estava (`view`).
  const mapKey = layout.kind === 'duoClosed' ? 'fora' : 'dentro'
  // O mapa só aceita `animateToRegion` depois de pronto: a localização que
  // chegava antes disso se perdia, e o Explorar ficava na cidade do perfil. O
  // pronto é de cada mapa: o novo do Duo abria longe, sem o raio na tela.
  const [readyMap, setReadyMap] = useState<string | null>(null)
  const mapReady = readyMap === mapKey
  // Enquadra quando o mapa fica pronto, quando o centro muda, quando chega a
  // primeira resposta e quando a tela gira ou o dobrável abre (a caixa do
  // mapa muda); não a cada filtro, que desfaria o arrasto que a pessoa fez.
  const framed = board.data !== undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: só centro, mapa pronto, primeira resposta e caixa do mapa
  useEffect(() => {
    if (mapReady) frameRadius()
  }, [mapReady, center.lat, center.lng, framed, layout.kind, mapBox.width])
  // "Ver no mapa" da busca (19b) e da busca com IA (WEB-432): o quadro
  // pedido na faixa livre, como o raio.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando o foco muda
  useEffect(() => {
    const { focus } = state
    if (!mapReady || !focus) return
    map.current?.animateToRegion(frameRegion(focus, screen), reduced ? 0 : 500)
    state.setFocus(null)
  }, [mapReady, state.focus])
  // "Ampliar" reenquadra quando os bares do raio novo chegam, não no toque:
  // antes disso a região sairia dos bares antigos.
  const framedRadius = useRef(radiusKm)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando a resposta do raio novo chega
  useEffect(() => {
    if (!mapReady || board.isPlaceholderData) return
    if (framedRadius.current === radiusKm) return
    framedRadius.current = radiusKm
    frameRadius()
  }, [mapReady, board.data, radiusKm])

  // Enquanto a busca nova não chega, a lista de antes fica esmaecida: diz que
  // vai mudar sem piscar "Buscando bares…".
  const stale = board.isPlaceholderData
  const fresh = useSharedValue(1)
  useEffect(() => {
    fresh.set(withTiming(stale ? 0.5 : 1, { duration: 150, easing: EASE }))
  }, [stale, fresh])
  const listFade = useAnimatedStyle(() => ({ opacity: fresh.get() }))

  // Vindo de "O jogo de hoje", a folha sobe de baixo, a borda por onde é
  // arrastada (mola sem passo além); com menos movimento, já parada.
  const [arriving] = useState(de === 'hoje' && phone && !reduced)
  const y = useSharedValue(arriving ? height - top : resting)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só na chegada
  useEffect(() => {
    // Depois do fade da troca, para a subida ser vista.
    if (arriving)
      y.set(
        withDelay(
          FADE_MS,
          withSpring(resting, { duration: 300, dampingRatio: 1 })
        )
      )
  }, [])
  // A outra aba pode ter movido a folha: esta acompanha ao voltar.
  // Na chegada a mola da subida é quem leva a folha ao lugar.
  const synced = useRef(arriving)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando a folha assenta
  useEffect(() => {
    if (synced.current) {
      synced.current = false
      return
    }
    if (Math.abs(y.get() - resting) > 1) y.set(resting)
  }, [resting])
  const start = useSharedValue(0)
  const scrollY = useSharedValue(0)
  // A barra de abas do iOS 26 apaga o que passa por baixo dela (scroll edge
  // effect) com a posição que a lista tinha no último layout. A folha anda por
  // transform, que não refaz layout: aberta do zero e puxada para cima, a
  // lista ficava apagada onde a barra estava com a folha no meio. Cada parada
  // mexe 1 pt na lista, fora da tela, para a barra recalcular.
  const [rests, setRests] = useState(0)
  const rested = (to: number) => {
    setResting({ top: to, head: top, height })
    setRests((count) => count + 1)
  }
  /** A mola da folha; quando assenta, a tela fica sabendo onde parou. */
  const settle = (to: number, velocity = 0) => {
    'worklet'
    y.set(
      withSpring(
        to,
        { duration: 300, dampingRatio: 0.8, velocity, overshootClamping: true },
        (done) => {
          if (done) scheduleOnRN(rested, to)
        }
      )
    )
  }
  const nearest = (value: number) => {
    'worklet'
    let target = snaps[0]
    for (const snap of snaps)
      if (Math.abs(snap - value) < Math.abs(target - value)) target = snap
    return target
  }
  // Elástico da Apple: quanto mais passa da ponta, mais resiste.
  const rubber = (over: number) => {
    'worklet'
    return (over * height * 0.55) / (height + 0.55 * Math.abs(over))
  }
  const follow = (translationY: number) => {
    'worklet'
    const next = start.get() + translationY
    y.set(
      next < snaps[0]
        ? snaps[0] - rubber(snaps[0] - next)
        : next > snaps[2]
          ? snaps[2] + rubber(next - snaps[2])
          : next
    )
  }
  const release = (velocityY: number) => {
    'worklet'
    // Um peteleco basta: a velocidade escolhe o lado antes da distância.
    settle(nearest(y.get() + velocityY * 0.15), velocityY)
  }
  // O cabeçalho da folha arrasta sempre. Tocar sem arrastar a reassenta.
  const pan = Gesture.Pan()
    .maxPointers(1)
    .onBegin(() => {
      cancelAnimation(y)
      start.set(y.get())
    })
    .onUpdate((event) => follow(event.translationY))
    .onEnd((event, ok) => release(ok ? event.velocityY : 0))
    .onFinalize((_, success) => {
      if (!success) settle(nearest(y.get()))
    })
  // A lista: com a folha aberta, rola; puxada para baixo no topo, desce a
  // folha. No meio, arrastá-la move a folha (a rolagem só vale aberta).
  const scroll = Gesture.Native()
  const dragging = useSharedValue(false)
  const listPan = Gesture.Pan()
    .simultaneousWithExternalGesture(scroll)
    .maxPointers(1)
    .onBegin(() => {
      cancelAnimation(y)
      start.set(y.get())
      dragging.set(false)
    })
    .onUpdate((event) => {
      const open = start.get() <= 0
      if (!open || (scrollY.get() <= 0 && event.translationY > 0)) {
        dragging.set(true)
        follow(event.translationY)
      }
    })
    .onEnd((event, ok) => {
      if (dragging.get()) release(ok ? event.velocityY : 0)
    })
    .onFinalize((_, success) => {
      // O dedo parou a mola e o gesto não vingou: a folha não fica no meio do
      // caminho. Toque com ela já parada não mexe em nada.
      const to = nearest(y.get())
      if (!success && y.get() !== to) settle(to)
    })
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y)
  })
  const sheet = useAnimatedStyle(() => ({
    transform: [{ translateY: y.get() }]
  }))
  // No meio, o primeiro bar inteiro e os seguintes apagados, espiando acima
  // da barra de abas: diz que a lista continua. Puxar acende (TestFlight 14,
  // 7B, no lugar do degradê que escondia o card).
  // Aberta (snaps[0]) os cards ficam inteiros, mesmo em tela baixa, em que o
  // meio fica a menos de 120 pt dela.
  const peekFrom = Math.max(snaps[0], snaps[1] - 120)
  const peekTo = Math.max(peekFrom + 1, snaps[1] - 8)
  const peek = useAnimatedStyle(() => ({
    opacity: interpolate(
      y.get(),
      [peekFrom, peekTo],
      [1, PEEK_OPACITY],
      Extrapolation.CLAMP
    )
  }))
  // Tocar num bar no celular (3b): a folha desce e dá lugar ao cartão
  // flutuante dele; soltar a traz de volta ao meio.
  // Segue o bar que está na lista: escolhido num jogo que saiu da tela
  // (outro jogo, outro dia) não esconde a folha.
  const showsFloat = phone && chosen !== null
  const placed = useRef(arriving)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando a escolha muda
  useEffect(() => {
    // Na chegada, a subida já leva a folha ao meio.
    if (placed.current) {
      placed.current = false
      return
    }
    if (showsFloat) settle(height - top)
    else if (!expanded) settle(snaps[1])
  }, [showsFloat])
  const focused = useIsFocused()
  const wasNothing = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando a lista esvazia ou enche
  useEffect(() => {
    // A troca só é anotada à vista, para a mudança feita em /filtros contar na
    // volta.
    if (!focused) return
    const changed = wasNothing.current !== nothing
    wasNothing.current = nothing
    // Sem nada na lista, toda medida nova reposiciona: o vazio medido, a
    // régua aberta e também fechada (no Ao vivo sem bar não há vazio medido, e
    // fechar a régua deixava a folha alta).
    if (!changed && !nothing) return
    if ((!expanded || floor) && !showsFloat)
      settle(nothing ? emptyRest : snaps[1])
    // A folha acompanha, senão o "Mudar filtros" ficava atrás da barra
    // (TestFlight 13). O convite de conta mede depois do vazio e sobe a folha do mesmo jeito.
  }, [nothing, emptyRest, focused])

  const place = district ?? cityData?.name ?? 'São Paulo'
  // O dia escolhido além dos quatro (a busca abre um jogo de sábado) entra
  // no fim da fileira, para a régua dizer em que dia está.
  const days = withChosenDay(dayChoices(today()), filters.date)
  const weekDays = withChosenDay(dayChoices(today(), 7), filters.date)
  const chooseDay = (next: string) => {
    state.setGame(null)
    state.setFilters({ ...filters, date: next === today() ? null : next })
  }

  const glassTone = palette.dark ? 'dark' : 'light'
  const fade = palette.dark ? '18,18,15' : '241,238,230'

  // A coluna da lista no tablet: o título, a linha compacta numa coluna
  // estreita e a largura de cada card nas duas colunas em pé.
  const titleSize = stack
    ? height >= TALL
      ? 52
      : width < 800
        ? 40
        : 44
    : layout.wide
      ? 44
      : 34
  const column = (mapBox.width - 2 * pad - 12) / 2

  // Em pé e na mesa, os cards em duas colunas (`columns` é a largura de
  // uma). Com um bar aberto ao lado, ele fica marcado na lista (a02).
  const beside = besideList ? state.beside : null
  // O voltar do Android fecha o bar aberto ao lado antes de sair da aba.
  const { setBeside } = state
  useEffect(() => {
    if (!beside) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setBeside(null)
      return true
    })
    return () => sub.remove()
  }, [beside, setBeside])
  const columns = stack ? column : table ? (width - 40 - 12) / 2 : 0
  // A lista (telas 3 e 3c): os bares do jogo em cartões compactos, os sem
  // jogo depois do corte e, no "Ao vivo", um cartão escuro por jogo.
  const cardGame = (its: RowGame | undefined) =>
    its && (its.live ? its.title : `${formatTime(its.startsAt)} · ${its.title}`)
  const boardCard = (bar: BoardBar) => (
    <BoardCard
      bar={bar}
      live={gameOf(bar)?.live ?? false}
      game={all ? cardGame(gameOf(bar)) : undefined}
      favorite={favorites.ids.has(bar.barId)}
      chosen={beside?.id === bar.barId || (tablet && selected === bar.barId)}
      near={!!device}
      onFavorite={() => favorites.toggle(bar.barId)}
      onPress={() => open(bar)}
    />
  )
  const quietCard = (bar: QuietBar) => (
    <QuietCard
      bar={bar}
      favorite={favorites.ids.has(bar.barId)}
      onFavorite={() => favorites.toggle(bar.barId)}
      onPress={() => open(bar)}
      chosen={tablet && selected === bar.barId}
    />
  )
  const cell = columns ? { width: columns } : styles.full
  const cards = liveOnly
    ? liveGames.flatMap((live) => {
        const its = barsOfGame(live, filters.amenities)
        if (!its.length) return []
        return [
          <View key={`ao-vivo:${live.key}`} style={styles.full}>
            <LiveGroupHead
              title={live.title}
              started={formatTime(live.startsAt)}
            />
          </View>,
          ...its.map((bar) => (
            <View key={bar.eventId} style={cell}>
              {boardCard(bar)}
            </View>
          ))
        ]
      })
    : [
        ...bars.map((bar) => (
          <View key={bar.eventId} style={cell}>
            {boardCard(bar)}
          </View>
        )),
        ...(quiet.length
          ? [
              <View key="corte" style={styles.full}>
                <QuietDivider alone={bars.length === 0} />
              </View>
            ]
          : []),
        ...quiet.map((bar) => (
          <View key={`sem:${bar.barId}`} style={cell}>
            {quietCard(bar)}
          </View>
        ))
      ]

  // O topo (tela 3): a marca, a busca e "Entrar" (com conta, o sino); embaixo,
  // o dia e a fileira de jogos.
  const topRow = (
    <View style={styles.topRow}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel="Onside"
        style={styles.mark}
      >
        <OnsideMark size={32} color={palette.ink} dot={palette.live} />
      </View>
      {/* O dia mora dentro da busca no celular (TestFlight 13, opção A). */}
      <View
        style={[
          styles.search,
          { backgroundColor: palette.card, shadowColor: palette.drop },
          phone && styles.searchWithDay
        ]}
      >
        <Pressable
          accessibilityRole="search"
          accessibilityLabel="Buscar time, bar ou bairro"
          onPress={() => router.push('/busca')}
          style={styles.searchTap}
        >
          <Icon name="search" size={20} color={palette.muted} />
          <Text
            numberOfLines={1}
            style={[
              text(phone ? 15 : 15.5, 'Regular', 1.3),
              { color: palette.muted, flexShrink: 1 }
            ]}
            maxFontSizeMultiplier={HEAD_FONT_SCALE}
          >
            Time, bar ou bairro
          </Text>
        </Pressable>
        {phone ? (
          <View ref={tourDays} collapsable={false}>
            <DayPill
              days={weekDays}
              counts={gameDays.data}
              value={day}
              onChange={chooseDay}
            />
          </View>
        ) : null}
      </View>
      {fan ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Avisos"
          onPress={() => router.push('/avisos')}
          style={[styles.round, { backgroundColor: palette.card }]}
        >
          <Icon
            name="bell"
            size={19}
            color={palette.ink}
            accent={palette.dark ? ACID : LIVE}
          />
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          onPress={() => withAccount(() => {})}
          style={[styles.enter, { backgroundColor: palette.ink }]}
        >
          <Text
            style={[text(14.5, 'Bold', 1.3), { color: palette.bg }]}
            maxFontSizeMultiplier={HEAD_FONT_SCALE}
          >
            Entrar
          </Text>
        </Pressable>
      )}
    </View>
  )
  const dayRow = (
    <View ref={tourDays} collapsable={false}>
      <DayRow days={days} value={day} onChange={chooseDay} />
    </View>
  )
  const gameStrip = (
    <GameRow
      games={strip}
      gutter={phone || table ? 16 : pad}
      chosen={liveOnly ? undefined : game?.key}
      all={
        liveOnly
          ? undefined
          : {
              bars: barCount(row, filters.amenities),
              games: row.length
            }
      }
      onChoose={(key) => {
        if (liveOnly) state.setLiveOnly(false)
        setSelected(null)
        state.setGame(key)
      }}
    />
  )

  // O título da folha: o jogo em Anton, ou "Rolando agora" no "Ao vivo".
  const sheetTitleNow = liveOnly ? (
    <Text numberOfLines={1} style={[styles.sheetTitle, { color: palette.ink }]}>
      ROLANDO <Text style={{ color: palette.live }}>AGORA</Text>
    </Text>
  ) : all ? (
    <Text numberOfLines={1} style={[styles.sheetTitle, { color: palette.ink }]}>
      JOGOS DE{' '}
      {(weekDays.find((d) => d.day === day)?.label ?? 'hoje').toLocaleUpperCase(
        'pt-BR'
      )}
    </Text>
  ) : game ? (
    <GameTitle
      title={game.title}
      size={34}
      color={palette.ink}
      accent={palette.dark ? ACID : palette.live}
    />
  ) : (
    <Text numberOfLines={1} style={[styles.sheetTitle, { color: palette.ink }]}>
      {/* A régua não veio (26a), ou ainda vem: a pergunta de sempre. */}
      {!board.data
        ? 'ONDE VAI SER?'
        : quiet.length
          ? 'BARES PERTO DE VOCÊ'
          : 'NADA NA TELA'}
    </Text>
  )
  // Trocar o jogo é só estado: o título faz crossfade (150 ms).
  const sheetTitle = (
    <Animated.View
      key={
        liveOnly
          ? 'ao-vivo'
          : all
            ? 'todos'
            : (game?.key ?? (board.data ? 'nada' : 'buscando'))
      }
      entering={SWAP}
    >
      {sheetTitleNow}
    </Animated.View>
  )
  // Sem rede (rodada 7, 14j): a hora do jogo e de quando a lista foi salva.
  const savedAt = board.dataUpdatedAt
    ? formatTime(new Date(board.dataUpdatedAt))
    : null
  // O vazio na linha: nada rolando no raio, ou os filtros tiraram todos. Com
  // um jogo só à vista, o nome dele; com vários, nenhum.
  const lone = liveOnly
    ? liveGames.length === 1
      ? liveGames[0]
      : undefined
    : game
  const loneWords = lone ? eventWords(lone.sport.slug) : null
  const blankLine =
    liveOnly && liveGames.length === 0
      ? `nada ao vivo agora até ${radiusKm} km`
      : `nenhum bar ${loneWords ? `${loneWords.ofThis} ${loneWords.one} ` : ''}com esses filtros`
  // Releitura que falhou também mostra o que estava salvo, e diz de quando é.
  const sheetLineText =
    (!online || board.isRefetchError) && savedAt
      ? blank
        ? `${blankLine} · salvo às ${savedAt}`
        : `${game ? `${formatTime(game.startsAt)} · ` : ''}salvo às ${savedAt}`
      : blank
        ? blankLine
        : liveOnly
          ? `${eventCount(liveGames.map((g) => g.sport.slug))} · ${count} ${count === 1 ? 'bar' : 'bares'} até ${radiusKm} km`
          : all
            ? `${eventCount(row.map((g) => g.sport.slug))} · ${bars.length} ${bars.length === 1 ? 'bar' : 'bares'} até ${radiusKm} km`
            : game
              ? sheetLine(game, bars.length, radiusKm)
              : board.data
                ? `nada na tela ${day === today() ? 'hoje' : 'neste dia'} até ${radiusKm} km`
                : failed
                  ? `até ${radiusKm} km`
                  : 'buscando o que passa…'

  // Os filtros moram depois do resultado (tela 3): todos, o raio, "Ao vivo"
  // (só com jogo rolando) e os atalhos.
  const chipItems = (
    <>
      <SheetChip
        icon="pin"
        // Abre os filtros (o desenho não tem o botão próprio).
        label={`Até ${radiusKm.toLocaleString('pt-BR')} km`}
        on
        // No celular, a régua na folha; no resto, a folha de filtros.
        onPress={() => (phone ? setRuler(!ruler) : router.push('/filtros'))}
      />
      {/* No celular o chip da distância abre a régua: a folha de filtros
          inteira fica no chip dela. */}
      {phone ? (
        <SheetChip
          icon="sliders"
          label="Filtros"
          on={false}
          onPress={() => router.push('/filtros')}
        />
      ) : null}
      {/* Sem a localização, a busca parte da cidade: "Trocar cidade". */}
      {device ? null : (
        <SheetChip
          icon="map"
          label={known ? `${place} · trocar` : 'Trocar cidade'}
          on={false}
          onPress={() => router.push('/cidade')}
        />
      )}
      {liveCount || liveOnly ? (
        <SheetChip
          live
          label={liveCount ? `Ao vivo · ${liveCount}` : 'Ao vivo'}
          on={liveOnly}
          onPress={() => {
            setSelected(null)
            state.setLiveOnly(!liveOnly)
          }}
        />
      ) : null}
      {shortcuts.map((key) => {
        const shown = shortcutLabel(key, sports)
        // O dia já tem a fileira dele.
        if (!shown || key === 'hoje' || key === 'amanha') return null
        return (
          <SheetChip
            key={key}
            icon={shown.icon}
            label={shown.label}
            on={shortcutOn(key, filters, sports, now)}
            onPress={() =>
              state.setFilters(applyShortcut(key, filters, sports, now))
            }
            onLongPress={() => router.push('/atalhos')}
          />
        )
      })}
    </>
  )
  const empty = liveOnly
    ? 'Nada ao vivo agora por perto.'
    : row.length === 0 && !game
      ? `Nada na tela ${day === today() ? 'hoje' : 'neste dia'} num raio de ${radiusKm} km.`
      : `Nenhum bar ${eventWords(game?.sport.slug).ofThis} ${eventWords(game?.sport.slug).one} com esses filtros.`
  const listBody = (content: ReactNode, grid?: object) => (
    <>
      {failed ? (
        <View
          onLayout={(e) =>
            setEmptyHeight(Math.ceil(e.nativeEvent.layout.height))
          }
        >
          <ErrorState
            kind="signal"
            title="Não deu pra carregar os bares."
            error={origin.error}
            onRetry={retry}
            retrying={retrying}
            onCode={codeOnDevice}
            // No celular a folha sobe até caber o cartão, e só ele.
            ghosts={!phone}
            style={{ paddingTop: 4, paddingBottom: phone ? 4 : 24 }}
          />
        </View>
      ) : !board.data ? (
        <Text style={[text(14), styles.note, { color: palette.muted }]}>
          Buscando o que passa…
        </Text>
      ) : noGames && quiet.length === 0 ? (
        <NoGamesBlock
          km={radiusKm}
          wider={wider > radiusKm ? wider : null}
          gain={game ? widerGain : widerAny}
          dayText={day === today() ? 'hoje' : 'neste dia'}
          nextDay={game ? null : (nextDay?.label ?? null)}
          game={game ? { sport: game.sport.slug, empty } : undefined}
          onWiden={() => state.setFilters({ ...filters, radius: wider })}
          onDay={() => {
            if (!nextDay) return
            state.setGame(null)
            state.setFilters({ ...filters, date: nextDay.day })
          }}
          onFilters={() => router.push('/filtros')}
          onLayout={setEmptyHeight}
        />
      ) : bars.length + quiet.length === 0 ? (
        blank ? null : (
          <Text style={[text(14), styles.note, { color: palette.muted }]}>
            {empty}
          </Text>
        )
      ) : (
        <Animated.View style={[{ gap: 12 }, grid, listFade]}>
          {content}
        </Animated.View>
      )}
      {stale ? (
        <Text
          style={[
            text(13.5, 'Regular', 1.3),
            styles.end,
            { color: palette.muted }
          ]}
        >
          Buscando no raio de {radiusKm} km…
        </Text>
      ) : few &&
        board.data &&
        wider > radiusKm &&
        widerGain !== 0 &&
        !(noGames && quiet.length === 0) ? (
        // "Ampliar" (3c): o ganho em número, não um link.
        <WidenBlock
          km={wider}
          gain={widerGain}
          sport={game?.sport.slug}
          anyGame={all}
          onWiden={() => state.setFilters({ ...filters, radius: wider })}
        />
      ) : board.data && bars.length + quiet.length > 0 ? (
        <ListEnd
          count={count + quiet.length}
          km={radiusKm}
          wider={wider > radiusKm ? wider : null}
          onWiden={() => state.setFilters({ ...filters, radius: wider })}
        />
      ) : null}
      {nudge && board.data ? (
        <View
          onLayout={(e) =>
            setNudgeHeight(Math.ceil(e.nativeEvent.layout.height))
          }
        >
          <AccountNudge onPress={() => router.push('/profile')} />
        </View>
      ) : null}
    </>
  )

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      {/* O mapa fica sempre neste lugar da árvore: girar o tablet ou abrir o
          dobrável só muda a caixa dele, sem remontar (a posição, os pinos e
          o bar tocado continuam onde estavam), em 250 ms (rodada 9). */}
      <Animated.View
        pointerEvents="box-none"
        layout={phone || cover || reduced ? undefined : RESIZE}
        style={
          // Na tela de fora do Flip o mapa fica por baixo da foto do bar:
          // abrir o celular o mostra como estava.
          phone || cover
            ? StyleSheet.absoluteFill
            : table
              ? [styles.mapTop, { height: mapBox.height }]
              : stack
                ? [
                    styles.mapTop,
                    {
                      left: mapBox.left,
                      width: mapBox.width,
                      height: mapBox.height
                    }
                  ]
                : [styles.mapSide, { left: mapBox.left }]
        }
      >
        <View
          style={[
            StyleSheet.absoluteFill,
            // Sem rede (rodada 7, 14j): o mapa não atualiza, então apaga a 60%.
            !online && { opacity: 0.6 }
          ]}
        >
          <MapView
            key={mapKey}
            ref={map}
            onMapReady={() => setReadyMap(mapKey)}
            // A região que o mapa informa vem com o `mapPadding` misturado; os
            // cantos de verdade da tela vêm de `getMapBoundaries`.
            onRegionChangeComplete={() => {
              map.current
                ?.getMapBoundaries()
                .then(({ northEast: ne, southWest: sw }) =>
                  setView({
                    latitude: (ne.latitude + sw.latitude) / 2,
                    longitude: (ne.longitude + sw.longitude) / 2,
                    latitudeDelta: ne.latitude - sw.latitude,
                    longitudeDelta: ne.longitude - sw.longitude
                  })
                )
                .catch(() => {})
            }}
            // Tocar no mapa fora de um marcador solta o bar escolhido.
            onPress={(e) => {
              if (e.nativeEvent.action === 'marker-press' || !selected) return
              setSelected(null)
            }}
            style={StyleSheet.absoluteFill}
            initialRegion={view}
            mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
            customMapStyle={palette.dark ? MAP_STYLE.dark : MAP_STYLE.light}
            userInterfaceStyle={palette.dark ? 'dark' : 'light'}
            showsPointsOfInterests={false}
            showsCompass={false}
            showsTraffic={false}
            pitchEnabled={false}
            toolbarEnabled={false}
          >
            {/* O raio de busca em volta de onde a busca parte (você, ou a
                cidade do perfil). */}
            <RadiusCircle
              center={{ latitude: center.lat, longitude: center.lng }}
              km={radiusKm}
              dark={palette.dark}
            />
            {device ? (
              <Marker
                coordinate={{ latitude: device.lat, longitude: device.lng }}
                anchor={{ x: 0.5, y: 0.5 }}
                // Um marcador só e parado: acompanhar a vista garante que o ponto
                // apareça mesmo quando chega depois do mapa.
                tracksViewChanges
                // Por baixo dos bares, como no design.
                zIndex={0}
                // O halo é largo (46 pt): tocar nele passa para o mapa, que solta
                // o bar tocado, em vez de engolir o toque.
                onPress={() => setSelected(null)}
              >
                <MeDot />
              </Marker>
            ) : null}
            {hoodNames(
              bars.map((bar) => ({
                neighborhood: bar.neighborhood,
                lat: bar.latitude,
                lng: bar.longitude
              })),
              layers,
              view,
              mapBox,
              phone ? insets.top + HEAD + 20 : padding.top
            ).map((hood) => (
              <MapMarker
                key={`hood:${hood.name}`}
                draw={`${palette.dark}`}
                coordinate={{ latitude: hood.lat, longitude: hood.lng }}
                anchor={{ x: 0.5, y: 0.5 }}
                tappable={false}
                zIndex={0}
              >
                <Text
                  style={[
                    styles.hoodName,
                    {
                      color: palette.dark
                        ? 'rgba(241,238,230,.5)'
                        : 'rgba(18,18,15,.55)'
                    }
                  ]}
                >
                  {hood.name}
                </Text>
              </MapMarker>
            ))}
            {quietPins
              .filter((bar) => bar.id !== selected)
              .map((bar) => (
                <MapMarker
                  key={`quiet:${bar.id}`}
                  draw={String(palette.dark)}
                  coordinate={{ latitude: bar.lat, longitude: bar.lng }}
                  anchor={{ x: 0.5, y: 0.5 }}
                  zIndex={0}
                  onPress={() => tapLayer({ kind: 'point', id: bar.id, bar })}
                >
                  <QuietDot dark={palette.dark} />
                </MapMarker>
              ))}
            {layers.map((layer) =>
              layer.kind === 'group' ? (
                <MapMarker
                  key={layer.id}
                  draw={`${layer.count}:${layer.live}:${layer.elite}:${dimmed(layer)}`}
                  coordinate={{ latitude: layer.lat, longitude: layer.lng }}
                  anchor={{ x: 0.5, y: 0.5 }}
                  zIndex={2}
                  onPress={() => tapLayer(layer)}
                >
                  <View style={dimmed(layer) && { opacity: 0.45 }}>
                    <MapGroup
                      count={layer.count}
                      live={layer.live}
                      elite={layer.elite > 0}
                      dark={palette.dark}
                    />
                  </View>
                </MapMarker>
              ) : (
                <MapMarker
                  // Mudou o tipo (gota, gota com pílula, tocado), nasce outro
                  // marcador: no Apple Maps, mudar o tamanho e o `centerOffset` de
                  // um marcador vivo o deixava fora do lugar, e o `zIndex` só vale
                  // na criação (o tocado precisa ficar por cima de tudo).
                  key={`${layer.kind}:${layer.id}`}
                  // Mudou o desenho (gota virou rótulo, o tema): redesenha.
                  draw={`${layer.kind}:${layer.bar.live}:${layer.bar.elite}:${palette.dark}:${dimmed(layer)}`}
                  coordinate={{
                    latitude: layer.bar.lat,
                    longitude: layer.bar.lng
                  }}
                  anchor={dropBox(dropProps(layer)).anchor}
                  centerOffset={dropBox(dropProps(layer)).centerOffset}
                  zIndex={
                    layer.kind === 'selected'
                      ? 3
                      : layer.kind === 'label'
                        ? 2
                        : 1
                  }
                  onPress={() => tapLayer(layer)}
                >
                  {/* Com um bar tocado, os outros apagam para 45% (3b). */}
                  <View style={dimmed(layer) && { opacity: 0.45 }}>
                    <MapDrop
                      elite={layer.bar.elite}
                      dark={palette.dark}
                      {...dropProps(layer)}
                    />
                  </View>
                </MapMarker>
              )
            )}
          </MapView>
        </View>
        {phone || cover ? null : (
          // Recentrar e aproximar (a01): embaixo à direita, acima da barra
          // flutuante quando ela passa sobre o mapa; no Duo, embaixo à
          // esquerda, longe da faixa.
          <View
            style={[
              styles.mapControls,
              layout.nav === 'duoRail' ? { left: 16 } : { right: 16 },
              {
                bottom: stack
                  ? SHEET_OVER + 16
                  : table
                    ? 16
                    : layout.nav === 'float'
                      ? navInsets.bottom + 14
                      : insets.bottom + 20
              }
            ]}
          >
            <ScalePress
              accessibilityRole="button"
              accessibilityLabel="Voltar para perto de você"
              onPress={() => {
                setSelected(null)
                state.clearAnswer()
                frameRadius()
              }}
            >
              <Glass
                tone={glassTone}
                interactive
                style={[styles.round, styles.round46]}
              >
                <Icon
                  name="pin"
                  size={18}
                  color={palette.ink}
                  accent={palette.dark ? ACID : LIVE}
                />
              </Glass>
            </ScalePress>
            <ScalePress
              accessibilityRole="button"
              accessibilityLabel="Aproximar"
              onPress={() =>
                map.current?.animateToRegion(
                  {
                    ...view,
                    latitudeDelta: view.latitudeDelta / 2,
                    longitudeDelta: view.longitudeDelta / 2
                  },
                  reduced ? 0 : 300
                )
              }
            >
              <Glass
                tone={glassTone}
                interactive
                style={[styles.round, styles.round46]}
              >
                <Icon name="plus" size={18} color={palette.ink} />
              </Glass>
            </ScalePress>
          </View>
        )}
        {detail ? (
          // O bar tocado ao lado (13″ e Tab S11 Ultra deitados): o card e o
          // "Vou assistir aqui", sem sair do mapa. Entra deslizando, sem
          // fade: o card tem vidro.
          <Animated.View
            key={detail.barId}
            entering={reduced ? undefined : DETAIL_IN}
            style={[
              styles.detail,
              { top: insets.top + 6, right: navInsets.right + 20 }
            ]}
          >
            {'eventId' in detail ? boardCard(detail) : quietCard(detail)}
            {'eventId' in detail ? (
              <PillButton
                label="Vou assistir aqui"
                leading="ticket"
                height={52}
                onPress={() => go(detail)}
              />
            ) : null}
          </Animated.View>
        ) : null}
      </Animated.View>

      {phone ? (
        <>
          {/* O papel cobre o topo e se desfaz até o mapa, como no design
              (`.ex-top`): opaco até 74% do topo, nada no pé dos jogos. */}
          {/* Sem a fileira de jogos, o papel só cobre a busca e se desfaz
              sobre os dias: o resto da faixa é mapa. */}
          <LinearGradient
            pointerEvents="none"
            colors={[`rgba(${fade},1)`, `rgba(${fade},1)`, `rgba(${fade},0)`]}
            locations={strip.length ? [0, 0.74, 1] : [0, 0.6, 1]}
            style={[
              styles.fade,
              {
                height: insets.top + (strip.length ? HEAD + 14 : 130)
              }
            ]}
          />

          <View
            style={[
              styles.head,
              { top: insets.top + 8, right: 16 + navInsets.right }
            ]}
          >
            {topRow}
          </View>
          <View
            ref={tourGames}
            collapsable={false}
            style={[
              styles.chips,
              { top: insets.top + 68, right: navInsets.right }
            ]}
          >
            {gameStrip}
          </View>

          <Animated.View
            ref={tourSheet}
            style={[
              styles.sheet,
              { top, right: navInsets.right, backgroundColor: palette.sheet },
              palette.dark && styles.sheetDark,
              sheet
            ]}
          >
            {/* Acima do topo de sempre (o vazio com a régua e o convite, ou o
                elástico do arrasto), a folha não pode descobrir o mapa no pé. */}
            <View
              pointerEvents="none"
              style={[styles.sheetFoot, { backgroundColor: palette.sheet }]}
            />
            {/* Volta para o seu raio (20a): fica acima da folha e anda com ela. */}
            {expanded ? null : (
              <ScalePress
                accessibilityRole="button"
                accessibilityLabel="Voltar para perto de você"
                containerStyle={styles.recenter}
                onPress={() => {
                  setSelected(null)
                  state.clearAnswer()
                  frameRadius()
                }}
              >
                <Glass
                  tone={glassTone}
                  interactive
                  style={[styles.round, styles.round44]}
                >
                  <Icon
                    name="pin"
                    size={18}
                    color={palette.ink}
                    accent={palette.dark ? ACID : LIVE}
                  />
                </Glass>
              </ScalePress>
            )}
            <GestureDetector gesture={pan}>
              <View
                onLayout={(e) =>
                  setHeadHeight(Math.ceil(e.nativeEvent.layout.height))
                }
              >
                {/* O desenho não tem "Lista": quem não arrasta abre e fecha
                    pela alça, com o leitor de tela. */}
                <View
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={expanded ? 'Ver o mapa' : 'Abrir a lista'}
                  onAccessibilityTap={() => {
                    if (chosen) setSelected(null)
                    settle(resting <= snaps[0] ? snaps[1] : snaps[0])
                  }}
                  style={[styles.grabber, { backgroundColor: palette.grabber }]}
                />
                <View style={styles.sheetHead}>
                  <View style={{ flex: 1, minWidth: 0 }}>{sheetTitle}</View>
                </View>
                <Text
                  // O porquê do vazio só aparece aqui: quebra a linha em vez de
                  // cortar com a fonte grande, e a folha sobe o que ela crescer.
                  numberOfLines={blank ? undefined : 1}
                  // "ao vivo · começou 16:00 · só 2 bares até 3 km" não cabe
                  // em 390.
                  adjustsFontSizeToFit={!blank}
                  minimumFontScale={0.8}
                  style={[
                    styles.sheetLine,
                    { color: palette.muted, paddingHorizontal: 16 }
                  ]}
                >
                  {sheetLineText}
                </Text>
              </View>
            </GestureDetector>
            <GestureDetector gesture={listPan}>
              <GestureDetector gesture={scroll}>
                <Animated.ScrollView
                  style={{ marginBottom: rests % 2 }}
                  onScroll={onScroll}
                  scrollEventThrottle={16}
                  scrollEnabled={expanded}
                  bounces={false}
                  contentContainerStyle={{
                    paddingHorizontal: 16,
                    paddingTop: 2,
                    // A barra fica por cima e, no meio, a folha passa da tela: o
                    // último card sobe acima da barra, e no meio também acima
                    // do que a folha tem fora da tela. Aberta, nada sobra depois
                    // do fim da lista (TestFlight 14).
                    paddingBottom: tabSpace + 16 + resting,
                    gap: 12
                  }}
                  showsVerticalScrollIndicator={false}
                >
                  {chosen ? null : (
                    <View
                      ref={tourFilters}
                      collapsable={false}
                      onLayout={(e) =>
                        setChipsHeight(Math.ceil(e.nativeEvent.layout.height))
                      }
                    >
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginHorizontal: -16, flexGrow: 0 }}
                        contentContainerStyle={styles.sheetChips}
                      >
                        {chipItems}
                      </ScrollView>
                    </View>
                  )}
                  {/* A régua do chip de distância abre aqui, na folha, sem
                      cobrir o mapa (TestFlight 14, 6B). */}
                  {ruler && !chosen ? (
                    <Animated.View
                      entering={RULER_IN}
                      exiting={RULER_OUT}
                      onLayout={(e) =>
                        setRulerHeight(Math.ceil(e.nativeEvent.layout.height))
                      }
                    >
                      <RadiusRuler
                        radii={radii}
                        counts={rulerCounts}
                        value={radiusKm}
                        onChange={(km) =>
                          state.setFilters({
                            ...filters,
                            radius: km === profileKm ? null : km
                          })
                        }
                      />
                    </Animated.View>
                  ) : null}
                  {/* A lista desliza quando a régua abre ou fecha, em vez de
                      pular os 150 pt dela de uma vez. */}
                  <Animated.View
                    layout={reduced ? undefined : RESIZE}
                    style={{ gap: 12 }}
                  >
                    {listBody(
                      // Bar tocado no mapa (20c): a folha troca para o card dele.
                      chosen
                        ? 'eventId' in chosen
                          ? boardCard(chosen)
                          : quietCard(chosen)
                        : cards.map((card, i) =>
                            // No "Ao vivo" o primeiro é o título do jogo: o
                            // primeiro bar também fica inteiro.
                            i < (liveOnly ? 2 : 1) ? (
                              card
                            ) : (
                              <Animated.View key={card.key} style={peek}>
                                {card}
                              </Animated.View>
                            )
                          )
                    )}
                  </Animated.View>
                </Animated.ScrollView>
              </GestureDetector>
            </GestureDetector>
          </Animated.View>
          {/* Sem fundo atrás da barra de vidro, a lista que rola por baixo
              aparece borrada nela: a faixa da cor da folha fica fixa no pé. */}
          {/* Sem nada na lista a folha desce até a barra: a faixa cobriria
              os chips. */}
          {layout.nav === 'tabs' && !chosen && !nothing ? (
            <View
              pointerEvents="none"
              // Começa no topo da barra, que fica 13 abaixo do `tabSpace`.
              style={[styles.veil, { top: height - tabSpace + 13 - BAR_VEIL }]}
            >
              <LinearGradient
                colors={[
                  palette.dark ? 'rgba(22,22,19,0)' : 'rgba(241,238,230,0)',
                  palette.sheet
                ]}
                style={{ height: BAR_VEIL }}
              />
              <View style={{ flex: 1, backgroundColor: palette.sheet }} />
            </View>
          ) : null}
          {chosen ? (
            <View
              style={[
                styles.floatSpot,
                {
                  // No celular, 104 do pé (`.qbt9`): 20 acima da barra de abas.
                  bottom: phone ? 104 : tabSpace + 12,
                  right: 12 + navInsets.right
                }
              ]}
            >
              <BarFloat
                key={chosen.barId}
                bar={chosen}
                game={gameOf(chosen)}
                favorite={favorites.ids.has(chosen.barId)}
                onFavorite={() => favorites.toggle(chosen.barId)}
                onClose={() => setSelected(null)}
                onOpen={() => open(chosen)}
                onGo={() => 'eventId' in chosen && go(chosen)}
              />
            </View>
          ) : null}
        </>
      ) : cover ? (
        <Cover
          bars={bars}
          gameOf={gameOf}
          searching={!board.data}
          failed={
            failed ? (
              <ErrorState
                title="Não deu pra carregar os bares."
                error={origin.error}
                onRetry={retry}
                retrying={retrying}
              />
            ) : null
          }
          onOpen={open}
          onGo={go}
        />
      ) : table ? (
        // Meio dobrado na mesa (a01d, a01g): os chips sobre o mapa, e a
        // lista em duas colunas na metade de baixo.
        <>
          <View
            ref={tourGames}
            collapsable={false}
            style={[styles.chips, { top: insets.top + 12 }]}
          >
            {gameStrip}
          </View>
          <View
            style={[
              styles.pane,
              styles.tablePane,
              {
                top: layout.split + layout.gap,
                backgroundColor: palette.bg
              }
            ]}
          >
            {sheetTitle}
            <Text style={[styles.sheetLine, { color: palette.muted }]}>
              {sheetLineText}
            </Text>
            <View ref={tourFilters} collapsable={false}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0, marginHorizontal: -20 }}
                contentContainerStyle={[
                  styles.sheetChips,
                  { paddingHorizontal: 20 }
                ]}
              >
                {chipItems}
              </ScrollView>
            </View>
            <View ref={tourSheet} collapsable={false} style={{ flex: 1 }}>
              <ScrollView
                style={{ flex: 1, marginHorizontal: -20 }}
                contentContainerStyle={{
                  paddingHorizontal: 20,
                  paddingTop: 2,
                  paddingBottom: navInsets.bottom + 24,
                  gap: 12
                }}
                showsVerticalScrollIndicator={false}
              >
                {listBody(cards, styles.grid)}
              </ScrollView>
            </View>
          </View>
        </>
      ) : (
        // Tablet e dobrável aberto: a coluna da lista (à esquerda do mapa), ou
        // em pé a folha que sobe sobre a base do mapa.
        <Animated.View
          pointerEvents="box-none"
          layout={reduced ? undefined : RESIZE}
          style={[
            styles.pane,
            {
              left: navInsets.left,
              // 44 do topo, como no design, abaixo da barra de status.
              paddingTop: Math.max(44, insets.top + 12),
              paddingHorizontal: pad,
              gap: stack ? 16 : 14
            },
            stack
              ? {
                  right: navInsets.right,
                  top: mapBox.height - SHEET_OVER,
                  paddingTop: 24,
                  backgroundColor: palette.bg,
                  borderTopLeftRadius: 28,
                  borderTopRightRadius: 28
                }
              : { width: layout.split }
          ]}
        >
          {stack ? null : (
            <>
              {topRow}
              {dayRow}
              <View
                ref={tourGames}
                collapsable={false}
                style={{ marginHorizontal: -pad }}
              >
                {gameStrip}
              </View>
            </>
          )}
          <View style={{ gap: 8 }}>
            <GameTitle
              title={
                liveOnly
                  ? 'Rolando agora'
                  : all
                    ? `Jogos de ${(weekDays.find((d) => d.day === day)?.label ?? 'hoje').toLocaleLowerCase('pt-BR')}`
                    : (game?.title ??
                      (failed ? 'Onde vai ser?' : 'Nada na tela'))
              }
              size={titleSize}
              color={palette.ink}
              accent={palette.dark ? ACID : palette.live}
            />
            <Text style={[styles.sheetLine, { color: palette.muted }]}>
              {sheetLineText}
            </Text>
          </View>
          <View ref={tourFilters} collapsable={false}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0, marginHorizontal: -pad }}
              contentContainerStyle={[
                styles.sheetChips,
                { paddingHorizontal: pad }
              ]}
            >
              {chipItems}
            </ScrollView>
          </View>
          <View ref={tourSheet} collapsable={false} style={{ flex: 1 }}>
            <ScrollView
              style={{ flex: 1, marginHorizontal: -pad }}
              contentContainerStyle={{
                paddingHorizontal: pad,
                paddingTop: 2,
                // A barra flutuante passa sobre a lista em pé; deitado, sobre o mapa.
                paddingBottom: (stack ? navInsets.bottom : insets.bottom) + 24,
                gap: 12
              }}
              showsVerticalScrollIndicator={false}
            >
              {/* Em pé, duas colunas (a01k, a01m, a01o). */}
              {listBody(cards, stack ? styles.grid : undefined)}
            </ScrollView>
          </View>
        </Animated.View>
      )}
      {stack ? (
        // Em pé, a busca, os dias e os jogos ficam por cima do mapa, como no
        // celular.
        <View
          pointerEvents="box-none"
          onLayout={(e) =>
            setHeadBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)
          }
          style={{
            position: 'absolute',
            top: 0,
            left: navInsets.left,
            right: navInsets.right,
            paddingTop: Math.max(44, insets.top + 12),
            paddingHorizontal: pad,
            gap: 16
          }}
        >
          {topRow}
          {dayRow}
          <View
            ref={tourGames}
            collapsable={false}
            style={{ marginHorizontal: -pad }}
          >
            {gameStrip}
          </View>
        </View>
      ) : null}
      {beside ? (
        // O bar aberto ao lado da lista (a02), no lugar do mapa, que continua
        // montado por baixo, onde estava.
        // No Duo a barra fica de pé na borda direita: a página acaba antes
        // dela, para o placar e o "Vou assistir aqui" não ficarem por baixo.
        <View
          style={[
            styles.beside,
            {
              left: mapBox.left,
              right: navInsets.right,
              backgroundColor: palette.bg
            }
          ]}
        >
          <BarDetail
            key={beside.id}
            {...beside}
            width={mapBox.width - navInsets.right}
            back={false}
          />
        </View>
      ) : null}
      {soon.toast}
    </View>
  )
}

/**
 * A faixa da cor da folha atrás da barra de abas sobe só isto acima dela:
 * mais alta, apagava o primeiro card na folha do meio (TestFlight 14, 7B).
 */
const BAR_VEIL = 20
/** Os cards depois do primeiro, com a folha no meio: espiam apagados. */
const PEEK_OPACITY = 0.6

/** O zoom de rua do design adaptativo (tiles do nível 15 a 410 px). */

/** Tablet em pé com mais altura que isto (13″, Tab S11 Ultra): mapa maior. */
const TALL = 1350
/**
 * Girar o tablet ou abrir o dobrável (rodada 9): só a caixa do mapa e da lista
 * muda, em 250 ms; com movimento reduzido, troca seca.
 */
const RESIZE = LinearTransition.duration(250).easing(EASE)
/** Quanto a folha da lista sobe sobre a base do mapa, em pé. */
const SHEET_OVER = 24

/** Abaixo disso, a lista do Explorar se completa com bares sem jogo. */
const FEW_BARS = 5

/**
 * O topo do celular (marca, busca com o dia e jogos) mede isto abaixo da área
 * segura: a faixa livre do mapa começa depois dele.
 */
const HEAD = 132
/** A régua de distância acende e apaga; a lista abaixo desliza (RESIZE). */
const RULER_IN = FadeIn.duration(180)
const RULER_OUT = FadeOut.duration(120)

/** O fade da troca de "O jogo de hoje" para o Explorar. */
const FADE_MS = 300

/**
 * A tela de fora do Z Flip 8 (a01j, regra 07): o bar mais perto com o jogo em
 * tela cheia e o "Vou" à direita, longe das câmeras (embaixo à esquerda).
 * Desliza para o próximo, até cinco. O mapa fica por baixo, para abrir o
 * celular e encontrá-lo como estava.
 */
function Cover({
  bars,
  gameOf,
  searching,
  failed,
  onOpen,
  onGo
}: {
  bars: BoardBar[]
  // No "Todos" cada bar é de um jogo; a capa não tem a fileira de jogos.
  gameOf: (bar: BoardBar) => RowGame | undefined
  searching: boolean
  /** O erro da régua, no lugar do "Buscando…". */
  failed: ReactNode
  onOpen: (bar: BoardBar) => void
  onGo: (bar: BoardBar) => void
}) {
  // A medida da própria tela (no emulador e na capa, a janela diz outra).
  const window = useWindowDimensions()
  const [{ width, height }, setSize] = useState({
    width: window.width,
    height: window.height
  })
  const insets = useSafeAreaInsets()
  const [page, setPage] = useState(0)
  const shown = bars.slice(0, 5)
  const bar = shown[Math.min(page, shown.length - 1)]
  const game = bar && gameOf(bar)
  if (!bar || !game)
    return (
      <View style={[StyleSheet.absoluteFill, styles.coverEmpty]}>
        {failed ?? (
          <Text style={[text(14, 'Regular', 1.4), styles.coverEmptyText]}>
            {searching
              ? 'Buscando o que passa…'
              : 'Nenhum bar por perto com algo marcado.'}
          </Text>
        )}
      </View>
    )
  const live = game.live
  const where = `${live ? 'Ao vivo' : formatTime(game.startsAt)} · ${distance(bar.distanceKm)}`
  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: '#2a2a25' }]}
      onLayout={(e) => setSize(e.nativeEvent.layout)}
    >
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) =>
          setPage(Math.round(e.nativeEvent.contentOffset.x / width))
        }
      >
        {shown.map((item) => (
          <Pressable
            key={item.eventId}
            accessibilityRole="button"
            accessibilityLabel={item.name}
            onPress={() => onOpen(item)}
            style={{ width, height }}
          >
            <Photo
              uri={item.photoUrl}
              name={item.name}
              style={StyleSheet.absoluteFill}
              big
            />
            <LinearGradient
              colors={[
                'rgba(18,18,15,.55)',
                'rgba(18,18,15,.15)',
                'rgba(18,18,15,.92)'
              ]}
              locations={[0, 0.35, 0.75]}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.coverText}>
              <Text style={styles.coverKicker} numberOfLines={1}>
                {(gameOf(item)?.title ?? '').toLocaleUpperCase('pt-BR')}
              </Text>
              <Text
                style={styles.coverName}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {item.name}
              </Text>
              <Text
                style={[text(13, 'Regular', 1.3), { color: '#d6d3cb' }]}
                numberOfLines={1}
              >
                {[
                  item.going ? `${item.going.count} vão` : item.neighborhood,
                  item.offer
                    ? item.offer.charAt(0).toLocaleLowerCase('pt-BR') +
                      item.offer.slice(1)
                    : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
      <View
        pointerEvents="none"
        // 26 do topo, como no design, abaixo da barra de status se houver.
        style={[styles.coverTop, { top: Math.max(26, insets.top + 8) }]}
      >
        {/* O selo reto do design (a01j), vermelho ao vivo. */}
        <View
          style={[
            styles.coverBadge,
            { backgroundColor: live ? LIVE : 'rgba(18,18,15,.7)' }
          ]}
        >
          {live ? <View style={styles.coverDot} /> : null}
          <Text style={[text(11.5, 'Bold', 1.2), { color: PAPER }]}>
            {where}
          </Text>
        </View>
        {shown.length > 1 ? (
          <View style={styles.coverDots}>
            {shown.map((item) => (
              <View
                key={item.eventId}
                style={[
                  styles.coverPage,
                  item.eventId === bar.eventId && styles.coverPageOn
                ]}
              />
            ))}
          </View>
        ) : null}
      </View>
      {shown.length > 1 ? (
        <Text
          pointerEvents="none"
          style={[text(11, 'Regular', 1.35), styles.coverHint]}
        >
          Deslize para o próximo bar
        </Text>
      ) : null}
      <ScalePress
        accessibilityRole="button"
        accessibilityLabel={`Vou assistir no ${bar.name}`}
        containerStyle={styles.coverGoSpot}
        onPress={() => {
          haptic.select()
          onGo(bar)
        }}
      >
        <View style={styles.coverGo}>
          <Icon name="ticket" size={24} color={INK} accent={INK} />
          <Text style={[text(12.5, 'Bold', 1.2), { color: INK }]}>Vou</Text>
        </View>
      </ScalePress>
    </View>
  )
}

/**
 * O card do bar tocado ao lado entra deslizando 24 pt da direita, numa mola
 * sem passo além. Sem fade: o card tem vidro, que some com opacidade animada.
 */
const DETAIL_IN: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: { transform: [{ translateX: 24 }] },
    animations: {
      transform: [
        { translateX: withSpring(0, { duration: 300, dampingRatio: 1 }) }
      ]
    }
  }
}

const styles = StyleSheet.create({
  pane: { position: 'absolute', top: 0, bottom: 0 },
  beside: { position: 'absolute', top: 0, bottom: 0, right: 0 },
  coverEmpty: {
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32
  },
  coverEmptyText: { color: PAPER, textAlign: 'center' },
  coverText: { position: 'absolute', left: 22, right: 22, bottom: 118, gap: 4 },
  coverKicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    color: ACID
  },
  coverName: {
    fontFamily: 'Anton',
    fontSize: 40,
    color: PAPER,
    textTransform: 'uppercase',
    marginTop: 2,
    marginVertical: -10
  },
  coverTop: {
    position: 'absolute',
    left: 22,
    right: 22,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  coverBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 3
  },
  coverDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: PAPER },
  coverDots: { flexDirection: 'row', gap: 5 },
  coverPage: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(241,238,230,.35)'
  },
  coverPageOn: { width: 16, backgroundColor: ACID },
  coverHint: {
    position: 'absolute',
    left: 150,
    right: 118,
    bottom: 40,
    color: 'rgba(241,238,230,.6)'
  },
  coverGoSpot: { position: 'absolute', right: 20, bottom: 22 },
  coverGo: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    shadowColor: '#000',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 4, height: 4 },
    elevation: 6
  },
  tablePane: {
    left: 0,
    right: 0,
    paddingTop: 14,
    paddingHorizontal: 20,
    gap: 12
  },
  section: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline'
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  full: { width: '100%' },
  mapSide: { position: 'absolute', top: 0, bottom: 0, right: 0 },
  mapTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  mapControls: { position: 'absolute', gap: 10 },
  round46: { width: 46, height: 46, borderRadius: 23 },
  detail: { position: 'absolute', width: 360, gap: 12 },
  recenter: { position: 'absolute', top: -58, right: 14 },
  floatSpot: { position: 'absolute', left: 12 },
  round44: { width: 44, height: 44, borderRadius: 22 },
  hoodName: {
    fontFamily: 'Anton',
    fontSize: 13,
    textTransform: 'uppercase',
    letterSpacing: 0.5
  },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
  head: { position: 'absolute', left: 16, right: 16, gap: 10 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  mark: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center'
  },
  search: {
    flex: 1,
    minWidth: 0,
    height: 48,
    borderRadius: 24,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  // O dia encosta na borda direita da busca, 7 pt de folga como a cápsula.
  searchWithDay: { paddingRight: 7 },
  searchTap: {
    flex: 1,
    minWidth: 0,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  sheetLine: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 13.5,
    paddingBottom: 14
  },
  sheetChips: { gap: 8, paddingHorizontal: 16, paddingBottom: 4 },
  // Encolhe com nome longo em vez de empurrar a busca e o sino para fora.
  who: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center'
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 4,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 3, height: 3 }
  },
  avatarText: {
    fontFamily: 'Anton',
    fontSize: 17,
    color: ACID,
    marginVertical: -5
  },
  place: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  // `.b-ink.b-sm`: 40 de altura e a sombra preta de 4.
  enter: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  title: {
    fontFamily: 'Anton',
    fontSize: 40,
    letterSpacing: -0.8,
    marginVertical: -10
  },
  chips: { position: 'absolute', left: 0, right: 0, flexGrow: 0 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: -6 },
    elevation: 12
  },
  veil: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  sheetFoot: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '100%',
    height: 200
  },
  sheetDark: {
    shadowOpacity: 0.7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,.06)'
  },
  grabber: {
    width: 38,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    marginTop: 8
  },
  sheetHead: {
    paddingTop: 10,
    paddingHorizontal: 16,
    paddingBottom: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12
  },
  sheetTitle: {
    fontFamily: 'Anton',
    fontSize: 34,
    letterSpacing: -0.5,
    flexShrink: 1,
    marginVertical: -8.2
  },
  note: {
    paddingVertical: 24,
    alignItems: 'center',
    gap: 10,
    textAlign: 'center'
  },
  end: { textAlign: 'center', paddingVertical: 8 },
  endRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    paddingVertical: 8
  }
})

/**
 * Marcador que redesenha quando muda (`draw`). Com `tracksViewChanges`
 * desligado o iOS guarda uma foto do desenho: tirada cedo demais, o
 * marcador novo aparecia em branco até o mapa mexer, e um rótulo que mudava
 * de texto ficava com o antigo. Fica acompanhando só um instante depois de
 * nascer ou mudar.
 */
function MapMarker({
  draw,
  ...props
}: React.ComponentProps<typeof Marker> & { draw: string }) {
  const [tracking, setTracking] = useState(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: redesenha quando `draw` muda
  useEffect(() => {
    setTracking(true)
    const stop = setTimeout(() => setTracking(false), 500)
    return () => clearTimeout(stop)
  }, [draw])
  return <Marker {...props} tracksViewChanges={tracking} />
}
