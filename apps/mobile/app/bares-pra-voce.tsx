import { eventTotal, eventWords } from '@findsports_oficial/db/event-noun'
import { gameTitle } from '@findsports_oficial/db/game-title'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Location from 'expo-location'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View
} from 'react-native'
import Animated, {
  FadeInDown,
  FadeOut,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { Defs, Line, RadialGradient, Rect, Stop } from 'react-native-svg'
import { JulesEmpty } from '@/components/empty-states'
import { initials, Photo } from '@/components/explore'
import { useExploreState, useSearchOrigin } from '@/components/explore-state'
import { ActionLine, LineList } from '@/components/game-line'
import { Glass } from '@/components/glass'
import {
  BackdropSvg,
  FluidSvg,
  Push,
  useColumn,
  useRoomy
} from '@/components/layout'
import {
  EASE,
  ErrorText,
  haptic,
  POP,
  POP_FAST,
  popFrom,
  ScalePress,
  SWAP
} from '@/components/motion'
import { useSoon } from '@/components/soon'
import { LoadFailed, Waiting } from '@/components/states'
import {
  CARD_H,
  CARD_W,
  Deck,
  DeckButtons,
  type DeckHandle,
  MiniCard,
  MissingCard
} from '@/components/suggestions'
import { useDark, usePalette } from '@/components/theme'
import {
  ACCENT,
  ACID,
  alertFailure,
  errorMessage,
  GlassRound,
  Icon,
  INK,
  LIVE,
  MAX_FONT_SCALE,
  PAPER,
  PillButton,
  Text,
  TextInput,
  Title,
  text,
  useStatusBar
} from '@/components/ui'
import { authClient } from '@/lib/auth-client'
import { env } from '@/lib/env'
import { type Coordinates, searchCenter } from '@/lib/explore'
import { dayKey } from '@/lib/filters'
import { useSafeAreaInsets } from '@/lib/insets'
import { todayGoing } from '@/lib/notices'
import { useSkin } from '@/lib/skin'
import { firstName } from '@/lib/skin-rules'
import {
  type Choice,
  dropChoice,
  isToday,
  nextRoundLabel,
  putBackChoice,
  type Round,
  roundSummary,
  type Suggestion,
  sportWord,
  stripLabel
} from '@/lib/suggestions'
import { trpc } from '@/lib/trpc'

/*
 * "Bares pra você" (seção 08 do design: 23a–23k, regras da 22e e gestos da
 * 23g). Uma rodada de até cinco bares por dia, gravada no servidor; a
 * próxima abre às 10:00 de Brasília. Direita Curti (salva e conta como
 * interesse forte), esquerda Passo (some por 30 dias), Voltar desfaz.
 * Aberta pelo item do menu "Você" (2c), por cima, sem a barra de abas.
 */

type Place = Coordinates & { name?: string }

// Constantes de módulo: o Reanimated recomeça a entrada se o objeto muda.
const MATCH_OUT = FadeOut.duration(140)
// O "COMBINOU!" e o confete chegam logo atrás do par, não depois de tudo.
const MATCH_TITLE = popFrom(0.9, 90)
const CONFETTI_IN = popFrom(0.9, 150)
// As miniaturas da 23f/23h entram em cascata (tela rara: cabe o capricho).
const STRIP_IN = [0, 1, 2, 3, 4].map((i) =>
  FadeInDown.delay(i * 50)
    .duration(220)
    .easing(EASE)
    // O padrão do FadeInDown sobe 25 pt: aqui só assenta.
    .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] })
)
type Decision = 'liked' | 'passed' | null

