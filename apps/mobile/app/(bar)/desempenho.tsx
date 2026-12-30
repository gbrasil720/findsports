import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import {
  comparisonStartsOn,
  performanceStage,
  sinceLive,
  untilGame
} from '@findsports_oficial/db/performance-history'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import {
  DayBoard,
  InkCallout,
  OwnerCard,
  OwnerLabel,
  OwnerRow,
  ownerText,
  PlanNudge,
  useMinuteNow
} from '@/components/bar-owner'
import { HardShadow } from '@/components/explore'
import { useShotSource } from '@/components/explore-state'
import { useNavInsets } from '@/components/layout'
import { EASE, haptic } from '@/components/motion'
import { PlanMedal } from '@/components/plan-medal'
import { useProfileAlert } from '@/components/profile-alert'
import { usePalette } from '@/components/theme'
import {
  ACID,
  ErrorState,
  Icon,
  INK,
  PAPER,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { dayMonth, delta, nextGameWhen, shortDate } from '@/lib/bar-owner'
import { useSafeAreaInsets } from '@/lib/insets'
import { useOwnerBar } from '@/lib/owner'
import { trpc } from '@/lib/trpc'

/*
 * Desempenho (rodada 10, tela 4, 30a): o número principal em placar com o
 * gráfico diário logo abaixo (arraste para ver o dia), o funil do perfil ao
 * balcão (viram, se interessaram, marcaram, validaram), os melhores jogos,
 * WhatsApp e rota, e a entrega Elite. Fora do Elite, as duas últimas etapas do
 * funil ficam trancadas no lugar delas, com o convite dentro do card: um só por
 * tela (dono, 17/12/2026).
 *
 * Movimento: arrastar o gráfico mostra o dia sob o dedo, 1:1 (marcador e
 * rótulo seguem o x; um toque de seleção por dia). O resto troca seco.
 */

const PERIODS = [7, 30, 90] as const
// O trilho tracejado das etapas que o plano não mostra (sobra sai no corte).
const DASHES = Array.from({ length: 60 }, (_, i) => String(i))
const BAR = LinearTransition.duration(300).easing(EASE)

export default function Desempenho() {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const nav = useNavInsets()
  const shot = useShotSource('desempenho')
  const reduced = useReducedMotion()
  useStatusBar(palette.dark ? 'light' : 'dark')
  const owner = useOwnerBar()
  const entitlements = useQuery(
    trpc.commercialAnalytics.getMyEntitlements.queryOptions()
  )
  const max = entitlements.data?.maxDaysRetention ?? null
  const periods = PERIODS.filter((days) => max === null || days <= max)
  const [days, setDays] = useState<number>(30)
  const range = {
    from: brasiliaDay(Date.now(), -(days - 1)),
    to: brasiliaDay(Date.now())
  }
  const overview = useQuery(
    trpc.commercialAnalytics.getMyAnalyticsOverview.queryOptions(range)
  )
  const games = useQuery(
    trpc.commercialAnalytics.getMyEventAnalytics.queryOptions(range)
  )
  const d = overview.data
  const rows = games.data?.events ?? []
  const reserved = rows.reduce((sum, row) => sum + (row.reservedPeople ?? 0), 0)
  const arrivals = rows.reduce((sum, row) => sum + (row.arrivals ?? 0), 0)
  const best = [...rows]
    .sort((a, b) => (b.interestedPeople ?? 0) - (a.interestedPeople ?? 0))
    .slice(0, 3)
  // Sem resposta ainda (ou com erro nos jogos), "—": zero seria mentira.
  const gamesIn = games.isSuccess
  const funnel: { label: string; value: number | null }[] = [
    { label: 'Viram o bar', value: d?.uniqueVisitors ?? null },
    { label: 'Se interessaram', value: d?.interestedPeople ?? null },
    ...(owner.elite
      ? [
          { label: 'Marcaram que iam', value: gamesIn ? reserved : null },
          { label: 'Validaram no balcão', value: gamesIn ? arrivals : null }
        ]
      : [])
  ]
  const top = Math.max(1, ...funnel.map((row) => row.value ?? 0))
  // Bar com pouca história (WEB-467): bloco sem dado some; sem jogo, o
  // cartão do primeiro jogo; antes dele, a contagem e "Até agora"; e a
  // comparação só quando o período anterior inteiro é de depois da criação.
  const router = useRouter()
  const now = useMinuteNow()
  const events = useQuery(trpc.pub.getMyEvents.queryOptions())
  const stage = events.data ? performanceStage(events.data, now) : null
  const early = stage !== null && stage.kind !== 'played'
  const created = owner.bar?.createdAt
  const compareOn = created ? comparisonStartsOn(created, days, now) : null
  const hasNumbers =
    !!d &&
    (d.uniqueVisitors > 0 || d.profileViews > 0 || d.interestedPeople > 0)
  const showNumbers = !early || hasNumbers
  // Um aviso por vez, o convite do plano primeiro (dono, 17/12/2026). Ele mora
  // no funil: sem números, ou com erro ao lê-los, não aparece.
  const profileAlert = useProfileAlert({
    enabled: owner.elite || !showNumbers || overview.isError
  })
  const showChannels =
    !early || (d?.whatsappOpened ?? 0) + (d?.directionsOpened ?? 0) > 0
  const showElite = owner.elite && (!early || (d?.classicExposures ?? 0) > 0)
  const newGame = () => router.push('/novo-jogo')

  return (
    <View
      ref={shot.ref}
      collapsable={false}
      style={{ flex: 1, backgroundColor: palette.bg }}
    >
      <ScrollView
        onScrollEndDrag={shot.again}
        onMomentumScrollEnd={shot.again}
        contentContainerStyle={{
          paddingTop: insets.top + 10,
          paddingBottom: nav.bottom + 32,
          paddingLeft: 16 + nav.left,
          paddingRight: 16 + nav.right,
          gap: 14
        }}
      >
        {profileAlert.view}
        <View style={styles.head}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.kicker, { color: palette.muted }]}>
              {[
                `ÚLTIMOS ${days} DIAS`,
                owner.planName?.toLocaleUpperCase('pt-BR')
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.title, { color: palette.ink }]}
            >
              Desempenho
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Período: ${days} dias. Toque para trocar.`}
            onPress={() => {
              haptic.select()
              const at = periods.indexOf(days as (typeof PERIODS)[number])
              setDays(periods[(at + 1) % periods.length] ?? 30)
            }}
            style={[styles.period, { backgroundColor: palette.card }]}
          >
            <Text style={[text(15, 'SemiBold', 1.2), { color: palette.ink }]}>
              {`${days} dias ▾`}
            </Text>
          </Pressable>
        </View>

        {stage?.kind === 'no-games' ? (
          <NoGames elite={owner.elite} onNew={newGame} />
        ) : stage?.kind === 'before-first' ? (
          <FirstGame game={stage.game} now={now} elite={owner.elite} />
        ) : null}

        {overview.isError ? (
          <ErrorState
            title="Não deu para carregar os números."
            error={overview.error}
            onRetry={() => overview.refetch()}
            retrying={overview.isFetching}
          />
        ) : (
          <>
            {showNumbers ? (
              <>
                <DayBoard
                  kicker="PESSOAS VIRAM O BAR"
                  aside={
                    !compareOn && delta(d?.uniqueVisitorsChange)
                      ? `${(d?.uniqueVisitorsChange ?? 0) < 0 ? '▼' : '▲'} ${delta(d?.uniqueVisitorsChange)?.replace(/[+−]/, '')}`
                      : undefined
                  }
                >
                  <View style={{ flex: 1, gap: 10 }}>
                    <Text style={styles.big}>
                      {d ? d.uniqueVisitors.toLocaleString('pt-BR') : '—'}
                    </Text>
                    {d ? (
                      <Chart
                        points={
                          created
                            ? sinceLive(d.dailyProfileViews, created)
                            : d.dailyProfileViews
                        }
                      />
                    ) : null}
                  </View>
                </DayBoard>
                {compareOn ? (
                  <View
                    style={[styles.note, { backgroundColor: palette.mark }]}
                  >
                    <Text
                      style={[
                        text(13.5, 'Regular', 1.4),
                        { color: palette.ink }
                      ]}
                    >
                      {`A comparação com os ${days} dias anteriores aparece em ${dayMonth(`${compareOn}T15:00:00Z`)}.`}
                    </Text>
                  </View>
                ) : null}

                <OwnerLabel>Do perfil ao balcão</OwnerLabel>
                <OwnerCard>
                  {funnel.map((row, index) => (
                    <View
                      key={row.label}
                      style={[styles.funnel, index === 0 && { paddingTop: 14 }]}
                      accessible
                      accessibilityLabel={`${row.label}: ${row.value ?? 'carregando'}`}
                    >
                      <View style={{ flex: 1, gap: 6 }}>
                        <Text
                          style={[
                            text(15.5, 'SemiBold', 1.2),
                            { color: palette.ink }
                          ]}
                        >
                          {row.label}
                        </Text>
                        <View
                          style={[
                            styles.track,
                            { backgroundColor: palette.mark }
                          ]}
                        >
                          <Animated.View
                            layout={reduced ? undefined : BAR}
                            style={[
                              styles.fill,
                              {
                                width: `${Math.max(2, ((row.value ?? 0) / top) * 100)}%`,
                                backgroundColor:
                                  index === funnel.length - 1
                                    ? ACID
                                    : palette.dark
                                      ? PAPER
                                      : INK
                              }
                            ]}
                          />
                        </View>
                      </View>
                      <Text
                        style={[styles.funnelValue, { color: palette.ink }]}
                      >
                        {row.value === null
                          ? '—'
                          : row.value.toLocaleString('pt-BR')}
                      </Text>
                    </View>
                  ))}
                  {owner.elite ? (
                    <View style={{ height: 8 }} />
                  ) : (
                    <>
                      {['Marcaram que iam', 'Validaram no balcão'].map(
                        (label) => (
                          <View
                            key={label}
                            accessible
                            accessibilityLabel={`${label}: do plano Elite`}
                            style={styles.funnel}
                          >
                            <View style={{ flex: 1, gap: 6 }}>
                              <Text
                                style={[
                                  text(15.5, 'SemiBold', 1.2),
                                  { color: palette.muted }
                                ]}
                              >
                                {label}
                              </Text>
                              <View style={styles.dashes}>
                                {DASHES.map((i) => (
                                  <View
                                    key={i}
                                    style={[
                                      styles.dash,
                                      { backgroundColor: palette.mark }
                                    ]}
                                  />
                                ))}
                              </View>
                            </View>
                            <Icon name="lock" size={18} color={palette.muted} />
                          </View>
                        )
                      )}
                      <View
                        style={{
                          marginTop: 8,
                          borderTopWidth: 1,
                          borderTopColor: palette.line
                        }}
                      >
                        <PlanNudge
                          bare
                          to="elite"
                          title="O funil até o balcão"
                          body="No Elite você vê a visita verificada."
                        />
                      </View>
                    </>
                  )}
                </OwnerCard>
              </>
            ) : null}

            {games.isError ? (
              <ErrorState
                kind="block"
                error={games.error}
                onRetry={() => games.refetch()}
                retrying={games.isFetching}
              />
            ) : best.length && !early ? (
              <>
                <OwnerLabel>Melhores jogos</OwnerLabel>
                <OwnerCard>
                  {best.map((row, index) => (
                    <OwnerRow key={row.eventId} first={index === 0}>
                      <Text style={[styles.when, { color: palette.muted }]}>
                        {shortDate(row.startsAt)}
                      </Text>
                      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                        <Text
                          numberOfLines={1}
                          style={[ownerText.name, { color: palette.ink }]}
                        >
                          {row.eventName}
                        </Text>
                        <View
                          style={[
                            styles.track,
                            { backgroundColor: palette.mark }
                          ]}
                        >
                          <View
                            style={[
                              styles.fill,
                              {
                                width: `${Math.max(2, ((row.interestedPeople ?? 0) / Math.max(1, best[0]?.interestedPeople ?? 1)) * 100)}%`,
                                backgroundColor: ACID
                              }
                            ]}
                          />
                        </View>
                      </View>
                      <Text style={[styles.score, { color: palette.ink }]}>
                        {owner.elite
                          ? `${row.arrivals ?? 0}/${row.reservedPeople ?? 0}`
                          : String(row.interestedPeople ?? 0)}
                      </Text>
                    </OwnerRow>
                  ))}
                </OwnerCard>
              </>
            ) : null}

            {showChannels ? (
              <View style={styles.pair}>
                <Small value={d?.whatsappOpened} label="WhatsApp" />
                <Small value={d?.directionsOpened} label="rota" />
              </View>
            ) : null}

            {showElite ? (
              <EliteCard
                exposures={d?.classicExposures ?? null}
                clicks={d?.classicClicks ?? null}
              />
            ) : null}
          </>
        )}
      </ScrollView>
      {profileAlert.toast}
    </View>
  )
}

/** Bar sem jogo publicado: o que falta e o que vai aparecer. */
function NoGames({ elite, onNew }: { elite: boolean; onNew: () => void }) {
  const palette = usePalette()
  return (
    <>
      <InkCallout
        kicker="Ainda sem número"
        title="Os números chegam"
        hot="com o primeiro jogo"
        body={
          elite
            ? 'Quem viu o bar, quem se interessou e quem foi aparecem aqui depois que você publicar um jogo.'
            : 'Quem viu o bar e quem se interessou aparecem aqui depois que você publicar um jogo.'
        }
        action={{ label: 'Publicar um jogo', onPress: onNew }}
      />
      <OwnerLabel>Depois do primeiro jogo, aparece aqui</OwnerLabel>
      <View style={{ gap: 8 }}>
        {[
          ['Pessoas que viram o bar', 'por dia'],
          ['Se interessaram', 'WhatsApp, rota, telefone'],
          ['Como cada jogo foi', 'jogo a jogo']
        ].map(([label, aside]) => (
          <View
            key={label}
            style={[styles.ghost, { backgroundColor: palette.mark }]}
          >
            <Text
              numberOfLines={1}
              style={[
                text(14, 'SemiBold', 1.2),
                { color: palette.ink, flexShrink: 1 }
              ]}
            >
              {label}
            </Text>
            <Text style={[styles.ghostAside, { color: palette.muted }]}>
              {aside?.toLocaleUpperCase('pt-BR')}
            </Text>
          </View>
        ))}
      </View>
    </>
  )
}

/** Antes do primeiro jogo: a contagem até ele e o que já se sabe dele. */
function FirstGame({
  game,
  now,
  elite
}: {
  game: { id: string; startsAt: string | Date } & Parameters<
    typeof gameTitle
  >[0]
  now: number
  elite: boolean
}) {
  const palette = usePalette()
  const numbers = useQuery(trpc.pub.getMyEventNumbers.queryOptions())
  const mine = numbers.data?.find((row) => row.eventId === game.id)
  const until = untilGame(game.startsAt, now)
  const [home, away] = gameTitle(game).split(' × ')
  return (
    <>
      <View>
        <HardShadow color="#000" offset={5} radius={26} />
        <View
          style={[
            styles.first,
            palette.dark && { borderWidth: 1, borderColor: palette.line }
          ]}
        >
          <View style={styles.firstHead}>
            <Text style={styles.firstKicker}>SEU PRIMEIRO JOGO</Text>
            <Text style={styles.firstKicker}>
              {nextGameWhen(game.startsAt, now)
                .replace(' às ', ' ')
                .toLocaleUpperCase('pt-BR')}
            </Text>
          </View>
          <Text style={styles.firstTitle} numberOfLines={2}>
            {away ? (
              <>
                {home} <Text style={{ color: ACID }}>×</Text> {away}
              </>
            ) : (
              home
            )}
          </Text>
          <View
            accessible
            accessibilityLabel={`Faltam ${until.value} ${until.unit}`}
            style={styles.until}
          >
            <Text style={styles.untilValue}>{until.value}</Text>
            <Text style={styles.untilUnit}>{until.unit}</Text>
          </View>
        </View>
      </View>
      {mine ? (
        <>
          <OwnerLabel>Até agora</OwnerLabel>
          <View style={styles.pair}>
            <Tile value={mine.interested} label="se interessaram" />
            <Tile value={mine.interestedLastDay} label="nas últimas 24 h" />
            <Tile
              value={mine.barsInNeighborhood}
              label={
                mine.barsInNeighborhood === 1
                  ? 'bar do bairro com ele'
                  : 'bares do bairro com ele'
              }
            />
          </View>
          <View style={[styles.note, { backgroundColor: palette.mark }]}>
            <Text style={[text(13.5, 'Regular', 1.4), { color: palette.ink }]}>
              {`Depois do jogo, aqui aparecem quantos viram o bar por ele${elite ? ', se interessaram e foram' : ' e se interessaram'}.`}
            </Text>
          </View>
        </>
      ) : null}
    </>
  )
}

function Tile({ value, label }: { value: number; label: string }) {
  const palette = usePalette()
  return (
    <View style={{ flex: 1 }}>
      <HardShadow color={palette.drop} offset={4} radius={18} />
      <View style={[styles.tile, { backgroundColor: palette.card }]}>
        <Text style={[styles.tileValue, { color: palette.ink }]}>
          {value.toLocaleString('pt-BR')}
        </Text>
        <Text style={[styles.smallLabel, { color: palette.muted }]}>
          {label}
        </Text>
      </View>
    </View>
  )
}

/** O gráfico diário: arraste para ver o dia (1:1, um toque por dia). */
function Chart({ points }: { points: { date: string; value: number }[] }) {
  const [width, setWidth] = useState(0)
  const [at, setAt] = useState<number | null>(null)
  const max = Math.max(1, ...points.map((p) => p.value))
  const step = points.length ? width / points.length : 0
  // O dedo no UI thread: o marcador e o rótulo seguem o x 1:1; o JS só
  // fica sabendo quando o dia muda (o rótulo e um toque por dia).
  const x = useSharedValue(-1)
  const last = useSharedValue(-1)
  const choose = (index: number) => {
    haptic.select()
    setAt(index)
  }
  const follow = (to: number) => {
    'worklet'
    if (!step) return
    x.set(Math.max(0, Math.min(width, to)))
    const index = Math.max(
      0,
      Math.min(points.length - 1, Math.floor(to / step))
    )
    if (index === last.get()) return
    last.set(index)
    scheduleOnRN(choose, index)
  }
  const pan = Gesture.Pan()
    .minDistance(0)
    .maxPointers(1)
    // Arrastar na vertical rola a tela; na horizontal, percorre os dias.
    .failOffsetY([-12, 12])
    .onBegin((e) => follow(e.x))
    .onUpdate((e) => follow(e.x))
  const marker = useAnimatedStyle(() => ({
    opacity: x.get() < 0 ? 0 : 1,
    transform: [{ translateX: x.get() - 1 }]
  }))
  const tip = useAnimatedStyle(() => ({
    opacity: x.get() < 0 ? 0 : 1,
    transform: [{ translateX: Math.max(0, Math.min(width - 96, x.get() - 48)) }]
  }))
  const chosen = at === null ? null : points[at]
  const best = points.reduce<(typeof points)[number] | null>(
    (top, p) => (!top || p.value > top.value ? p : top),
    null
  )
  const label = (p: { date: string } | undefined) =>
    p ? dayMonth(`${p.date}T15:00:00Z`) : ''
  return (
    <View style={{ gap: 6 }}>
      <GestureDetector gesture={pan}>
        <View
          accessible
          // VoiceOver: ajustável, um dia por gesto de subir ou descer.
          accessibilityRole="adjustable"
          accessibilityLabel={`Visualizações do perfil por dia, ${points.length} dias${best ? `; o melhor foi ${label(best)}, com ${best.value}` : ''}`}
          accessibilityValue={{
            text: chosen
              ? `${label(chosen)}: ${chosen.value}`
              : 'deslize para cima ou para baixo para ouvir cada dia'
          }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => {
            const from =
              at ??
              (e.nativeEvent.actionName === 'increment' ? -1 : points.length)
            const to = Math.max(
              0,
              Math.min(
                points.length - 1,
                from + (e.nativeEvent.actionName === 'increment' ? 1 : -1)
              )
            )
            setAt(to)
            x.set(step * to + step / 2)
          }}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          style={styles.chart}
        >
          {points.map((p, index) => (
            <View
              key={p.date}
              style={[
                styles.col,
                // 90 dias não cabem com vão de 3: as colunas sumiam.
                points.length > 31 && { marginHorizontal: -1 },
                {
                  height: Math.max(4, (p.value / max) * 100),
                  backgroundColor: index === at ? ACID : 'rgba(241,238,230,.16)'
                }
              ]}
            />
          ))}
          <Animated.View pointerEvents="none" style={[styles.marker, marker]} />
          {chosen && at !== null ? (
            <Animated.View
              pointerEvents="none"
              style={[styles.tip, { left: 0 }, tip]}
            >
              <Text style={styles.tipText}>
                {`${label(chosen).toUpperCase()} · ${chosen.value}`}
              </Text>
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
      <View style={styles.axis}>
        <Text style={styles.axisText}>{label(points[0])}</Text>
        <Text style={styles.axisText}>
          {label(points[Math.floor(points.length / 2)])}
        </Text>
        <Text style={styles.axisText}>{label(points.at(-1))}</Text>
      </View>
    </View>
  )
}

function Small({
  value,
  label
}: {
  value: number | null | undefined
  label: string
}) {
  const palette = usePalette()
  return (
    <View
      style={{ flex: 1 }}
      accessible
      accessibilityLabel={
        value === null ? `${label}: do plano Pro` : `${label}: ${value ?? '—'}`
      }
    >
      <HardShadow color={palette.drop} offset={4} radius={20} />
      <View style={[styles.small, { backgroundColor: palette.card }]}>
        <Text style={[styles.smallValue, { color: palette.ink }]}>
          {value === null || value === undefined
            ? '—'
            : value.toLocaleString('pt-BR')}
        </Text>
        {value === null ? (
          <View style={styles.smallPlan}>
            <Text
              style={[
                styles.smallLabel,
                { color: palette.muted, marginTop: 0 }
              ]}
            >
              {`${label} ·`}
            </Text>
            <PlanMedal plan="pro" size={18} />
            <Text
              style={[
                styles.smallLabel,
                { color: palette.muted, marginTop: 0 }
              ]}
            >
              Pro
            </Text>
          </View>
        ) : (
          <Text style={[styles.smallLabel, { color: palette.muted }]}>
            {label}
          </Text>
        )}
      </View>
    </View>
  )
}

/** A entrega Elite nos clássicos: só no Elite; fora dele, o convite é o do funil. */
function EliteCard({
  exposures,
  clicks
}: {
  exposures: number | null
  clicks: number | null
}) {
  const palette = usePalette()
  return (
    <View>
      <HardShadow color={palette.drop} offset={4} radius={24} />
      <View
        style={[
          styles.elite,
          { backgroundColor: palette.card, borderColor: ACID }
        ]}
      >
        <View style={styles.eliteTag}>
          <Text style={styles.eliteTagText}>ELITE</Text>
        </View>
        <Text style={[text(18, 'Bold', 1.25), { color: palette.ink }]}>
          Entrega Elite nos clássicos
        </Text>
        <Text style={[text(14.5, 'Regular', 1.45), { color: palette.muted }]}>
          {exposures === null
            ? 'As vezes em que o bar foi para o topo da busca nos clássicos aparecem aqui.'
            : `O bar apareceu no topo da busca dos clássicos ${exposures.toLocaleString('pt-BR')} vezes${clicks ? `, com ${clicks.toLocaleString('pt-BR')} toques` : ''}.`}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  kicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12,
    letterSpacing: 1.2,
    marginBottom: 8
  },
  title: {
    fontFamily: 'Anton',
    fontSize: 46,
    textTransform: 'uppercase',
    marginVertical: -11
  },
  period: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    justifyContent: 'center'
  },
  big: {
    fontFamily: 'Anton',
    fontSize: 72,
    color: ACID,
    marginVertical: -17.5
  },
  chart: {
    height: 110,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
    marginTop: 14
  },
  col: { flex: 1, borderRadius: 3 },
  marker: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 2,
    backgroundColor: 'rgba(201,241,53,.6)'
  },
  tip: {
    position: 'absolute',
    top: -6,
    width: 96,
    height: 26,
    borderRadius: 8,
    backgroundColor: PAPER,
    alignItems: 'center',
    justifyContent: 'center'
  },
  tipText: { fontFamily: 'GeistMono-SemiBold', fontSize: 11.5, color: INK },
  axis: { flexDirection: 'row', justifyContent: 'space-between' },
  axisText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    color: '#aaa9a4'
  },
  funnel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 8
  },
  funnelValue: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 18,
    fontVariant: ['tabular-nums']
  },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  when: { width: 60, fontFamily: 'GeistMono-SemiBold', fontSize: 12.5 },
  score: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 16,
    fontVariant: ['tabular-nums']
  },
  pair: { flexDirection: 'row', gap: 10 },
  note: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  ghost: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  ghostAside: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.6
  },
  first: {
    backgroundColor: INK,
    borderRadius: 26,
    padding: 18,
    gap: 8,
    overflow: 'hidden'
  },
  firstHead: { flexDirection: 'row', justifyContent: 'space-between' },
  firstKicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 1,
    color: '#aaa9a4'
  },
  firstTitle: {
    fontFamily: 'Anton',
    fontSize: 28,
    lineHeight: 42,
    marginVertical: -6,
    textTransform: 'uppercase',
    color: PAPER
  },
  until: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  untilValue: {
    fontFamily: 'Anton',
    fontSize: 88,
    color: ACID,
    marginVertical: -21,
    fontVariant: ['tabular-nums']
  },
  untilUnit: { fontFamily: 'Anton', fontSize: 26, color: PAPER },
  tile: { flex: 1, borderRadius: 18, padding: 12, gap: 2 },
  tileValue: { fontFamily: 'Anton', fontSize: 32, marginVertical: -7.7 },
  small: { borderRadius: 20, padding: 14, gap: 2 },
  smallValue: { fontFamily: 'Anton', fontSize: 36, marginVertical: -8.7 },
  smallLabel: { marginTop: 12, fontFamily: 'GeistMono-SemiBold', fontSize: 12 },
  elite: { borderRadius: 24, borderWidth: 2, padding: 16, gap: 8 },
  eliteTag: {
    alignSelf: 'flex-start',
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: ACID,
    justifyContent: 'center'
  },
  eliteTagText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.8,
    color: INK
  },
  dashes: { flexDirection: 'row', gap: 5, overflow: 'hidden', height: 6 },
  dash: { width: 8, height: 6, borderRadius: 3 },
  smallPlan: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5
  }
})
