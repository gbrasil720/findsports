import { useMutation, useQuery } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import { LinearGradient } from 'expo-linear-gradient'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  type TextInput,
  View
} from 'react-native'
import Animated, {
  FadeInDown,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
  useAnimatedKeyboard,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { Actions, FollowUps } from '@/components/ai/actions'
import { AnswerMap } from '@/components/ai/answer-map'
import {
  ConfirmCard,
  DecisionLine,
  Receipt
} from '@/components/ai/confirmation'
import { Conversations } from '@/components/ai/conversations'
import { AiHeader, AiTopBar, RoundButton } from '@/components/ai/header'
import { AiIcon } from '@/components/ai/icons'
import { Mascot, MascotStill } from '@/components/ai/mascot'
import { UserMessage } from '@/components/ai/message'
import { type ContextPill, PromptInput } from '@/components/ai/prompt-input'
import { Reasoning } from '@/components/ai/reasoning'
import { AnswerText, CitedBar, FilterChips } from '@/components/ai/response'
import {
  Asleep,
  AsleepAction,
  Resume,
  StartTitle,
  startExamples
} from '@/components/ai/start'
import { type AiPalette, useAiPalette } from '@/components/ai/theme'
import { Chip, dayLabel } from '@/components/explore'
import { useExploreState } from '@/components/explore-state'
import { NAV, useLayout } from '@/components/layout'
import { EASE, haptic, SWAP } from '@/components/motion'
import { useOnline } from '@/components/offline-banner'
import { StackRail } from '@/components/side-nav'
import {
  ACID,
  Icon,
  INK,
  TextInput as Input,
  PAPER,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import {
  applyEvent,
  barsFound,
  chipSearch,
  clock,
  confirmText,
  followUps,
  fromSearchBar,
  historyOf,
  inNeighborhood,
  isThinking,
  mapFocus,
  newTurn,
  patchVersion,
  plainText,
  type Recent,
  type Reply,
  redoTurn,
  resumeLabel,
  saveRecent,
  shownReply,
  stepVersion,
  type Turn,
  thoughtLabel,
  versionLabel
} from '@/lib/ai-chat'
import type { Dubla } from '@/lib/ai-dubla'
import type { ChatBar, ConfirmResult } from '@/lib/ai-events'
import {
  newConversationId,
  openConversation,
  readRecents,
  writeRecents
} from '@/lib/ai-recents'
import { confirm, converse, stop as stopRun } from '@/lib/ai-stream'
import { authClient, onAccountGone } from '@/lib/auth-client'
import { formatKm, formatTime, isLive } from '@/lib/explore'
import { useSafeAreaInsets, useSkinBand } from '@/lib/insets'
import { mascotState } from '@/lib/mascot'
import { trpc } from '@/lib/trpc'

/*
 * Busca com IA (Rodada 24, 24a–24e; WEB-400): folha alta sobre o mapa,
 * aberta pela aba IA. A pessoa pergunta do seu jeito; `ai.converse` devolve
 * em fluxo o que a IA está fazendo (passos, ferramentas), os bares antes do
 * texto, o texto com citações e, no fim, o que ela entendeu (chips), as
 * fontes e as próximas perguntas. Ação que muda dado (marcar presença,
 * chamar amigo) só acontece no "Confirmar" (`ai.confirm`).
 *
 * As peças estão em `components/ai/`; as contas, em `lib/ai-chat.ts`. Em
 * desenvolvimento, `?dubla=1` troca o servidor pelo dublê (`lib/ai-dubla.ts`).
 *
 * O limite (10 por dia, 100 por mês) e a IA fora do ar não estão no design:
 * a frase entra no lugar da resposta, o subtítulo diz quando volta e o
 * atalho "Abrir a busca" leva à busca normal, que continua.
 */

/** Altura do cabeçalho fixo (17 de respiro + 44 do ícone + 8) até medir. */
const HEAD_HEIGHT = 69
// Entradas como constante de módulo (o Reanimated recomeça a entrada quando
// o objeto muda).
const IN = FadeInDown.duration(220)
  .easing(EASE)
  .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] })
const SETTLE = LinearTransition.duration(220).easing(EASE)
// Os bares chegam antes do texto, um depois do outro.
const BAR_IN = Array.from({ length: 8 }, (_, i) =>
  FadeInDown.delay(Math.min(i, 5) * 60)
    .duration(240)
    .easing(EASE)
    .withInitialValues({ opacity: 0, transform: [{ translateY: 10 }] })
)

const OUT = FadeOut.duration(120)

/** Raios da pílula "Perto"; o do perfil entra se não for um deles. */
const RADII = [1, 3, 5, 10]
const radiusChoices = (profile: number) =>
  [...new Set([...RADII, profile])].sort((a, b) => a - b)
const DAYS = ['today', 'tomorrow', null] as const
const DAY_LABELS = ['Hoje', 'Amanhã', 'Qualquer dia']
/** Entre o título do início e o campo. */
const START_GAP = 24
type DevState = 'pensando' | 'resposta' | 'confirmar' | 'feito'
const DEV_QUESTION: Record<DevState, string> = {
  pensando:
    'Quero ver o Corinthians hoje num lugar com telão e área externa, perto de Pinheiros',
  resposta:
    'Quero ver o Corinthians hoje num lugar com telão e área externa, perto de Pinheiros',
  confirmar: 'Marca que vou no Bar do Zé e chama a Marina',
  feito: 'Marca que vou no Bar do Zé e chama a Marina'
}