export default function SuggestionsScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  // No tablet, cartão e botões ficam juntos, no meio.
  const roomy = useRoomy()
  const palette = usePalette()
  const dark = palette.dark
  const soon = useSoon()
  const queryClient = useQueryClient()
  const state = useExploreState()
  useStatusBar('auto')
  // Só no navegador DEV: força um estado vazio para conferir o desenho.
  const { estado } = useLocalSearchParams<{ estado?: string }>()

  // Aberta por link (sem tela embaixo), fechar leva ao Explorar.
  const close = () =>
    router.canGoBack() ? router.back() : router.replace('/explore')
  const [place, setPlace] = useState<Place | null>(null)
  const where = place ?? state.device
  const todayKey = trpc.recommendations.today.queryKey()
  const today = useQuery(
    trpc.recommendations.today.queryOptions({
      where: where ? { lat: where.lat, lng: where.lng } : null
    })
  )
  const round = today.data?.round ?? null
  const skin = useSkin()
  const userRadius = today.data?.userRadiusKm ?? 3

  // Decisões desta visita, antes de o servidor responder (e o Voltar).
  const [local, setLocal] = useState<Record<string, Decision>>({})
  const history = useRef<Choice[]>([])
  const [returning, setReturning] = useState<{
    barId: string
    direction: 'like' | 'pass'
  } | null>(null)
  const [finishedHere, setFinishedHere] = useState(false)
  const [match, setMatch] = useState<Suggestion | null>(null)
  const [picking, setPicking] = useState(false)
  const deck = useRef<DeckHandle>(null)
  const drag = useSharedValue(0)
  const now = Date.now()

  const items: Suggestion[] = (round?.items ?? []).map((item) =>
    item.barId in local
      ? { ...item, decision: local[item.barId] ?? null }
      : item
  )
  const merged: Round | null = round ? { ...round, items } : null
  const pending = items.filter((item) => !item.decision)

  const refresh = () => queryClient.invalidateQueries({ queryKey: todayKey })
  // Curti e Voltar mexem nos salvos: o coração e Seus bares acompanham.
  const refreshSaved = () => {
    refresh()
    queryClient.invalidateQueries({
      queryKey: trpc.pubs.getFavorites.queryKey()
    })
  }
  const like = useMutation(
    trpc.recommendations.like.mutationOptions({ onSettled: refreshSaved })
  )
  const pass = useMutation(
    trpc.recommendations.dismiss.mutationOptions({ onSettled: refresh })
  )
  const undo = useMutation(
    trpc.recommendations.undo.mutationOptions({ onSettled: refreshSaved })
  )
  const impressions = useMutation(
    trpc.recommendations.recordImpressions.mutationOptions({
      // Grava sozinha: na pele em "Só olhar", a recusa fica calada.
      meta: { quiet: true }
    })
  )
  const recordOpen = useMutation(
    trpc.recommendations.recordOpen.mutationOptions()
  )
  const remind = useMutation(
    trpc.recommendations.remind.mutationOptions({
      onSettled: refresh,
      onError: alertFailure('Não deu para salvar o lembrete')
    })
  )
  const alert = useMutation(
    trpc.recommendations.setAlert.mutationOptions({
      // Avisar também salva o bar no servidor.
      onSettled: refreshSaved,
      onError: alertFailure('Não deu para salvar o aviso')
    })
  )

  // A impressão do card que fica por cima (uma vez por bar e rodada).
  const top = pending[0]
  const seen = useRef(new Set<string>())
  // biome-ignore lint/correctness/useExhaustiveDependencies: um registro por card
  useEffect(() => {
    if (!round || !top || top.seen || seen.current.has(top.barId)) return
    seen.current.add(top.barId)
    impressions.mutate({
      runId: round.runId,
      items: [
        {
          barId: top.barId,
          position: top.position,
          reason: top.reason,
          expandedRadius: top.isExpandedRadius
        }
      ]
    })
  }, [top?.barId, round?.runId])

  // A rede que cai derruba vários cards de uma vez: um aviso por vez, e cada
  // card volta ao lugar dele.
  const warning = useRef(false)
  const warn = (title: string, error: unknown) => {
    haptic.error()
    if (warning.current) return
    warning.current = true
    Alert.alert(
      title,
      errorMessage(error, 'Confira a conexão e tente de novo.'),
      [{ text: 'OK', onPress: () => (warning.current = false) }]
    )
  }
  // `mutateAsync` nos três: o retorno passado ao `mutate` só vale para o último
  // card, e quem passa rápido decide vários antes de o primeiro falhar.
  const decide = (item: Suggestion, direction: 'like' | 'pass') => {
    if (!round) return
    const choice: Choice = { barId: item.barId, direction, at: Date.now() }
    history.current.push(choice)
    setReturning(null)
    setLocal((all) => ({
      ...all,
      [item.barId]: direction === 'like' ? 'liked' : 'passed'
    }))
    if (pending.length === 1) setFinishedHere(true)
    if (direction === 'like') setMatch(item)
    const save = direction === 'like' ? like : pass
    save
      .mutateAsync({ runId: round.runId, barId: item.barId })
      .catch((error) => {
        const without = dropChoice(history.current, choice)
        if (!without) return
        history.current = without
        setFinishedHere(false)
        setMatch((open) => (open?.barId === item.barId ? null : open))
        setReturning({ barId: item.barId, direction })
        setLocal((all) => ({ ...all, [item.barId]: null }))
        const word = direction === 'like' ? 'Curti' : 'Passo'
        warn(`${word} em ${item.name} não foi salvo`, error)
      })
  }

  const takeBack = (last: Choice) => {
    if (!round) return
    history.current = history.current.filter((d) => d !== last)
    setLocal((all) => ({ ...all, [last.barId]: null }))
    undo
      .mutateAsync({ runId: round.runId, barId: last.barId })
      .catch((error) => {
        const restored = putBackChoice(history.current, last)
        if (!restored) return
        history.current = restored
        setFinishedHere(finishedHere)
        setReturning(null)
        setLocal((all) => ({
          ...all,
          [last.barId]: last.direction === 'like' ? 'liked' : 'passed'
        }))
        warn('Não deu para voltar', error)
      })
  }

  const back = () => {
    const last = history.current.at(-1)
    if (!last || !round) return
    haptic.select()
    setFinishedHere(false)
    setReturning(last)
    takeBack(last)
  }

  const openBar = (item: Suggestion) => {
    if (round) recordOpen.mutate({ runId: round.runId, barId: item.barId })
    router.push({
      pathname: '/bar/[id]',
      params: {
        id: item.barId,
        name: item.name,
        photo: item.photoUrl ?? undefined,
        km: String(item.distanceKm)
      }
    } as Href)
  }
  const going = (item: Suggestion) => {
    if (!round || !item.game) return
    router.push({
      pathname: '/vou/[barId]',
      params: { barId: item.barId, eventId: item.game.id, runId: round.runId }
    } as Href)
  }
  const sportAlert = (item: Suggestion) => item.facts.usualSports[0] ?? null
  const actionsFor = (item: Suggestion) => ({
    onOpen: () => openBar(item),
    onGo: () => going(item),
    onRemind: () => {
      if (!item.game || !round) return
      haptic.select()
      remind.mutate({
        eventId: item.game.id,
        on: !item.game.reminded,
        runId: round.runId
      })
    },
    onAlert: () => {
      const sport = sportAlert(item)
      if (!sport || !round) return
      haptic.select()
      const on = !item.alerts.sportIds.includes(sport.id)
      alert.mutate({
        barId: item.barId,
        sportId: sport.id,
        on,
        runId: round.runId
      })
    }
  })

  const why = () => {
    if (!round || !top) return
    router.push({
      pathname: '/por-que',
      params: { runId: round.runId, barId: top.barId }
    } as Href)
  }

  // --- Estados --------------------------------------------------------------

  const header = (subtitle: string, onWhy?: () => void) => (
    <Header
      subtitle={subtitle}
      onWhy={onWhy}
      onClose={close}
      onSettings={() =>
        router.push({
          pathname: '/configuracoes',
          params: { aba: 'preferencias' }
        })
      }
    />
  )

  const demo = __DEV__ ? estado : undefined
  let body: React.ReactNode
  let subtitle = ''
  if (skin && today.data && !round) {
    // O servidor não cria a rodada na pele (`recommendations.today`).
    subtitle = 'Sem rodada hoje'
    body = (
      <Text
        style={[
          text(16, 'Regular', 1.45),
          { color: palette.muted, paddingHorizontal: 20, paddingTop: 16 }
        ]}
      >
        {firstName(skin.name)} ainda não abriu os bares de hoje. A rodada nasce
        quando a própria pessoa abre.
      </Text>
    )
  } else if (
    demo === 'sem-local' ||
    picking ||
    // Só com a resposta: servidor fora do ar não é falta de localização.
    (today.data && !round && !where)
  ) {
    subtitle = 'Precisamos saber onde você está'
    body = (
      <Locate
        center={searchCenter(state.device, null)}
        picking={picking}
        onPlace={(next) => {
          setPicking(false)
          setPlace(next)
        }}
        onSettings={() => Linking.openSettings()}
      />
    )
  } else if (!merged) {
    body = (
      <View style={{ flex: 1, paddingHorizontal: 20 }}>
        <Waiting
          queries={[today]}
          title="Não deu para abrir os bares de hoje."
        />
      </View>
    )
  } else if (demo === 'vazio' || merged.items.length === 0) {
    subtitle = 'Nada por aqui ainda'
    body = (
      <Empty
        radiusKm={userRadius}
        where={where}
        onPick={() => setPicking(true)}
        onFilled={refresh}
      />
    )
  } else if (pending.length && !demo) {
    const index = items.length - pending.length + 1
    const turn = new Date(merged.nextRoundAt).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'America/Sao_Paulo'
    })
    subtitle = `${index} de ${items.length} · volta às ${turn}`
    body = (
      <View style={[{ flex: 1 }, roomy && { justifyContent: 'center' }]}>
        <View style={styles.deckArea}>
          <Deck
            ref={deck}
            items={pending}
            now={now}
            drag={drag}
            returning={returning}
            onDecide={decide}
            onOpen={openBar}
            actions={actionsFor}
          />
        </View>
        {/* A 28 pt do rodapé, como no design (o indicador de início fica por cima). */}
        <View
          style={[
            styles.controls,
            { paddingBottom: 28 },
            roomy && { flexGrow: 0, paddingTop: 12 }
          ]}
        >
          <DeckButtons
            drag={drag}
            dark={dark}
            canUndo={history.current.length > 0}
            onUndo={back}
            onPass={() => deck.current?.fling('pass')}
            onLike={() => deck.current?.fling('like')}
            onWhy={why}
          />
        </View>
      </View>
    )
  } else if (merged.items.length < 5 || demo === 'curta') {
    const size = demo === 'curta' ? 2 : merged.items.length
    subtitle = `${size} de ${size} · rodada curta`
    body = (
      <Short
        round={
          demo === 'curta'
            ? { ...merged, items: merged.items.slice(0, 2) }
            : merged
        }
        radiusKm={round?.radiusKm ?? userRadius}
        where={where}
        now={now}
        onFilled={() => {
          setFinishedHere(false)
          refresh()
        }}
      />
    )
  } else if (finishedHere || demo === 'fechada') {
    subtitle = ''
    body = <Closed round={merged} now={now} />
  } else {
    subtitle = `${merged.items.length} de ${merged.items.length} · você viu todos`
    body = (
      <SeenAll
        round={merged}
        now={now}
        onReview={() => {
          for (const item of merged.items)
            if (item.decision === 'passed')
              takeBack(
                // De outra visita não está na história: entra como a mais velha.
                history.current.find((d) => d.barId === item.barId) ?? {
                  barId: item.barId,
                  direction: 'pass',
                  at: 0
                }
              )
        }}
      />
    )
  }

  const closed = body && subtitle === '' && merged && !pending.length
  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      {dark ? <CenterGlow /> : null}
      <View style={[column(0), { paddingTop: insets.top + 4, flex: 1 }]}>
        {closed ? (
          <View style={styles.closeOnly}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fechar"
              hitSlop={8}
              onPress={close}
            >
              <GlassRound>
                <Icon name="close" size={18} color={palette.ink} />
              </GlassRound>
            </Pressable>
          </View>
        ) : (
          header(subtitle, pending.length && !demo ? why : undefined)
        )}
        {body}
      </View>
      {match && merged ? (
        <Match
          item={match}
          runId={merged.runId}
          now={now}
          onClose={() => setMatch(null)}
          onGo={() => {
            const item = match
            setMatch(null)
            going(item)
          }}
          onBar={() => {
            const item = match
            setMatch(null)
            openBar(item)
          }}
        />
      ) : null}
      {soon.toast}
    </View>
  )
}

/** O brilho acid de fundo do escuro (8%, no centro), parado. */
function CenterGlow() {
  return (
    <BackdropSvg>
      <Defs>
        <RadialGradient id="center" cx="50%" cy="50%" rx="80%" ry="50%">
          <Stop offset="0" stopColor={ACID} stopOpacity={0.08} />
          <Stop offset="0.7" stopColor={ACID} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#center)" />
    </BackdropSvg>
  )
}

// --- Cabeçalho ---------------------------------------------------------------

/**
 * O topo da rodada 4: fechar, "2 de 5 · volta às 10:00" em mono no meio e,
 * no baralho, o "Por que este bar?"; nos outros estados, as preferências.
 */
function Header({
  subtitle,
  onClose,
  onSettings,
  onWhy
}: {
  subtitle: string
  onClose: () => void
  onSettings: () => void
  onWhy?: () => void
}) {
  const palette = usePalette()
  const round = (
    icon: 'close' | 'doc' | 'sliders',
    label: string,
    onPress: () => void
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={[
        styles.round,
        { backgroundColor: palette.card, shadowColor: palette.drop }
      ]}
    >
      <Icon name={icon} size={20} color={palette.ink} accent={LIVE} />
    </Pressable>
  )
  return (
    <View style={styles.header}>
      {round('close', 'Fechar', onClose)}
      <Animated.Text
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        key={subtitle}
        entering={SWAP}
        style={[styles.count, { color: palette.ink }]}
        numberOfLines={1}
      >
        {subtitle}
      </Animated.Text>
      {onWhy
        ? round('doc', 'Por que este bar?', onWhy)
        : round('sliders', 'Preferências das sugestões', onSettings)}
    </View>
  )
}

// --- Combinou! (23d, 23e) ----------------------------------------------------