export default function AiSearch() {
  const router = useRouter()
  const palette = useAiPalette()
  const explore = useExploreState()
  const session = authClient.useSession()
  const insets = useSafeAreaInsets()
  const band = useSkinBand()
  // Fora do celular (Adaptativo 03, WEB-488) a busca ocupa a tela: conversas
  // à esquerda no tablet deitado e no Duo aberto, o mapa da resposta ao lado
  // no dobrável aberto e no 13″, embaixo no tablet em pé, em cima na mesa.
  const layout = useLayout()
  const sheet = layout.kind === 'phone'
  const duo = layout.nav === 'duoRail'
  // O rail do Galaxy Tab fica à esquerda (03q–03u).
  const rail = layout.nav === 'rail' ? NAV.rail.width : 0
  const W = layout.width - rail
  const fold =
    layout.kind === 'split' &&
    !duo &&
    (layout.gap > 0 || layout.split * 2 >= layout.width - 2)
  const convo = layout.kind === 'split' && !fold
  const convoW = duo
    ? layout.gap
      ? layout.split
      : 330
    : layout.width < 1150
      ? 300
      : 320
  const sideMap = fold || (convo && !duo && layout.wide)
  const mapW = fold
    ? layout.width - layout.split - layout.gap
    : Math.round((W - convoW) * 0.42)
  // A coluna de leitura: até 680 no meio no tablet em pé.
  const pad =
    layout.kind === 'stack'
      ? Math.max(24, (W - 680) / 2)
      : layout.kind === 'table'
        ? 20
        : convo
          ? 28
          : layout.kind === 'duoClosed'
            ? 16
            : 14
  // O cabeçalho do design (chatHead) só no tablet em pé e no dobrável com o
  // mapa; nos outros, as conversas, a faixa do Duo ou o mapa têm o voltar.
  const topBar = layout.kind === 'stack' || fold
  // A largura da coluna do chat, para o campo ficar em até 680 no meio dela.
  const chatW = convo
    ? W -
      convoW -
      layout.gap -
      (sideMap ? mapW : 0) -
      (duo ? NAV.duoRail.width : 0)
    : fold
      ? layout.split
      : layout.kind === 'duoClosed'
        ? W - NAV.duoRail.width
        : W
  const dockPad = Math.max(pad, (chatW - 680) / 2) - 12
  // Mesa: dois bares lado a lado, três acima de 800 (tableAI).
  const tableCols = layout.width > 800 ? 3 : 2
  const barWidth =
    layout.kind === 'table'
      ? (layout.width - 2 * pad - 10 * (tableCols - 1)) / tableCols
      : undefined
  useStatusBar(sheet || layout.kind === 'cover' ? 'light' : 'auto')
  // Navegador DEV: `?dubla=1` usa o dublê; `estado` já manda a pergunta de
  // cada tela (24b pensando, 24c resposta, 24d confirmar, 24e feito).
  // `pergunta`: o vazio da busca (WEB-544) abre já com o que a pessoa digitou,
  // numa conversa nova, e manda na hora.
  const params = useLocalSearchParams<{
    dubla?: Dubla
    estado?: DevState
    pergunta?: string
    replay?: string
  }>()
  const dubla = __DEV__ && params.dubla ? params.dubla : null
  const devState = __DEV__ ? params.estado : undefined
  // `?replay=<run_id>`: repassa a conversa gravada de uma conta de teste
  // (`ai.replay`, Houdini › IA › Registro), para ver como ela apareceu.
  const replayId = __DEV__ ? params.replay : undefined
  const replay = useQuery({
    ...trpc.ai.replay.queryOptions({ runId: replayId ?? '' }),
    enabled: !!replayId
  })

  const [conversation, setConversation] = useState(() =>
    devState || params.pergunta || replayId
      ? { id: newConversationId(), turns: [] }
      : openConversation.current
  )
  const turns = conversation.turns
  const setTurns = (update: (list: Turn[]) => Turn[]) =>
    setConversation((c) => ({ ...c, turns: update(c.turns) }))
  // Conversa guardada (a folha reabriu ou veio dos recentes) aparece pronta;
  // só turnos novos animam.
  const [restored, setRestored] = useState(() => turns.length > 0)
  const [recents, setRecents] = useState<Recent[]>(readRecents)
  // As conversas guardadas só abrem para a conta da sessão lida, dona delas
  // (`recentsStore`): a folha aberta antes disso relê quando ela chega.
  const accountId = session.data?.user.id
  useEffect(() => {
    if (accountId) setRecents(readRecents())
  }, [accountId])
  // Girar o tablet muda a largura da conversa, e a transição de layout dos
  // blocos ficava presa na largura antiga: a conversa monta de novo na nova,
  // pronta, sem replay das entradas.
  const [shownWidth, setShownWidth] = useState(layout.width)
  if (shownWidth !== layout.width) {
    setShownWidth(layout.width)
    setRestored(true)
  }
  const [draft, setDraft] = useState('')
  const [day, setDay] = useState<'today' | 'tomorrow' | null>('today')
  // Raio da pergunta: começa no do perfil e a pílula troca (`RADII`).
  const [radiusKm, setRadiusKm] = useState(
    () => session.data?.user.searchRadiusKm ?? 3
  )
  const [example, setExample] = useState(0)
  // A folha de conversas anteriores do celular (TestFlight 13, opção A).
  const [history, setHistory] = useState(false)
  const [introHeight, setIntroHeight] = useState(0)
  const [toggles, setToggles] = useState<boolean[]>([])
  const [flash, setFlash] = useState<{ id: string; at: number } | null>(null)
  const [dockHeight, setDockHeight] = useState(150)
  // O status quebra em duas linhas no início: o cabeçalho cresce.
  const [headHeight, setHeadHeight] = useState(HEAD_HEIGHT)
  const [viewHeight, setViewHeight] = useState(0)
  const input = useRef<TextInput>(null)
  const scroll = useRef<ScrollView>(null)
  const content = useRef<View>(null)
  const cards = useRef(new Map<string, View>())
  const running = useRef<AbortController | null>(null)
  // O `run_id` da mensagem em andamento, para o "parar" chegar ao servidor.
  const runId = useRef<string | null>(null)
  const stick = useRef(true)
  const now = Date.now()

  useEffect(() => {
    openConversation.current = conversation
  }, [conversation])
  useEffect(() => () => running.current?.abort(), [])
  // A conta saiu (ou entrou outra pelo link do e-mail) com a folha aberta: a
  // resposta em andamento para, e a conversa e os recentes daqui saem também,
  // senão o efeito dos recentes os gravaria de volta no arquivo. A resposta
  // parada só remenda turnos pelo id, que a conversa nova não tem.
  useEffect(
    () =>
      onAccountGone(() => {
        running.current?.abort()
        runId.current = null
        setRecents([])
        setConversation({ id: newConversationId(), turns: [] })
      }),
    []
  )

  const status = useQuery({
    ...trpc.ai.status.queryOptions(),
    enabled: !dubla
  })
  // `ai.enabled` já vem guardada da abertura do app: desligada, a tela abre
  // direto no "fora do ar", sem esperar o `ai.status`.
  const config = useQuery(trpc.appConfig.getPublic.queryOptions())
  const city = useQuery(trpc.pubs.getMyCity.queryOptions())
  const myTeams = useQuery({
    ...trpc.pubs.getMyTeams.queryOptions(),
    enabled: !!session.data
  })
  // O GP da F1 é para o aviso, não para "Torce para": fica fora do exemplo.
  const examples = startExamples(
    myTeams.data?.find((t) => t.kind !== 'race')?.name ?? null
  )
  const feedback = useMutation(trpc.ai.feedback.mutationOptions())
  const action = useMutation(trpc.ai.action.mutationOptions())

  const last = turns.at(-1)
  const lastReply = last ? shownReply(last) : undefined
  const busy = lastReply?.state === 'run'
  const streaming = busy && !!lastReply?.text
  const blocked =
    (lastReply?.state === 'limit' ? lastReply.limit : null) ??
    (status.data?.kind === 'limit' && !last ? status.data : null)
  const off =
    lastReply?.state === 'unavailable' ||
    (!last &&
      !dubla &&
      // A config guardada (5 min) só decide até o `ai.status` chegar: a IA
      // ligada há pouco não pode seguir "fora do ar" com o status pronto.
      (status.data
        ? status.data.kind === 'unavailable'
        : config.data?.['ai.enabled'] === false))
  // Antes do `ai.status`, a tela não promete nada: só o Jules, sem título,
  // campo nem chips, para o início não aparecer e trocar pelo "fora do ar"
  // logo depois (TestFlight 12).
  const checking = !dubla && !last && !off && !blocked && status.isPending
  // Sem rede na primeira abertura a leitura fica pausada: a mesma tela, sem
  // campo (a pergunta não sairia), mas dizendo o motivo em vez de "Chamando".
  const noSignal = checking && status.fetchStatus === 'paused'
  // Fora do ar antes de perguntar: o Jules dormindo (opção A), sem campo.
  const asleep = off && !last
  const pending =
    lastReply?.proposal && !lastReply.decision ? lastReply.proposal : null
  const online = useOnline()
  const mascot = mascotState(lastReply ?? null, {
    online,
    off,
    blocked: !!blocked,
    first: turns.length <= 1
  })

  // Contexto do campo: o local (aparelho, senão a cidade do perfil) e o dia.
  const origin = explore.device ?? (city.data ? city.data : null)
  const placeName = explore.district ?? city.data?.name ?? null
  const radii = radiusChoices(session.data?.user.searchRadiusKm ?? 3)

  // Chips tirados da última resposta: a busca dos que sobram, sem IA.
  const chips = lastReply?.done?.chips ?? []
  const removed = lastReply?.removed ?? []
  const fieldOrigin = origin ? { lat: origin.lat, lng: origin.lng } : null
  const rebuilt = removed.length
    ? chipSearch(chips, removed, fieldOrigin)
    : null
  const refined = useQuery({
    ...trpc.pubs.search.queryOptions(
      rebuilt?.input ?? { lat: 0, lng: 0, limit: 20 }
    ),
    enabled: !!rebuilt
  })

  const barsOf = (turn: Turn, reply: Reply): ChatBar[] => {
    if (turn !== last || !rebuilt || !refined.data) return reply.bars
    return inNeighborhood(refined.data.bars, rebuilt.neighborhood)
      .slice(0, 8)
      .map((b) => fromSearchBar(b, (g) => isLive(g, now)))
  }

  const send = (raw?: string, redoOf?: Turn) => {
    const message = (redoOf?.question ?? raw ?? draft).trim()
    if (!message || busy || blocked) {
      input.current?.focus()
      return
    }
    haptic.select()
    stick.current = true
    const id = redoOf?.id ?? (turns.at(-1)?.id ?? 0) + 1
    const before = redoOf ? turns.slice(0, turns.indexOf(redoOf)) : turns
    const turn = redoOf
      ? redoTurn(redoOf, Date.now())
      : newTurn(id, message, Date.now())
    const version = turn.versions.length - 1
    if (!redoOf) setDraft('')
    setRestored(false)
    setTurns((list) =>
      redoOf ? list.map((t) => (t.id === id ? turn : t)) : [...list, turn]
    )
    const patch = (fn: (reply: Reply) => Reply) =>
      setTurns((list) =>
        list.map((t) => (t.id === id ? patchVersion(t, version, fn) : t))
      )
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    runId.current = null
    const run = async () => {
      try {
        const stream = converse(
          {
            message,
            history: historyOf(before),
            origin: fieldOrigin,
            placeLabel: placeName,
            radiusKm: fieldOrigin ? radiusKm : undefined,
            day,
            useTastes: true,
            redo: !!redoOf || undefined
          },
          controller.signal,
          dubla ? { mode: dubla, hold: devState === 'pensando' } : null,
          replay.data?.events
        )
        for await (const event of stream) {
          if (controller.signal.aborted) return
          if (event.type === 'run') runId.current = event.runId
          if (event.type === 'done') haptic.success()
          patch((reply) => applyEvent(reply, event, Date.now()))
        }
        patch((reply) =>
          reply.state === 'run' ? { ...reply, state: 'unavailable' } : reply
        )
      } catch {
        patch((reply) =>
          controller.signal.aborted
            ? {
                ...reply,
                state: 'stopped',
                thoughtAt: reply.thoughtAt ?? Date.now()
              }
            : { ...reply, state: 'unavailable' }
        )
      }
    }
    run()
  }

  // Parar é explícito: sair da tela ou perder a rede não para no servidor.
  const stop = () => {
    haptic.select()
    if (runId.current) stopRun(runId.current, !!dubla)
    runId.current = null
    running.current?.abort()
  }

  // Ao terminar cada resposta, a conversa vai para os recentes do aparelho.
  const lastState = lastReply?.state
  useEffect(() => {
    if (!turns.length || lastState === 'run' || restored) return
    setRecents((list) => {
      const next = saveRecent(list, {
        id: conversation.id,
        title: turns[0]?.question ?? '',
        at: Date.now(),
        bars: barsFound(turns),
        turns
      })
      writeRecents(next)
      return next
    })
  }, [lastState, conversation.id, restored, turns])

  // Veio da busca sem resultado: manda o texto dela uma vez.
  const askedFrom = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: só na montagem
  useEffect(() => {
    const question = params.pergunta?.trim()
    if (!question || askedFrom.current) return
    askedFrom.current = true
    send(question)
  }, [])

  // Replay: manda a pergunta gravada quando ela chega.
  const replayed = useRef(false)
  useEffect(() => {
    if (!replay.data || replayed.current) return
    replayed.current = true
    send(replay.data.message)
  })

  // Navegador DEV: manda a pergunta da tela pedida.
  const devSent = useRef(false)
  useEffect(() => {
    // `require` dentro do `__DEV__`: o pior caso não entra no bundle de produção.
    if (__DEV__ && devState && !devSent.current) {
      devSent.current = true
      const {
        WORST_QUESTION
      }: typeof import('@/lib/ai-chat-demo') = require('@/lib/ai-chat-demo')
      send(dubla === 'pior' ? WORST_QUESTION : DEV_QUESTION[devState])
    }
  })

  // A proposta nova traz os interruptores como a IA sugeriu.
  const proposalId = pending?.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: só quando a proposta muda
  useEffect(() => {
    if (pending) setToggles(pending.actions.map((a) => a.on))
  }, [proposalId])
  // 24e no navegador DEV: confirma sozinho quando a resposta termina.
  const readyToConfirm = !!pending && !!lastReply?.done
  // biome-ignore lint/correctness/useExhaustiveDependencies: uma vez, com a proposta pronta
  useEffect(() => {
    if (devState !== 'feito' || !readyToConfirm || !pending) return
    const timer = setTimeout(
      () => approve(pending.actions.map((a) => a.on)),
      700
    )
    return () => clearTimeout(timer)
  }, [readyToConfirm])

  const approve = (values = toggles) => {
    if (!last || !lastReply?.proposal || !lastReply.done) return
    const proposal = lastReply.proposal
    const index = last.shown
    const id = last.id
    const kind = (k: string) =>
      values[proposal.actions.findIndex((a) => a.kind === k)] ?? false
    const patch = (fn: (reply: Reply) => Reply) =>
      setTurns((list) =>
        list.map((t) => (t.id === id ? patchVersion(t, index, fn) : t))
      )
    patch((r) => ({ ...r, decision: { kind: 'sending' } }))
    confirm(
      {
        runId: lastReply.done.runId,
        proposalId: proposal.id,
        actions: {
          going: kind('going'),
          call: kind('call'),
          remind: kind('remind')
        }
      },
      !!dubla
    )
      .then((result: ConfirmResult) => {
        haptic.success()
        patch((r) => ({ ...r, decision: { kind: 'approved', result } }))
      })
      .catch(() => {
        haptic.error()
        patch((r) => ({ ...r, decision: null }))
        Alert.alert('Não deu para confirmar', 'Tente de novo em instantes.')
      })
  }

  const refuse = () => {
    if (!last) return
    haptic.select()
    const index = last.shown
    setTurns((list) =>
      list.map((t) =>
        t.id === last.id
          ? patchVersion(t, index, (r) => ({
              ...r,
              decision: { kind: 'refused', at: clock(Date.now()) }
            }))
          : t
      )
    )
  }

  const removeChip = (key: string) => {
    if (!last) return
    const index = last.shown
    setTurns((list) =>
      list.map((t) =>
        t.id === last.id
          ? patchVersion(t, index, (r) => ({
              ...r,
              removed: [...r.removed, key]
            }))
          : t
      )
    )
  }

  const rate = (turn: Turn, value: 1 | -1) => {
    const reply = shownReply(turn)
    if (!reply.done) return
    const next = reply.feedback === value ? null : value
    haptic.select()
    setTurns((list) =>
      list.map((t) =>
        t.id === turn.id
          ? patchVersion(t, t.shown, (r) => ({ ...r, feedback: next }))
          : t
      )
    )
    if (!dubla) feedback.mutate({ runId: reply.done.runId, value: next })
  }

  const openBar = (runId: string | undefined, bar: ChatBar) => {
    if (runId && !dubla)
      action.mutate({ runId, kind: 'open_bar', barId: bar.id })
    // A página do bar sai da folha: dentro dela, a folha do "Vou assistir"
    // não abre (folha sobre folha). A conversa fica guardada para a volta.
    router.back()
    router.push({
      pathname: '/bar/[id]',
      params: {
        id: bar.id,
        km: bar.distanceKm === null ? undefined : String(bar.distanceKm),
        name: bar.name,
        photo: bar.photoUrl ?? undefined,
        walk: explore.device ? '1' : undefined,
        ai: runId && !dubla ? runId : undefined
      }
    })
  }

  // "Ver no mapa": o Explorar enquadra os bares da resposta à vista e o
  // ponto da busca (WEB-432), e os desenha como gotas junto com os dele.
  const showOnMap = () => {
    const shown = last ? barsOf(last, shownReply(last)) : []
    const focus = mapFocus(shown, chips, fieldOrigin, radiusKm)
    if (!focus) return
    explore.setFocus(focus, shown)
    router.back()
    router.navigate('/explore')
  }

  // A citação leva até o card do bar e o faz piscar.
  const goToBar = (barId: string) => {
    const card = cards.current.get(barId)
    const root = content.current
    if (!card || !root) return
    haptic.select()
    card.measureLayout(root, (_x, y) => {
      scroll.current?.scrollTo({
        y: Math.max(0, y - headHeight - 12),
        animated: true
      })
      setFlash({ id: barId, at: Date.now() })
    })
  }

  const newConversation = () => {
    running.current?.abort()
    if (!turns.length) {
      input.current?.focus()
      return
    }
    haptic.select()
    setRestored(false)
    setConversation({ id: newConversationId(), turns: [] })
  }

  // A busca das Conversas sem resultado (TestFlight 13, opção F): a seta
  // pergunta o termo ao Jules numa conversa nova. Espera a conversa vazia
  // montar antes de mandar, senão a pergunta entraria na anterior.
  const [asking, setAsking] = useState<string | null>(null)
  const askNew = (question: string) => {
    setHistory(false)
    newConversation()
    setAsking(question)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: manda uma vez, com a conversa nova já na tela
  useEffect(() => {
    if (!asking || turns.length) return
    setAsking(null)
    send(asking)
  }, [asking, turns.length])

  const forget = (recent: Recent) => {
    haptic.select()
    setRecents((list) => {
      const next = list.filter((r) => r.id !== recent.id)
      writeRecents(next)
      return next
    })
  }

  const reopen = (recent: Recent) => {
    haptic.select()
    setRestored(true)
    setConversation({ id: recent.id, turns: recent.turns })
  }

  const lastBars = last && lastReply ? barsOf(last, lastReply) : []
  const subtitle = noSignal
    ? 'Sem conexão'
    : checking
      ? 'Chamando o Jules…'
      : busy
        ? lastReply?.proposal
          ? 'Esperando sua confirmação'
          : 'Procurando…'
        : blocked
          ? `Volta ${resumeLabel(blocked.resumesAt, now)}`
          : off
            ? 'Fora do ar agora'
            : lastReply?.decision?.kind === 'sending'
              ? 'Confirmando…'
              : lastReply?.decision?.kind === 'approved'
                ? 'Feito'
                : lastReply?.decision?.kind === 'refused'
                  ? 'Nada foi feito'
                  : pending
                    ? 'Esperando sua confirmação'
                    : lastReply?.state === 'stopped'
                      ? 'Parei aqui'
                      : lastReply?.done && !lastReply.proposal
                        ? lastBars.length
                          ? `Achei ${lastBars.length} ${lastBars.length === 1 ? 'bar' : 'bares'} para você`
                          : 'Nenhum bar com esse pedido'
                        : 'Conhece os bares, a agenda e os seus gostos'
  const spinning =
    (busy && !lastReply?.proposal) || lastReply?.decision?.kind === 'sending'

  const placeholder = blocked
    ? `O chat volta ${resumeLabel(blocked.resumesAt, now)}`
    : off && !last
      ? 'O Jules está fora do ar'
      : busy
        ? 'Responda ou espere eu terminar…'
        : pending
          ? 'Mude algo antes de confirmar…'
          : lastReply?.decision?.kind === 'approved'
            ? 'Pergunte outra coisa…'
            : last
              ? 'Refine ou pergunte outra coisa…'
              : examples[example % examples.length]

  const followItems =
    !busy && !pending && lastReply?.done && last
      ? followUps(lastReply.done.suggestions, lastBars.length > 0)
      : []

  // No início, o exemplo do campo troca a cada 3 s enquanto nada é digitado.
  const rotating = !turns.length && !draft && !blocked && !off
  useEffect(() => {
    if (!rotating) return
    const id = setInterval(() => setExample((i) => i + 1), 3000)
    return () => clearInterval(id)
  }, [rotating])

  const pills: ContextPill[] = [
    ...(fieldOrigin
      ? [
          {
            key: 'place',
            name: 'Distância',
            options: radii.map((km) => `Perto · ${km} km`),
            selected: Math.max(0, radii.indexOf(radiusKm)),
            onSelect: (i: number) => setRadiusKm(radii[i] ?? radiusKm)
          }
        ]
      : []),
    {
      key: 'day',
      name: 'Dia',
      options: DAY_LABELS,
      selected: DAYS.indexOf(day),
      onSelect: (i: number) => setDay(DAYS[i] ?? 'today')
    }
  ]

  // Início (D simples): o Jules, o título e o campo juntos no meio da folha.
  // O rodapé sobe `lift` e o título desce o mesmo tanto, centrando o grupo.
  const starting = !turns.length && !asleep
  const lift =
    starting && viewHeight && introHeight
      ? Math.max(
          0,
          (viewHeight - headHeight - introHeight - START_GAP - dockHeight) / 2
        )
      : 0
  const placed = !starting || lift > 0 || (!!viewHeight && !!introHeight)
  const startLift = useSharedValue(0)
  const liftSet = useRef(false)
  useEffect(() => {
    if (!placed) return
    // A primeira posição entra seca; depois, desce e sobe com o início.
    if (!liftSet.current) startLift.set(lift)
    else startLift.set(withTiming(lift, { duration: 320, easing: EASE }))
    liftSet.current = true
  }, [lift, placed, startLift])

  const keyboard = useAnimatedKeyboard()
  // O rodapé sobe junto do teclado, só por transform (30 pt de respiro sem
  // teclado; 10 pt acima dele). No início ele já está no meio: só passa
  // dali quando o teclado o alcança.
  const footer = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: -Math.max(keyboard.height.get() - 20, startLift.get(), 0)
      }
    ]
  }))
  // Com o teclado passando do campo, o título sai e o Jules sobe um pouco.
  const rise = useAnimatedStyle(() => {
    const over = Math.max(0, keyboard.height.get() - 20 - startLift.get())
    return { transform: [{ translateY: -over * 0.5 }] }
  })
  const titleFade = useAnimatedStyle(() => {
    const over = Math.max(0, keyboard.height.get() - 20 - startLift.get())
    return { opacity: Math.max(0, 1 - over / 90) }
  })

  const answerMap = (
    <AnswerMap
      bars={lastBars}
      frame={mapFocus(lastBars, chips, fieldOrigin, radiusKm)}
      origin={explore.device ?? fieldOrigin}
      palette={palette}
      pillTop={layout.kind === 'stack' ? 14 : insets.top + 8}
      onBar={(bar) => openBar(lastReply?.done?.runId, bar)}
    />
  )
  const chat = (
    <>
      {/* Filho direto da tela, com flex: 1: numa folha nativa o
          react-native-screens mede outro caminho e o conteúdo some. */}
      <ScrollView
        ref={scroll}
        style={[styles.sheet, { backgroundColor: palette.sheetBg }]}
        contentContainerStyle={{ paddingTop: headHeight }}
        onLayout={(e) => setViewHeight(e.nativeEvent.layout.height)}
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={64}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } =
            e.nativeEvent
          // Gruda no fim enquanto a pessoa não rolou para cima.
          stick.current =
            contentOffset.y + layoutMeasurement.height > contentSize.height - 80
        }}
        onContentSizeChange={() => {
          // Com o texto chegando em pedaços, uma rolagem animada por pedaço
          // treme: acompanha seco e só anima quando entra um bloco inteiro.
          if (stick.current && turns.length)
            scroll.current?.scrollToEnd({ animated: !streaming })
        }}
      >
        <LayoutAnimationConfig
          key={`${conversation.id}:${shownWidth}`}
          skipEntering={restored}
          skipExiting
        >
          <View
            ref={content}
            collapsable={false}
            style={[styles.body, sheet ? null : { paddingHorizontal: pad }]}
          >
            {asleep ? (
              <Asleep
                palette={palette}
                // A folha menos o cabeçalho, o rodapé e as margens do corpo.
                minHeight={Math.max(
                  0,
                  viewHeight - headHeight - dockHeight - 36
                )}
              />
            ) : null}
            {starting ? (
              <Animated.View
                onLayout={(e) => setIntroHeight(e.nativeEvent.layout.height)}
                style={[{ marginTop: Math.max(0, lift - 6) }, rise]}
              >
                <Mascot
                  state={mascot}
                  palette={palette}
                  style={styles.mascotStart}
                />
                {checking ? null : (
                  <Animated.View style={titleFade}>
                    <StartTitle
                      notice={
                        blocked
                          ? `Você usou as perguntas ${blocked.scope === 'day' ? 'de hoje' : 'deste mês'}. O chat volta ${resumeLabel(blocked.resumesAt, now)}; a busca normal continua.`
                          : null
                      }
                      palette={palette}
                    />
                  </Animated.View>
                )}
              </Animated.View>
            ) : null}
            {(barWidth ? turns.slice(-1) : turns).map((turn) => (
              <TurnView
                key={turn.id}
                barWidth={barWidth}
                turn={turn}
                bars={barsOf(turn, shownReply(turn)).slice(
                  0,
                  barWidth ? tableCols : undefined
                )}
                isLast={turn === last}
                busy={busy}
                now={now}
                palette={palette}
                toggles={toggles}
                flash={flash}
                cardRef={(id, view) => {
                  if (view) cards.current.set(id, view)
                  else cards.current.delete(id)
                }}
                onBar={(bar) => openBar(shownReply(turn).done?.runId, bar)}
                onCite={goToBar}
                onRemoveChip={
                  turn === last && chipSearch(chips, [], fieldOrigin)
                    ? removeChip
                    : undefined
                }
                onToggle={(i) =>
                  setToggles((list) => list.map((v, j) => (j === i ? !v : v)))
                }
                onConfirm={() => approve()}
                onRefuse={refuse}
                onCode={(eventId) => {
                  router.back()
                  router.push({
                    pathname: '/codigo/[eventId]',
                    params: { eventId }
                  })
                }}
                onCopy={(value) => {
                  Clipboard.setStringAsync(value).catch(() => {})
                  haptic.success()
                }}
                onShare={(value) =>
                  Share.share({ message: value }).catch(() => {})
                }
                onRedo={() => send(undefined, turn)}
                onRate={(value) => rate(turn, value)}
                onVersion={(by) =>
                  setTurns((list) =>
                    list.map((t) => (t.id === turn.id ? stepVersion(t, by) : t))
                  )
                }
              />
            ))}
            {/* As sugestões vêm na conversa, logo depois da resposta (`.sug`). */}
            {followItems.length ? (
              <View style={{ marginHorizontal: -16 }}>
                <FollowUps
                  key={`${last?.id}-${last?.shown}`}
                  items={followItems}
                  palette={palette}
                  onAsk={(q) => send(q)}
                  onMap={showOnMap}
                />
              </View>
            ) : null}
            {layout.kind === 'stack' && lastBars.length ? (
              <Animated.View
                entering={IN}
                style={[
                  styles.stackMap,
                  {
                    height: Math.max(240, Math.min(560, layout.height - 790))
                  }
                ]}
              >
                {answerMap}
              </Animated.View>
            ) : null}
          </View>
        </LayoutAnimationConfig>
        <View style={{ height: dockHeight + 16 }} />
      </ScrollView>

      {/* O resto por cima do ScrollView numa camada só: a folha nativa do
          iOS 26 espera no máximo dois filhos ao lado do ScrollView. */}
      <View
        collapsable={false}
        pointerEvents="box-none"
        style={StyleSheet.absoluteFill}
      >
        {sheet ? (
          <View
            // A folha sobe até perto da barra de status: na pele, a faixa
            // cobriria o cabeçalho.
            style={[
              styles.top,
              { backgroundColor: palette.sheetBg, paddingTop: band }
            ]}
            onLayout={(e) => setHeadHeight(e.nativeEvent.layout.height)}
          >
            <AiHeader
              status={subtitle}
              busy={spinning}
              quiet={!!blocked || off}
              down={asleep}
              palette={palette}
              onNew={turns.length && !asleep ? newConversation : undefined}
              onHistory={asleep ? undefined : () => setHistory(true)}
              onClose={() => router.back()}
            />
          </View>
        ) : (
          <View
            style={[
              styles.top,
              {
                // Em tela cheia não há mapa atrás: o cabeçalho é opaco.
                backgroundColor: palette.sheet,
                paddingTop:
                  layout.kind === 'table'
                    ? 14
                    : insets.top + (topBar ? 20 : 18),
                paddingBottom: topBar ? 14 : 0,
                paddingHorizontal: pad
              }
            ]}
            onLayout={(e) => setHeadHeight(e.nativeEvent.layout.height)}
          >
            {topBar ? (
              <AiTopBar
                palette={palette}
                onBack={rail ? undefined : () => router.back()}
                onNew={newConversation}
              />
            ) : null}
          </View>
        )}
        <Animated.View
          style={[
            styles.dock,
            footer,
            sheet ? null : { paddingHorizontal: dockPad },
            // Até o início se medir, o campo não aparece no pé e pula.
            placed ? null : { opacity: 0 }
          ]}
          onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}
        >
          {/* Borda de rolagem: a conversa some aos poucos sob o rodapé. */}
          <LinearGradient
            pointerEvents="none"
            colors={[`${palette.sheet}00`, palette.sheet]}
            locations={[0, 0.3]}
            style={StyleSheet.absoluteFill}
          />
          {/* A taça fica presa acima do campo durante a conversa: no meio dela,
            a rolagem até o fim a tirava da tela assim que o texto chegava. */}
          {turns.length ? (
            <Mascot
              state={mascot}
              palette={palette}
              style={styles.mascotDock}
            />
          ) : null}
          {asleep ? (
            <AsleepAction
              onPress={() => {
                router.back()
                router.push('/busca')
              }}
            />
          ) : checking ? null : blocked || off ? (
            <View style={styles.pills}>
              <Chip
                label="Abrir a busca"
                icon="search"
                on={false}
                onPress={() => {
                  router.back()
                  router.push('/busca')
                }}
              />
            </View>
          ) : null}
          {checking || asleep ? null : (
            <PromptInput
              inputRef={input}
              draft={draft}
              onDraft={setDraft}
              placeholder={placeholder}
              busy={busy}
              editable={!blocked && !(off && !last)}
              // As pílulas valem no início e na conversa: o contexto segue.
              pills={pills}
              sendEmpty={!turns.length && !blocked}
              palette={palette}
              onSend={() =>
                send(
                  draft.trim() || turns.length
                    ? undefined
                    : examples[example % examples.length]
                )
              }
              onStop={stop}
            />
          )}
          {/* Digitando, a linha some sem sair do lugar: o campo não pula. */}
          {starting && !checking && !blocked && !convo && recents[0] ? (
            <View
              pointerEvents={draft ? 'none' : 'auto'}
              style={{ opacity: draft ? 0 : 1 }}
            >
              <Resume
                recent={recents[0]}
                now={now}
                palette={palette}
                onPress={() => recents[0] && reopen(recents[0])}
              />
            </View>
          ) : null}
        </Animated.View>
        {/* A lista do tablet numa folha, com o "+" de conversa nova dentro. */}
        <Modal
          visible={history}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setHistory(false)}
        >
          <Conversations
            recents={recents}
            current={conversation.id}
            now={now}
            palette={palette}
            top={22}
            inSheet
            onClose={() => setHistory(false)}
            onOpen={(r) => {
              setHistory(false)
              reopen(r)
            }}
            onNew={() => {
              setHistory(false)
              newConversation()
            }}
            onAsk={askNew}
            onDelete={forget}
          />
        </Modal>
      </View>
    </>
  )
  if (sheet) return chat

  // Tela de fora do Z Flip 8 (03j): a última pergunta, o melhor resultado e
  // o botão grande de falar.
  if (layout.kind === 'cover') {
    const best = lastBars[0]
    return (
      <View
        style={[
          styles.cover,
          { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 18 }
        ]}
      >
        <View style={styles.coverHead}>
          <MascotStill size={18} />
          <Text style={[styles.coverKicker, { flex: 1 }]}>JULES</Text>
          <Text style={styles.coverClock}>{clock(now)}</Text>
        </View>
        {last ? (
          <Text style={[text(16, 'Regular', 1.4), { color: '#d6d3cb' }]}>
            “{last.question}”
          </Text>
        ) : null}
        {best ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => openBar(lastReply?.done?.runId, best)}
            style={styles.coverBar}
          >
            {best.photoUrl ? (
              <Image
                source={{ uri: best.photoUrl }}
                style={styles.coverPhoto}
              />
            ) : (
              <View style={styles.coverPhoto} />
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={[text(14.5, 'Bold', 1.3), { color: PAPER }]}
                numberOfLines={1}
              >
                {best.name}
              </Text>
              <Text style={[text(12, 'Regular', 1.4), { color: '#a8a49b' }]}>
                {[
                  best.distanceKm === null ? null : formatKm(best.distanceKm),
                  lastBars.length > 1 ? `+${lastBars.length - 1} bares` : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </Pressable>
        ) : null}
        {/* Sem rede, chamando ou fora do ar: só o motivo, sem campo. */}
        {checking || asleep ? (
          <Text style={[text(16, 'Regular', 1.4), { color: '#d6d3cb' }]}>
            {subtitle}
          </Text>
        ) : (
          <>
            {/* ponytail: o microfone abre o teclado (o ditado é do sistema), como
            no celular; gravar segurando exige reconhecimento de voz próprio. */}
            <Input
              ref={input}
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={() => send()}
              returnKeyType="send"
              style={styles.coverInput}
            />
            <View style={styles.coverFoot}>
              <Text style={[text(11, 'Regular', 1.35), styles.coverHint]}>
                Segure para falar
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Falar a pergunta"
                onPress={() => input.current?.focus()}
                style={styles.coverMic}
              >
                <AiIcon name="mic" size={32} color={INK} />
              </Pressable>
            </View>
          </>
        )}
      </View>
    )
  }

  const table = layout.kind === 'table'
  return (
    <View
      style={[
        styles.full,
        {
          backgroundColor: palette.sheet,
          flexDirection: table ? 'column' : 'row',
          paddingLeft: rail
        }
      ]}
    >
      {convo ? (
        <View style={{ width: convoW }}>
          <Conversations
            recents={recents}
            current={conversation.id}
            now={now}
            palette={palette}
            top={insets.top + 18}
            onOpen={reopen}
            onNew={newConversation}
            onAsk={askNew}
            onBack={duo || rail ? undefined : () => router.back()}
          />
        </View>
      ) : null}
      {table ? (
        <View style={{ height: layout.split, marginBottom: layout.gap }}>
          {answerMap}
          {/* A mesa não tem por onde sair no design: o voltar no canto. */}
          <View style={[styles.mapBack, { top: insets.top + 8 }]}>
            <RoundButton
              icon="back"
              label="Voltar"
              palette={palette}
              onPress={() => router.back()}
            />
          </View>
        </View>
      ) : null}
      <View
        style={{
          flex: 1,
          marginLeft: convo ? layout.gap : 0,
          marginRight: duo ? NAV.duoRail.width : 0
        }}
      >
        {chat}
      </View>
      {sideMap ? (
        <View style={{ width: mapW, marginLeft: fold ? layout.gap : 0 }}>
          {answerMap}
        </View>
      ) : null}
      {duo ? (
        // Duo (03a–03c): voltar e nova conversa na faixa da direita.
        <View
          style={[
            styles.duoControls,
            layout.kind === 'duoClosed'
              ? { right: 26, top: 176 }
              : { right: 13, bottom: 30 }
          ]}
        >
          {(['back', 'plus'] as const).map((icon) => (
            <RoundButton
              key={icon}
              icon={icon}
              label={icon === 'back' ? 'Voltar' : 'Nova conversa'}
              palette={palette}
              size={layout.kind === 'duoClosed' ? 50 : 56}
              onPress={icon === 'back' ? () => router.back() : newConversation}
            />
          ))}
        </View>
      ) : null}
      {rail ? <StackRail current="explore" /> : null}
    </View>
  )
}

/** Uma troca: a pergunta e a versão da resposta que está na tela. */
function TurnView({
  barWidth,
  turn,
  bars,
  isLast,
  busy,
  now,
  palette,
  toggles,
  flash,
  cardRef,
  onBar,
  onCite,
  onRemoveChip,
  onToggle,
  onConfirm,
  onRefuse,
  onCode,
  onCopy,
  onShare,
  onRedo,
  onRate,
  onVersion
}: {
  /** Na mesa, os bares lado a lado (03d, 03g): a largura de cada um. */
  barWidth?: number
  turn: Turn
  bars: ChatBar[]
  isLast: boolean
  busy: boolean
  now: number
  palette: AiPalette
  toggles: boolean[]
  flash: { id: string; at: number } | null
  cardRef: (id: string, view: View | null) => void
  onBar: (bar: ChatBar) => void
  onCite: (barId: string) => void
  onRemoveChip?: (key: string) => void
  onToggle: (index: number) => void
  onConfirm: () => void
  onRefuse: () => void
  onCode: (eventId: string) => void
  onCopy: (value: string) => void
  onShare: (value: string) => void
  onRedo: () => void
  onRate: (value: 1 | -1) => void
  onVersion: (by: -1 | 1) => void
}) {
  // Na mesa (03d, 03g) a conversa é só a última resposta: o texto e os bares
  // lado a lado, como o design; a pergunta, o raciocínio, as fontes e as
  // ações ficam no celular e no tablet.
  const compact = !!barWidth
  const reply = shownReply(turn)
  const thinking = isThinking(reply)
  const decision = reply.decision
  const approved = decision?.kind === 'approved' ? decision.result : null
  // O número de cada bar citado é a posição dele na resposta original.
  const numberOf = (barId: string) => {
    const i = reply.bars.findIndex((b) => b.id === barId)
    return i < 0 ? null : i + 1
  }
  const proposal = reply.proposal
  const when = proposal
    ? `${dayLabel(proposal.game.startsAt, now).toLocaleLowerCase('pt-BR')} ${formatTime(proposal.game.startsAt)}`
    : ''
  // Ferramenta esperando confirmação fica fora do raciocínio (24d).
  // Se a resposta caiu ou foi parada, nada fica "Aguardando você".
  const live = reply.state === 'run' || reply.state === 'done'
  const waiting = live ? reply.tools.filter((t) => t.state !== 'done') : []
  const answer = approved ? confirmText(approved) : reply.text
  const finished = reply.state === 'done' || reply.state === 'stopped'
  // Enquanto o texto cresce, a transição de layout recomeçaria a cada pedaço
  // em todos os blocos de baixo: eles assentam quando o texto para.
  const settle =
    isLast && reply.state === 'run' && reply.text ? undefined : SETTLE

  return (
    <>
      {compact ? null : (
        <Animated.View entering={IN} layout={settle}>
          <UserMessage palette={palette}>{turn.question}</UserMessage>
        </Animated.View>
      )}

      {/* Depois do "Confirmar", o raciocínio sai e ficam as linhas (24e).
          "Pensando" aparece já no envio: o primeiro passo só chega quando o
          modelo pede a primeira ferramenta, alguns segundos depois. */}
      {(reply.steps.length || thinking) &&
      !approved &&
      !(compact && !thinking) ? (
        <Animated.View entering={IN} exiting={OUT} layout={settle}>
          <Reasoning
            steps={reply.steps}
            thinking={thinking}
            label={thoughtLabel(reply)}
            palette={palette}
          />
        </Animated.View>
      ) : null}

      {approved ? (
        <Animated.View entering={IN} layout={settle}>
          <Receipt
            result={approved}
            palette={palette}
            onCode={proposal ? () => onCode(proposal.game.id) : undefined}
          />
        </Animated.View>
      ) : null}

      {reply.state === 'unavailable' ? (
        <Animated.View entering={IN} layout={settle}>
          <Text style={[styles.answer, { color: palette.ink }]}>
            Não consegui responder agora. Tente de novo em instantes; a busca
            normal continua.
          </Text>
        </Animated.View>
      ) : null}
      {reply.state === 'limit' && reply.limit ? (
        <Animated.View entering={IN} layout={settle}>
          <Text style={[styles.answer, { color: palette.ink }]}>
            Você usou as perguntas{' '}
            {reply.limit.scope === 'day' ? 'de hoje' : 'deste mês'}. O chat
            volta{' '}
            <Text style={{ fontFamily: 'Archivo-Bold' }}>
              {resumeLabel(reply.limit.resumesAt, now)}
            </Text>
            ; a busca normal continua.
          </Text>
        </Animated.View>
      ) : null}
      {reply.state === 'stopped' && !reply.text ? (
        <Animated.View entering={IN} layout={settle}>
          <Text style={[styles.answer, { color: palette.muted }]}>
            Você parou a resposta.
          </Text>
        </Animated.View>
      ) : null}

      {answer && !proposal && !waiting.some((t) => t.state === 'wait') ? (
        <Animated.View
          key={`texto-${turn.shown}`}
          entering={turn.versions.length > 1 ? SWAP : IN}
          layout={settle}
        >
          <AnswerText
            text={answer}
            count={reply.bars.length}
            palette={palette}
            onCite={(n) => {
              const bar = reply.bars[n - 1]
              if (bar) onCite(bar.id)
            }}
          />
        </Animated.View>
      ) : null}
      {/* "Pelos seus gostos: …" (TestFlight 13): o servidor escreve com os
          fatos do banco, só quando eles pesaram; some se a busca foi refeita. */}
      {reply.done?.tastes && !proposal && !reply.removed.length ? (
        <Animated.View
          entering={IN}
          layout={settle}
          style={[
            styles.tastes,
            {
              backgroundColor: palette.dark
                ? 'rgba(201,241,53,.08)'
                : 'rgba(127,154,18,.1)'
            }
          ]}
        >
          <Icon name="star" size={15} color={palette.dark ? ACID : '#5d7010'} />
          <Text
            style={[
              text(13.5, 'Regular', 1.4),
              { color: palette.ink, flex: 1 }
            ]}
          >
            {reply.done.tastes}
          </Text>
        </Animated.View>
      ) : null}
      {approved ? (
        <Animated.View entering={IN} layout={settle}>
          <AnswerText text={answer} count={0} palette={palette} />
        </Animated.View>
      ) : null}

      {reply.done?.chips.length && !compact ? (
        <Animated.View entering={IN} layout={settle}>
          <FilterChips
            chips={reply.done.chips.filter(
              (c) => !reply.removed.includes(c.key)
            )}
            palette={palette}
            onRemove={
              onRemoveChip ? (chip) => onRemoveChip(chip.key) : undefined
            }
          />
        </Animated.View>
      ) : null}

      {/* Busca refeita sem bares (o design não desenha): a frase no lugar. */}
      {reply.removed.length && reply.bars.length && !bars.length ? (
        <Animated.View entering={IN} layout={settle}>
          <Text
            style={[styles.note, { color: palette.muted, textAlign: 'left' }]}
          >
            Sem bares com esses filtros. Tire outro ou pergunte de novo.
          </Text>
        </Animated.View>
      ) : null}

      {/* Os cards chegam com a ferramenta, antes do texto. */}
      {bars.length ? (
        <Animated.View
          layout={settle}
          style={[{ gap: 10 }, barWidth ? styles.barGrid : null]}
        >
          {bars.map((bar, i) => (
            <Animated.View
              key={bar.id}
              entering={BAR_IN[i]}
              layout={settle}
              style={barWidth ? { width: barWidth } : null}
            >
              <CitedBar
                ref={(view) => cardRef(bar.id, view)}
                bar={bar}
                n={numberOf(bar.id)}
                now={now}
                palette={palette}
                flash={flash?.id === bar.id ? flash.at : undefined}
                onPress={() => onBar(bar)}
              />
            </Animated.View>
          ))}
        </Animated.View>
      ) : null}

      {/* Um só cartão do pedir ao confirmar: "Confirmar" vira o giro nele. */}
      {proposal && (!decision || decision.kind === 'sending') ? (
        <Animated.View entering={IN} exiting={OUT} layout={settle}>
          <ConfirmCard
            proposal={proposal}
            values={isLast ? toggles : proposal.actions.map((a) => a.on)}
            when={when}
            sending={decision?.kind === 'sending'}
            palette={palette}
            onToggle={onToggle}
            onConfirm={onConfirm}
            onRefuse={onRefuse}
          />
        </Animated.View>
      ) : null}
      {decision?.kind === 'refused' ? (
        <Animated.View entering={IN} layout={settle}>
          <DecisionLine
            approved={false}
            label="Você recusou · nada foi feito"
            at={decision.at}
            palette={palette}
          />
        </Animated.View>
      ) : null}

      {/* Com a confirmação na tela (24d) a resposta ainda não existe: sem ações. */}
      {!compact &&
      finished &&
      (reply.text || approved) &&
      !(busy && isLast) &&
      !(proposal && (!decision || decision.kind === 'sending')) ? (
        <Animated.View entering={IN} layout={settle}>
          <Actions
            feedback={reply.feedback}
            version={versionLabel(turn)}
            palette={palette}
            onCopy={() => onCopy(plainText(answer))}
            onRedo={onRedo}
            onRate={onRate}
            onShare={() => onShare(plainText(answer))}
            onVersion={onVersion}
          />
        </Animated.View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  // O palco da taça: largo, para a gota pular e o comparar caber.
  tastes: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14
  },
  mascotStart: { height: 168, marginHorizontal: -16, marginBottom: -8 },
  mascotDock: { height: 112, marginTop: -6, marginBottom: -12 },
  sheet: { flex: 1 },
  full: { flex: 1 },
  barGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  mapBack: { position: 'absolute', right: 16 },
  duoControls: { position: 'absolute', gap: 10, zIndex: 40 },
  stackMap: { borderRadius: 10, overflow: 'hidden' },
  cover: { flex: 1, backgroundColor: INK, paddingHorizontal: 22, gap: 12 },
  coverHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  coverKicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.66,
    color: ACID
  },
  coverClock: { fontFamily: 'GeistMono-SemiBold', fontSize: 12, color: PAPER },
  coverBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 6,
    backgroundColor: '#1c1c18'
  },
  coverPhoto: {
    width: 44,
    height: 44,
    borderRadius: 4,
    backgroundColor: '#2a2a25'
  },
  coverInput: { position: 'absolute', width: 1, height: 1, opacity: 0 },
  coverFoot: {
    marginTop: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 16
  },
  coverHint: { color: '#a8a49b', flexShrink: 1 },
  coverMic: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 0 0 8px rgba(201,241,53,.18), 4px 4px 0 #000'
  },
  top: { position: 'absolute', top: 0, left: 0, right: 0 },
  body: { paddingTop: 6, paddingHorizontal: 16, paddingBottom: 14, gap: 14 },
  answer: { ...text(15.5, 'Regular', 1.5) },
  note: { ...text(12.5, 'Regular', 1.4), textAlign: 'center' },
  pills: { flexDirection: 'row', paddingHorizontal: 12 },
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    paddingBottom: 30,
    gap: 10
  }
})