function Match({
  item,
  runId,
  now,
  onClose,
  onGo,
  onBar
}: {
  item: Suggestion
  runId: string
  now: number
  onClose: () => void
  onGo: () => void
  onBar: () => void
}) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const column = useColumn(460)
  const roomy = useRoomy()
  const session = authClient.useSession()
  const dark = palette.dark
  const hot = dark ? ACID : palette.live
  const game = item.game
  const going = game?.going ? todayGoing(game.going) : null
  const gameToday = game ? isToday(game.startsAt, now) : false
  const teams = useQuery(trpc.pubs.getMyTeams.queryOptions())
  const prefs = useQuery(trpc.pubs.getMyPreferences.queryOptions())
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: trpc.recommendations.today.queryKey()
    })
  const alert = useMutation(trpc.recommendations.setAlert.mutationOptions())
  // Nas opções, e não no `mutate`: a tela fecha antes da resposta.
  const remind = useMutation(
    trpc.recommendations.remind.mutationOptions({
      onSettled: refresh,
      onError: alertFailure('Não deu para salvar o lembrete')
    })
  )
  // O esporte do aviso: o seu que o bar costuma passar, senão o primeiro dele.
  const mine = new Set((prefs.data ?? []).map((p) => p.sportId))
  const sport =
    item.facts.usualSports.find((s) => mine.has(s.id)) ??
    item.facts.usualSports[0] ??
    null
  const team = teams.data?.[0] ?? null
  const [sportOn, setSportOn] = useState(true)
  const [teamOn, setTeamOn] = useState(false)

  const leave = async (then: () => void) => {
    if (!game) {
      const work: Promise<unknown>[] = []
      if (sport && sportOn)
        work.push(
          alert.mutateAsync({
            barId: item.barId,
            sportId: sport.id,
            on: true,
            runId
          })
        )
      if (team && teamOn)
        work.push(
          alert.mutateAsync({
            barId: item.barId,
            teamId: team.id,
            on: true,
            runId
          })
        )
      const results = await Promise.allSettled(work)
      refresh()
      const lost = results.find((r) => r.status === 'rejected')
      if (lost) alertFailure('Não deu para salvar o aviso')(lost.reason)
    }
    then()
  }

  return (
    <Animated.View
      entering={SWAP}
      exiting={MATCH_OUT}
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: palette.bg, zIndex: 100 }
      ]}
    >
      <View
        style={[
          styles.matchBody,
          column(16),
          { paddingTop: insets.top + 16, paddingBottom: 28 },
          roomy && { justifyContent: 'center' }
        ]}
      >
        <View style={styles.pair}>
          <Confetti />
          <Animated.View entering={POP} style={StyleSheet.absoluteFill}>
            <View style={[styles.me, { borderColor: dark ? INK : PAPER }]}>
              <Text style={styles.meText}>
                {initials(session.data?.user.name ?? '')}
              </Text>
            </View>
            <View style={[styles.them, { borderColor: dark ? PAPER : INK }]}>
              <Photo
                uri={item.photoUrl}
                name={item.name}
                style={styles.themPhoto}
                big
              />
            </View>
            <View style={[styles.heart, { backgroundColor: INK }]}>
              <Icon name="fan" size={22} color={ACID} accent={ACID} />
            </View>
          </Animated.View>
        </View>
        <Animated.View entering={MATCH_TITLE} style={{ alignItems: 'center' }}>
          <Title
            lines={[['COM', 'BINOU!']]}
            size={78}
            color={palette.ink}
            accentColor={hot}
          />
          <Text
            style={[
              text(16, 'Regular', 1.45),
              { color: palette.muted, textAlign: 'center', marginTop: 10 }
            ]}
          >
            O{' '}
            <Text style={{ fontFamily: 'Archivo-Bold', color: palette.ink }}>
              {item.name}
            </Text>{' '}
            foi para os seus Salvos.
            {game ? '' : ' Ainda não tem nada marcado lá.'}
          </Text>
        </Animated.View>

        {game ? (
          // O ingresso é papel no escuro (design) e tinta no claro.
          <View style={styles.lift}>
            <View
              style={[styles.ticket, { backgroundColor: dark ? PAPER : INK }]}
            >
              <View style={styles.ticketTop}>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[text(13, 'Bold'), { color: dark ? ACCENT : LIVE }]}
                  >
                    {`Tem ${eventWords(game?.sport.slug).one} aqui${gameToday ? ' hoje' : ''}`}
                  </Text>
                  <Text
                    style={[styles.ticketTitle, { color: dark ? INK : PAPER }]}
                  >
                    {gameTitle(game)}
                  </Text>
                </View>
                <Text
                  style={[styles.ticketTime, { color: dark ? INK : PAPER }]}
                >
                  {new Date(game.startsAt).toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'America/Sao_Paulo'
                  })}
                </Text>
              </View>
              {going && (going.bold || going.rest !== 'Você vai') ? (
                <>
                  <Perforation
                    ink={dark ? 'rgba(18,18,15,.2)' : 'rgba(241,238,230,.2)'}
                  />
                  {/* "Marina e mais 17 vão" (23d): amigos pela privacidade
                    de cada um (WEB-404), o resto só contagem e iniciais. */}
                  <View style={styles.goingRow}>
                    <View style={{ flexDirection: 'row' }}>
                      {going.faces.map((letters, i) => (
                        <View
                          // biome-ignore lint/suspicious/noArrayIndexKey: iniciais repetem, a posição é a identidade
                          key={`${letters}${i}`}
                          style={[
                            styles.face,
                            {
                              backgroundColor: i ? LIVE : ACID,
                              marginLeft: i ? -8 : 0,
                              borderColor: dark ? PAPER : INK
                            }
                          ]}
                        >
                          <Text style={[text(11, 'Bold', 1), { color: INK }]}>
                            {letters}
                          </Text>
                        </View>
                      ))}
                      {going.more > 0 ? (
                        <View
                          style={[
                            styles.face,
                            {
                              backgroundColor: INK,
                              marginLeft: -8,
                              borderColor: dark ? PAPER : INK
                            }
                          ]}
                        >
                          <Text style={[text(11, 'Bold', 1), { color: PAPER }]}>
                            +{going.more.toLocaleString('pt-BR')}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      style={[text(14), { color: dark ? INK : PAPER, flex: 1 }]}
                    >
                      {going.bold ? (
                        <Text style={{ fontFamily: 'Archivo-Bold' }}>
                          {going.bold}
                        </Text>
                      ) : null}
                      {going.rest}
                    </Text>
                  </View>
                </>
              ) : null}
            </View>
          </View>
        ) : (
          // Cartão arredondado com sombra só para baixo (TestFlight 12, 7A),
          // no lugar da sombra acid deslocada.
          <View
            style={[
              styles.alerts,
              styles.lift,
              { backgroundColor: palette.card }
            ]}
          >
            {sport ? (
              <ToggleRow
                icon="bell"
                title={`Avisar quando passar ${sportWord(sport.name)}`}
                sub={`Quando o bar marcar ${eventWords(sport.slug).female ? 'uma' : 'um'} ${eventWords(sport.slug).one}`}
                on={sportOn}
                onChange={setSportOn}
                last={!team}
              />
            ) : null}
            {team ? (
              <ToggleRow
                icon="tv"
                title={`Avisar quando passar o ${team.name}`}
                sub="Só se for o seu time"
                on={teamOn}
                onChange={setTeamOn}
                last
              />
            ) : null}
          </View>
        )}

        <Push />
        {game && gameToday ? (
          <>
            <PillButton
              label="Vou assistir hoje"
              leading="ticket"
              onPress={onGo}
            />
            <Pressable accessibilityRole="button" hitSlop={8} onPress={onClose}>
              <Text
                style={[
                  text(15, 'Bold'),
                  styles.later,
                  { color: palette.muted }
                ]}
              >
                Agora não · continuar vendo
              </Text>
            </Pressable>
          </>
        ) : game ? (
          // Jogo em outro dia: o design não desenha; vale o "Lembrar" do card.
          <>
            <PillButton
              label={game.reminded ? 'Lembrete ligado' : 'Lembrar no dia'}
              leading="bell"
              onPress={() => {
                if (!game.reminded)
                  remind.mutate({ eventId: game.id, on: true, runId })
                haptic.success()
                onClose()
              }}
            />
            <Pressable accessibilityRole="button" hitSlop={8} onPress={onClose}>
              <Text
                style={[
                  text(15, 'Bold'),
                  styles.later,
                  { color: palette.muted }
                ]}
              >
                Agora não · continuar vendo
              </Text>
            </Pressable>
          </>
        ) : (
          <View style={styles.matchButtons}>
            <Pressable
              accessibilityRole="button"
              onPress={() => leave(onBar)}
              style={{ flex: 1 }}
            >
              <View
                style={[
                  styles.ghost,
                  {
                    borderColor: dark
                      ? 'rgba(241,238,230,.22)'
                      : 'rgba(18,18,15,.18)'
                  }
                ]}
              >
                <Text style={[text(15, 'Bold'), { color: palette.ink }]}>
                  Ver o bar
                </Text>
              </View>
            </Pressable>
            <View style={{ flex: 1.3 }}>
              <PillButton label="Continuar" onPress={() => leave(onClose)} />
            </View>
          </View>
        )}
      </View>
    </Animated.View>
  )
}

function Confetti() {
  // Os quadradinhos do design, parados: celebração rara, sem chuva. Medidos
  // no quadro dos círculos, para acompanhá-los em qualquer tela.
  const bits = [
    { left: 180, top: 27, size: 10, color: PAPER, rot: 45 },
    { left: 34, top: 87, size: 12, color: ACID, rot: 20 },
    { left: 20, top: 177, size: 10, color: LIVE, rot: -15 },
    { left: 314, top: 69, size: 14, color: LIVE, rot: 12 },
    { left: 334, top: 179, size: 8, color: PAPER, rot: 45 }
  ]
  return (
    <Animated.View
      entering={CONFETTI_IN}
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
    >
      {bits.map((bit) => (
        <View
          key={`${bit.left}-${bit.top}`}
          style={{
            position: 'absolute',
            left: bit.left,
            top: bit.top,
            width: bit.size,
            height: bit.size,
            backgroundColor: bit.color,
            borderRadius: 2,
            transform: [{ rotate: `${bit.rot}deg` }]
          }}
        />
      ))}
    </Animated.View>
  )
}

function Perforation({ ink }: { ink: string }) {
  const palette = usePalette()
  return (
    <View style={styles.cut}>
      <View style={[styles.hole, { left: -9, backgroundColor: palette.bg }]} />
      <FluidSvg height={2} style={{ marginHorizontal: 14 }}>
        <Line
          x1={0}
          y1={1}
          x2="100%"
          y2={1}
          stroke={ink}
          strokeWidth={1.5}
          strokeDasharray="5,5"
        />
      </FluidSvg>
      <View style={[styles.hole, { right: -9, backgroundColor: palette.bg }]} />
    </View>
  )
}

function ToggleRow({
  icon,
  title,
  sub,
  on,
  onChange,
  last
}: {
  icon: 'bell' | 'tv'
  title: string
  sub: string
  on: boolean
  onChange: (on: boolean) => void
  last?: boolean
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      onPress={() => {
        haptic.select()
        onChange(!on)
      }}
      style={[
        styles.toggleRow,
        !last && { borderBottomWidth: 1, borderBottomColor: palette.line }
      ]}
    >
      <Icon
        name={icon}
        size={22}
        color={palette.ink}
        accent={palette.dark ? ACID : LIVE}
      />
      <View style={{ flex: 1 }}>
        <Text style={[text(15.5, 'Bold', 1.3), { color: palette.ink }]}>
          {title}
        </Text>
        <Text style={[text(13.5, 'Regular', 1.35), { color: palette.muted }]}>
          {sub}
        </Text>
      </View>
      <Switch on={on} off={palette.dark ? '#2a2a25' : '#d6d3cb'} />
    </Pressable>
  )
}

/**
 * O interruptor: a bolinha anda (180 ms) e trilho e bolinha trocam de cor no
 * mesmo passo, em vez de a cor pular no primeiro quadro.
 */
function Switch({ on, off }: { on: boolean; off: string }) {
  const x = useSharedValue(on ? 22 : 0)
  useEffect(() => {
    x.set(withTiming(on ? 22 : 0, { duration: 180, easing: EASE }))
  }, [on, x])
  const track = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(x.get(), [0, 22], [off, ACID])
  }))
  const knob = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(x.get(), [0, 22], [PAPER, INK]),
    transform: [{ translateX: x.get() }]
  }))
  return (
    <Animated.View style={[styles.switch, track]}>
      <Animated.View style={[styles.knob, knob]} />
    </Animated.View>
  )
}

// --- Fim da rodada (23f) -----------------------------------------------------

function Closed({ round, now }: { round: Round; now: number }) {
  const palette = usePalette()
  const router = useRouter()
  const dark = palette.dark
  const liked = round.items.filter((i) => i.decision === 'liked')
  const ticket = round.items.find(
    (i) => i.game?.attending && isToday(i.game.startsAt, now)
  )
  const alerted = round.items.find(
    (i) => i.alerts.sportIds.length || i.alerts.teamIds.length
  )
  const sportName = alerted?.facts.usualSports.find((s) =>
    alerted.alerts.sportIds.includes(s.id)
  )?.name
  return (
    <ScrollView contentContainerStyle={styles.endBody}>
      <Strip round={round} now={now} dark={dark} />
      <Animated.View entering={POP}>
        <Title
          lines={[['RODADA ', 'FECHADA.']]}
          size={56}
          color={palette.ink}
          accentColor={dark ? ACID : palette.live}
        />
      </Animated.View>
      <Text style={[text(16, 'Regular', 1.45), { color: palette.muted }]}>
        {roundSummary(round, now)}
      </Text>
      {/* No lugar do "Mais 5 pra você": a rodada é uma por dia (dono). */}
      <NextRound at={round.nextRoundAt} now={now} />
      <View style={[styles.rows, { borderTopColor: palette.line }]}>
        {ticket?.game ? (
          <Row
            icon="ticket"
            title="Ver meu código"
            sub={`${ticket.name} · hoje ${new Date(ticket.game.startsAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}`}
            onPress={() => router.push(`/codigo/${ticket.game?.id}` as Href)}
          />
        ) : null}
        {liked.length ? (
          <Row
            icon="fan"
            title={`${liked.length} ${liked.length === 1 ? 'bar' : 'bares'} em Salvos`}
            sub={liked.map((i) => i.name).join(', ')}
            onPress={() =>
              router.dismissTo({
                pathname: '/favoritos',
                params: { aba: 'saved' }
              })
            }
          />
        ) : null}
        {alerted ? (
          <Row
            icon="bell"
            title="Aviso ligado"
            sub={`${alerted.name} · ${sportName ? `quando passar ${sportWord(sportName)}` : 'quando passar seu time'}`}
            onPress={() => router.push('/avisos')}
          />
        ) : null}
      </View>
    </ScrollView>
  )
}

function NextRound({ at, now }: { at: string; now: number }) {
  const palette = usePalette()
  return (
    <View style={{ alignSelf: 'flex-start' }}>
      <Glass tone={palette.dark ? 'dark' : 'light'} style={styles.next}>
        <Icon
          name="calendar"
          size={16}
          color={palette.ink}
          accent={palette.dark ? ACID : LIVE}
        />
        <Text style={[text(14.5, 'Bold', 1.2), { color: palette.ink }]}>
          {nextRoundLabel(at, now)}
        </Text>
      </Glass>
    </View>
  )
}

function Strip({
  round,
  now,
  dark,
  missing = 0
}: {
  round: Round
  now: number
  dark: boolean
  missing?: number
}) {
  // Rodada curta (23h): os bares largos e os lugares vazios estreitos.
  const palette = usePalette()
  const width = missing ? 96 : 68
  const height = missing ? 128 : 116
  return (
    <View style={styles.strip}>
      {round.items.map((item, i) => (
        <Animated.View key={item.barId} entering={STRIP_IN[i]}>
          <MiniCard
            item={item}
            label={stripLabel(item, now)}
            width={width}
            height={height}
            tilt={[-3, 1, 0, 1.5, 3][i] ?? 0}
            dark={dark}
          />
        </Animated.View>
      ))}
      {Array.from({ length: missing }, (_, i) => (
        <MissingCard
          // biome-ignore lint/suspicious/noArrayIndexKey: lugares vazios, a posição é a identidade
          key={`missing-${i}`}
          width={46}
          height={height}
          dark={palette.dark}
        />
      ))}
    </View>
  )
}

function Row({
  icon,
  title,
  sub,
  onPress
}: {
  icon: 'ticket' | 'fan' | 'bell'
  title: string
  sub: string
  onPress: () => void
}) {
  const palette = usePalette()
  return (
    <ScalePress
      accessibilityRole="button"
      to={0.985}
      onPress={onPress}
      style={[styles.row, { borderBottomColor: palette.line }]}
    >
      <Icon
        name={icon}
        size={24}
        color={palette.ink}
        accent={palette.dark ? ACID : LIVE}
      />
      <View style={{ flex: 1 }}>
        <Text style={[text(16, 'Bold', 1.3), { color: palette.ink }]}>
          {title}
        </Text>
        <Text
          style={[text(14, 'Regular', 1.35), { color: palette.muted }]}
          numberOfLines={2}
        >
          {sub}
        </Text>
      </View>
      <Icon name="next" size={14} color={palette.muted} />
    </ScalePress>
  )
}

// --- Rodada curta (23h) ------------------------------------------------------

function useExpansion(where: Coordinates | null, enabled: boolean) {
  return useQuery({
    ...trpc.recommendations.expansion.queryOptions(where ?? { lat: 0, lng: 0 }),
    enabled: enabled && Boolean(where)
  })
}

function useRefill(onFilled: () => void) {
  return useMutation(
    trpc.recommendations.refill.mutationOptions({
      onSuccess: () => {
        haptic.success()
        onFilled()
      },
      onError: alertFailure('Não deu para trazer mais bares')
    })
  )
}

function Short({
  round,
  radiusKm,
  where,
  now,
  onFilled
}: {
  round: Round
  radiusKm: number
  where: Coordinates | null
  now: number
  onFilled: () => void
}) {
  const palette = usePalette()
  const router = useRouter()
  const state = useExploreState()
  const dark = palette.dark
  const expansion = useExpansion(where, true)
  const refill = useRefill(onFilled)
  const prefs = useQuery(trpc.pubs.getMyPreferences.queryOptions())
  const savePrefs = useMutation(
    trpc.pubs.updateMyPreferences.mutationOptions({
      onError: alertFailure('Não deu para incluir')
    })
  )
  const days = useQuery({
    ...trpc.pubs.gameDays.queryOptions({
      ...(where ?? { lat: 0, lng: 0 }),
      radiusKm: Math.min(50, radiusKm * 2)
    }),
    enabled: Boolean(where)
  })
  const tomorrow = days.data?.[1]
  const extra = expansion.data?.sports ?? []
  // Salvar troca a lista inteira: sem os esportes da pessoa na mão, incluir
  // apagaria os que ela tem.
  const include =
    extra.length && where && prefs.data ? { where, mine: prefs.data } : null
  const n = round.items.length
  const weekday = new Date(`${dayKey(now, 1)}T15:00:00Z`).toLocaleDateString(
    'pt-BR',
    { weekday: 'long', timeZone: 'America/Sao_Paulo' }
  )
  return (
    <ScrollView contentContainerStyle={styles.endBody}>
      <Strip round={round} now={now} dark={dark} missing={5 - n} />
      <Animated.View entering={POP}>
        <Title
          lines={[[`SÓ ${n} `, 'POR HOJE.']]}
          size={56}
          color={palette.ink}
          accentColor={dark ? ACID : palette.live}
        />
      </Animated.View>
      <Text style={[text(17, 'Regular', 1.45), { color: palette.ink }]}>
        No seu raio de {radiusKm} km, só {n}{' '}
        {n === 1 ? 'bar combina' : 'bares combinam'} com você agora.
        {expansion.data?.bars ? ' Abrindo um pouco, aparecem mais.' : ''}
      </Text>
      {expansion.data?.bars && where ? (
        <PillButton
          label={
            refill.isPending
              ? 'Ampliando…'
              : `Ampliar para ${expansion.data.radiusKm} km · +${expansion.data.bars} ${expansion.data.bars === 1 ? 'bar' : 'bares'}`
          }
          leading="pin"
          onPress={() =>
            refill.mutate({
              where,
              radiusKm: expansion.data?.radiusKm ?? radiusKm
            })
          }
        />
      ) : null}
      {include || tomorrow?.games ? (
        <LineList>
          {include ? (
            <ActionLine
              first
              icon="tv"
              title={`Incluir ${listNames(extra.map((s) => sportWord(s.name)))}`}
              sub="Mais esportes, mais bares"
              onPress={() =>
                savePrefs.mutate(
                  {
                    sportIds: [
                      ...include.mine.map((p) => p.sportId),
                      ...extra.map((s) => s.id)
                    ]
                  },
                  {
                    onSuccess: () =>
                      refill.mutate({ where: include.where, radiusKm })
                  }
                )
              }
            />
          ) : null}
          {tomorrow?.games ? (
            <ActionLine
              first={!include}
              icon="calendar"
              title="Ver o que passa amanhã"
              sub={`${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} tem ${eventTotal(tomorrow.games, tomorrow.sports ?? [])} perto`}
              onPress={() => {
                state.setFilters({ ...state.filters, date: dayKey(now, 1) })
                router.dismissTo('/explore')
              }}
            />
          ) : null}
        </LineList>
      ) : null}
      <Text
        style={[
          text(14, 'Regular', 1.45),
          { color: palette.muted, textAlign: 'center' }
        ]}
      >
        Novas sugestões chegam quando um bar perto marca algo.
      </Text>
    </ScrollView>
  )
}

const listNames = (names: string[]) =>
  names.length > 1
    ? `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`
    : (names[0] ?? '')

// --- Nada no raio (23i) ------------------------------------------------------

function Empty({
  radiusKm,
  where,
  onPick,
  onFilled
}: {
  radiusKm: number
  where: Coordinates | null
  onPick: () => void
  onFilled: () => void
}) {
  const palette = usePalette()
  const dark = palette.dark
  const expansion = useExpansion(where, true)
  const refill = useRefill(onFilled)
  const invite = () =>
    Share.share({
      message: `Conhece um bar perto daqui que transmite esporte? Na Onside ele aparece para quem procura onde assistir, com 90 dias grátis para começar: ${env.EXPO_PUBLIC_SERVER_URL}/signup?role=pub`
    }).catch(() => {})
  return (
    <ScrollView contentContainerStyle={styles.endBody}>
      <JulesEmpty />
      <Animated.View entering={POP_FAST}>
        <Title
          lines={[['NENHUM BAR'], ['', `ATÉ ${radiusKm} KM.`]]}
          size={44}
          color={palette.ink}
          accentColor={dark ? ACID : palette.live}
        />
      </Animated.View>
      <Text style={[text(16, 'Regular', 1.45), { color: palette.muted }]}>
        A Onside ainda não tem bar perto de você.
        {expansion.data?.bars ? ' Abrindo o raio, aparecem os mais perto.' : ''}
      </Text>
      {expansion.data?.bars && where ? (
        <PillButton
          leading="pin"
          label={
            refill.isPending
              ? 'Ampliando…'
              : `Ampliar para ${expansion.data.radiusKm} km · ${expansion.data.bars} ${expansion.data.bars === 1 ? 'bar' : 'bares'}`
          }
          onPress={() =>
            refill.mutate({
              where,
              radiusKm: expansion.data?.radiusKm ?? radiusKm
            })
          }
        />
      ) : null}
      <LineList>
        <ActionLine
          first
          icon="search"
          title="Escolher outro bairro"
          sub="Para quando você vai sair de outro lugar"
          onPress={onPick}
        />
        <ActionLine
          icon="bar"
          title="Indicar um bar daqui"
          sub="Mandamos o convite para ele entrar na Onside"
          onPress={invite}
        />
      </LineList>
    </ScrollView>
  )
}

// --- Viu tudo (23j) ----------------------------------------------------------

function SeenAll({
  round,
  now,
  onReview
}: {
  round: Round
  now: number
  onReview: () => void
}) {
  const palette = usePalette()
  const router = useRouter()
  const dark = palette.dark
  const liked = round.items.filter((i) => i.decision === 'liked').length
  const passed = round.items.filter((i) => i.decision === 'passed').length
  return (
    <View style={[styles.endBody, { flex: 1, paddingBottom: 28, gap: 14 }]}>
      <Animated.View entering={POP} style={styles.fan}>
        {[-8, 8, 0].map((rot, i) => (
          <View
            key={rot}
            style={[
              styles.fanCard,
              {
                transform: [
                  { translateX: rot * 6 },
                  { translateY: i === 2 ? 0 : 30 },
                  { rotate: `${rot}deg` }
                ],
                backgroundColor: dark ? '#161613' : '#1c1c18'
              }
            ]}
          >
            <View style={[styles.band, { backgroundColor: ACID }]} />
            {i === 2 ? <Text style={styles.question}>?</Text> : null}
          </View>
        ))}
      </Animated.View>
      <NextRound at={round.nextRoundAt} now={now} />
      <Title
        lines={[['VOCÊ VIU'], ['', 'TODOS DE HOJE.']]}
        size={52}
        color={palette.ink}
        accentColor={dark ? ACID : palette.live}
      />
      <Text style={[text(16, 'Regular', 1.45), { color: palette.muted }]}>
        Não sobrou nenhum bar diferente para mostrar agora. Curtir, avaliar e ir
        aos bares melhora a próxima rodada.
      </Text>
      <Push />
      {liked ? (
        <PillButton
          label={`Ver ${liked === 1 ? 'o que' : `os ${liked} que`} você curtiu`}
          leading="fan"
          onPress={() =>
            router.dismissTo({
              pathname: '/favoritos',
              params: { aba: 'saved' }
            })
          }
        />
      ) : null}
      {passed ? (
        <Pressable accessibilityRole="button" hitSlop={8} onPress={onReview}>
          <Text
            style={[text(15, 'Bold'), styles.later, { color: palette.muted }]}
          >
            Rever os que você passou
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

// --- Sem localização (23k) ---------------------------------------------------

function Locate({
  center,
  picking,
  onPlace,
  onSettings
}: {
  center: Coordinates
  picking: boolean
  onPlace: (place: Place) => void
  onSettings: () => void
}) {
  const palette = usePalette()
  const keyboard = useDark() ? 'dark' : 'light'
  const dark = palette.dark
  const { city, known, waiting } = useSearchOrigin()
  const places = useQuery({
    ...trpc.recommendations.places.queryOptions(
      searchCenter(null, city ?? center)
    ),
    // Sem a cidade, a lista traria bairros de São Paulo para todo mundo.
    enabled: known
  })
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const useDevice = async () => {
    setBusy(true)
    setError(null)
    try {
      const asked = await Location.requestForegroundPermissionsAsync()
      if (!asked.granted) {
        if (!asked.canAskAgain) onSettings()
        else setError('Sem permissão, escolha um bairro abaixo.')
        return
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced
      })
      haptic.success()
      onPlace({ lat: position.coords.latitude, lng: position.coords.longitude })
    } catch {
      setError('Não deu para achar você agora. Escolha um bairro.')
    } finally {
      setBusy(false)
    }
  }

  const search = async () => {
    const q = query.trim()
    if (!q) return
    setBusy(true)
    setError(null)
    try {
      // O geocodificador do sistema: sem chave e sem servidor.
      const [hit] = await Location.geocodeAsync(
        city ? `${q}, ${city.name} - ${city.uf}` : q
      )
      if (!hit) setError('Não achamos esse lugar. Tente outro nome.')
      else onPlace({ lat: hit.latitude, lng: hit.longitude, name: q })
    } catch {
      setError('Não achamos esse lugar. Tente outro nome.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScrollView
      contentContainerStyle={[styles.endBody, { alignItems: 'stretch' }]}
      keyboardShouldPersistTaps="handled"
    >
      <Animated.View entering={POP_FAST} style={styles.rings}>
        <View style={[styles.ring1, { borderColor: palette.line }]} />
        <View style={[styles.ring2, { borderColor: palette.line }]} />
        <View style={styles.pinDisc}>
          <Icon name="pin" size={30} color={INK} accent={ACID} />
        </View>
      </Animated.View>
      <View style={{ alignItems: 'center' }}>
        <Title
          center
          lines={[['ONDE VOCÊ ', 'ESTÁ?']]}
          size={50}
          color={palette.ink}
          accentColor={dark ? ACID : palette.live}
        />
      </View>
      <Text
        style={[
          text(16, 'Regular', 1.45),
          { color: palette.muted, textAlign: 'center' }
        ]}
      >
        Sem a sua localização, não dá para saber o que é perto. Ela só é usada
        enquanto o app está aberto.
      </Text>
      {picking ? null : (
        <PillButton
          label={busy ? 'Procurando…' : 'Usar minha localização'}
          leading="pin"
          onPress={useDevice}
        />
      )}
      <View style={styles.or}>
        <View style={[styles.orLine, { backgroundColor: palette.line }]} />
        <Text style={[text(14), { color: palette.muted }]}>
          {picking ? 'escolha um bairro' : 'ou escolha um bairro'}
        </Text>
        <View style={[styles.orLine, { backgroundColor: palette.line }]} />
      </View>
      <View
        style={[
          styles.field,
          { backgroundColor: dark ? '#1c1c18' : '#fffdf8' }
        ]}
      >
        <Icon name="search" size={20} color={palette.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={search}
          returnKeyType="search"
          placeholder="Bairro ou endereço"
          placeholderTextColor={palette.muted}
          keyboardAppearance={keyboard}
          style={[
            text(16, 'Regular', 1.2),
            styles.input,
            { color: palette.ink }
          ]}
        />
      </View>
      <ErrorText style={[text(13.5), { color: palette.live }]}>
        {error}
      </ErrorText>
      <View style={styles.chipsWrap}>
        {(places.data ?? []).map((p) => (
          <ScalePress
            key={p.name}
            accessibilityRole="button"
            onPress={() => {
              haptic.select()
              onPlace({ lat: p.lat, lng: p.lng, name: p.name })
            }}
            style={[
              styles.hood,
              {
                borderColor: palette.line,
                backgroundColor: dark ? '#1c1c18' : '#ebe8df'
              }
            ]}
          >
            <Text style={[text(15, 'Bold', 1.2), { color: palette.ink }]}>
              {p.name}
            </Text>
          </ScalePress>
        ))}
      </View>
      <LoadFailed queries={[...waiting, places]} />
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 16,
    zIndex: 20
  },
  closeOnly: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
    alignItems: 'flex-start'
  },
  count: {
    flex: 1,
    textAlign: 'center',
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 13
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  // Os 24 de baixo são dos cards de trás. Em tela baixa (Duo, iPhone pequeno)
  // o baralho encolhe, e os botões continuam à vista.
  deckArea: {
    height: CARD_H + 24,
    flexShrink: 1,
    paddingBottom: 24,
    width: CARD_W,
    alignSelf: 'center',
    zIndex: 10
  },
  controls: { flexGrow: 1, justifyContent: 'flex-end', gap: 14, zIndex: 20 },
  matchBody: { flex: 1, gap: 20 },
  // A largura do design (390 menos as margens): os dois círculos se encostam
  // em toda tela, também nos iPhone largos.
  pair: { width: 358, height: 230, alignSelf: 'center', marginBottom: -20 },
  me: {
    position: 'absolute',
    left: 36,
    top: 24,
    width: 150,
    height: 150,
    borderRadius: 75,
    borderWidth: 6,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: ACID,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 0 }
  },
  meText: {
    fontFamily: 'Anton',
    fontSize: 60,
    color: INK,
    marginVertical: -16
  },
  them: {
    position: 'absolute',
    right: 36,
    top: 18,
    width: 158,
    height: 158,
    borderRadius: 79,
    borderWidth: 3,
    backgroundColor: '#2a2a25',
    overflow: 'hidden'
  },
  themPhoto: { width: 158, height: 158 },
  heart: {
    position: 'absolute',
    left: 156,
    top: 76,
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 3,
    borderColor: ACID,
    alignItems: 'center',
    justifyContent: 'center'
  },
  // A sombra macia para baixo dos cartões do "Combinou!" (7A).
  lift: {
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 }
  },
  alerts: { borderRadius: 22 },
  ticket: { borderRadius: 22, overflow: 'hidden' },
  ticketTop: { flexDirection: 'row', padding: 16, gap: 10 },
  ticketTitle: {
    fontFamily: 'Anton',
    fontSize: 26,
    textTransform: 'uppercase',
    marginTop: 2
  },
  ticketTime: { fontFamily: 'Anton', fontSize: 34 },
  cut: { height: 18, justifyContent: 'center' },
  hole: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },
  goingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12
  },
  face: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2
  },
  later: { textAlign: 'center', paddingVertical: 6 },
  matchButtons: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  ghost: {
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden'
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14
  },
  switch: { width: 50, height: 28, borderRadius: 14, padding: 3 },
  knob: { width: 22, height: 22, borderRadius: 11 },
  endBody: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 18 },
  strip: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 10
  },
  next: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    overflow: 'hidden'
  },
  rows: { borderTopWidth: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderBottomWidth: 1
  },
  fan: { height: 310, alignItems: 'center', justifyContent: 'center' },
  fanCard: {
    position: 'absolute',
    width: 220,
    height: 300,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(241,238,230,.12)',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 40
  },
  band: {
    position: 'absolute',
    left: -40,
    right: -40,
    top: 120,
    height: 50,
    transform: [{ rotate: '-20deg' }]
  },
  question: {
    fontFamily: 'Anton',
    fontSize: 44,
    color: 'rgba(241,238,230,.18)'
  },
  rings: {
    height: 170,
    alignItems: 'center',
    justifyContent: 'center'
  },
  ring1: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    borderWidth: 1.5
  },
  ring2: {
    position: 'absolute',
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 1.5
  },
  pinDisc: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: INK,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 4, height: 4 }
  },
  or: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  orLine: { flex: 1, height: 1 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 52,
    paddingHorizontal: 18,
    borderRadius: 26,
    shadowColor: INK,
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 }
  },
  input: { flex: 1, height: 52 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hood: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 5,
    borderWidth: 1,
    justifyContent: 'center'
  }
})
