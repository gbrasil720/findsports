import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Animated, {
  FadeInUp,
  LinearTransition,
  useReducedMotion
} from 'react-native-reanimated'
import Svg, { Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg'
import {
  BoardCell,
  DayBoard,
  InkCallout,
  OkPill,
  OwnerCard,
  OwnerLabel,
  OwnerRow,
  ownerText,
  PlanNudge,
  StateTag,
  useMinuteNow,
  useNudgeDismissed
} from '@/components/bar-owner'
import { askBarTour, FirstSteps } from '@/components/bar-tour'
import { HardShadow, initials } from '@/components/explore'
import { useShotSource } from '@/components/explore-state'
import { useNavInsets } from '@/components/layout'
import { EASE, haptic } from '@/components/motion'
import { useProfileAlert } from '@/components/profile-alert'
import { useSoon } from '@/components/soon'
import { usePalette } from '@/components/theme'
import { useTourTarget } from '@/components/tour'
import {
  ACID,
  ErrorState,
  Icon,
  INK,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { hasCatalog, useWeekGames, WeekCarousel } from '@/components/week-games'
import {
  dayKicker,
  delta,
  gameState,
  nextGameWhen,
  todayGames,
  visitLine,
  weekdayName
} from '@/lib/bar-owner'
import { smooth, sumDaily } from '@/lib/curve'
import { formatTime } from '@/lib/explore'
import { useSafeAreaInsets } from '@/lib/insets'
import { useOwnerBar } from '@/lib/owner'
import { trpc } from '@/lib/trpc'

/*
 * Hoje na casa (rodada 10, tela 1, 2r): o placar do dia em tinta (jogos de
 * hoje, quantos vão, o interesse contra o normal do dia da semana), quem
 * chegou agora (código validado hoje, com a visita), a agenda de hoje com o
 * ao vivo, a semana contra a anterior e uma sugestão de jogo.
 *
 * Movimento: chegou alguém, a linha nova entra no topo e as outras descem
 * (LinearTransition 220 ms; entra por opacidade e −8 pt; háptico leve).
 * Números do dia trocam seco.
 */

const ARRIVE = FadeInUp.duration(220)
  .easing(EASE)
  .withInitialValues({ opacity: 0, transform: [{ translateY: -8 }] })
const SLIDE = LinearTransition.duration(220).easing(EASE)

export default function Casa() {
  const router = useRouter()
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const nav = useNavInsets()
  // A foto que vai sob o menu do Bar (`(menu)/menu.tsx`).
  const shot = useShotSource('casa')
  const reduced = useReducedMotion()
  const soon = useSoon()
  useStatusBar(palette.dark ? 'light' : 'dark')
  const now = useMinuteNow()
  const owner = useOwnerBar()
  // Um aviso por vez, o convite do plano primeiro (dono, 17/12/2026): o
  // alerta do perfil espera enquanto o convite do Elite aparece.
  const offersElite = Boolean(owner.bar && !owner.elite && owner.trial)
  const nudge = useNudgeDismissed(offersElite ? NUDGE_KEY : undefined)
  const profileAlert = useProfileAlert({
    enabled: !owner.pending && (!offersElite || nudge.dismissed === true)
  })
  const bar = owner.bar
  const day = brasiliaDay(now)
  const events = useQuery(trpc.pub.getMyEvents.queryOptions())
  const going = useQuery({
    ...trpc.barReservations.going.queryOptions(),
    enabled: owner.elite,
    refetchInterval: 30_000
  })
  const interest = useQuery({
    ...trpc.commercialAnalytics.getMyWeekdayInterest.queryOptions({ day }),
    refetchInterval: 60_000
  })
  const suggestions = useWeekGames()
  const tourBoard = useTourTarget('bar-board')

  const games = todayGames(events.data ?? [], now)
  // Sem jogo hoje: o próximo publicado, se houver (WEB-467).
  const next = (events.data ?? [])
    .filter((game) => gameState(game, now) === 'upcoming')
    .sort(
      (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
    )[0]
  const live = games.filter((game) => gameState(game, now) === 'live').length
  const goingById = new Map((going.data ?? []).map((g) => [g.id, g]))
  const goingToday = games.reduce(
    (sum, game) => sum + (goingById.get(game.id)?.people.length ?? 0),
    0
  )
  // Quem validou o código hoje, do mais recente para o mais antigo.
  const arrivals = (going.data ?? [])
    .flatMap((game) =>
      game.people.filter(
        (p) => p.validatedAt && brasiliaDay(p.validatedAt) === day
      )
    )
    .sort(
      (a, b) =>
        new Date(b.validatedAt ?? 0).getTime() -
        new Date(a.validatedAt ?? 0).getTime()
    )
  // Chegou alguém: um toque leve (a linha entra sozinha).
  const newest = arrivals[0]?.validatedAt
  // `undefined` até a primeira resposta: o que já estava lá ao abrir não
  // vibra nem entra animado; a primeira chegada do dia, sim.
  const [seen, setSeen] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (!going.isFetched) return
    const at = newest ? String(newest) : null
    if (seen !== undefined && at && at !== seen) haptic.light()
    setSeen(at)
  }, [newest, seen, going.isFetched])
  const settled = seen !== undefined

  const change = interest.data?.changePercent ?? null
  const offer = bar?.houseOffer ?? null
  // Com o catálogo, a semana vai no carrossel (WEB-433); sem, a sugestão de
  // sempre, dos bares perto, no fim da tela.
  const suggestion = hasCatalog(suggestions.data)
    ? undefined
    : suggestions.data?.[0]

  if (owner.error)
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <ErrorState
          title="Não deu para abrir o seu bar."
          error={owner.error}
          onRetry={() => owner.refetch()}
        />
      </View>
    )

  return (
    <View
      ref={shot.ref}
      collapsable={false}
      style={{ flex: 1, backgroundColor: palette.bg }}
    >
      <ScrollView
        onScrollEndDrag={shot.again}
        onMomentumScrollEnd={shot.again}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + 18,
          paddingBottom: nav.bottom + 32,
          paddingLeft: 16 + nav.left,
          paddingRight: 16 + nav.right,
          gap: 14
        }}
      >
        {profileAlert.view}
        <View style={styles.head}>
          <View style={{ flex: 1, minWidth: 0 }}>
            {/* Nome longo encolhe com reticências; o plano fica sempre. */}
            <View style={{ flexDirection: 'row' }}>
              <Text
                numberOfLines={1}
                style={[styles.kicker, { color: palette.muted, flexShrink: 1 }]}
              >
                {(bar?.name ?? '').toLocaleUpperCase('pt-BR')}
              </Text>
              {owner.planName ? (
                <Text style={[styles.kicker, { color: palette.muted }]}>
                  {` · ${owner.planName.toLocaleUpperCase('pt-BR')}`}
                </Text>
              ) : null}
            </View>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.title, { color: palette.ink }]}
            >
              Hoje na casa
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Avisos"
            onPress={() =>
              soon.show('Os avisos do bar chegam ao app em breve.')
            }
            style={styles.bell}
          >
            <HardShadow color={palette.drop} offset={3} radius={22} />
            <View style={[styles.bellFace, { backgroundColor: palette.card }]}>
              <Icon name="bell" size={20} color={palette.ink} />
            </View>
          </Pressable>
        </View>

        <View ref={tourBoard} collapsable={false}>
          <DayBoard
            kicker={dayKicker(now)}
            live={live ? `${live} AO VIVO` : undefined}
          >
            <BoardCell
              value={String(games.length)}
              label={games.length === 1 ? 'jogo\nhoje' : 'jogos\nhoje'}
            />
            <BoardCell
              value={String(goingToday)}
              locked={!owner.elite}
              label={owner.elite ? 'vão\nassistir' : 'vão\nassistir · Elite'}
            />
            <BoardCell
              grow={1.7}
              hot={change !== null && change > 0}
              value={change === null ? '—' : (delta(change) ?? '—')}
              label={
                change === null
                  ? `interesse ${weekdayName(now)}, ainda sem base`
                  : Math.round(change) === 0
                    ? `interesse igual ao normal ${weekdayName(now)}`
                    : `interesse ${change < 0 ? 'abaixo' : 'acima'} do normal ${weekdayName(now)}`
              }
            />
          </DayBoard>
        </View>

        <FirstSteps onTour={askBarTour} />

        <WeekCarousel gutter={16 + nav.left} />

        {offersElite ? (
          <PlanNudge
            to="elite"
            dismiss={NUDGE_KEY}
            title="Saiba quem vai assistir"
            body="No Elite, cada presença vira nome e número."
          />
        ) : null}

        {owner.elite ? (
          <>
            <OwnerLabel>
              {`Chegaram agora · ${arrivals.length} ${arrivals.length === 1 ? 'código validado' : 'códigos validados'}`}
            </OwnerLabel>
            <OwnerCard>
              {arrivals.length ? (
                arrivals.slice(0, 5).map((person, index) => (
                  <Animated.View
                    key={`${person.useId ?? person.name}-${String(person.validatedAt)}`}
                    entering={reduced || !settled ? undefined : ARRIVE}
                    layout={reduced ? undefined : SLIDE}
                  >
                    <OwnerRow first={index === 0}>
                      <View
                        style={[
                          styles.avatar,
                          {
                            backgroundColor:
                              index % 2 === 0
                                ? ACID
                                : palette.dark
                                  ? '#2a2a24'
                                  : INK
                          }
                        ]}
                      >
                        <Text
                          style={[
                            text(16, 'Bold', 1.1),
                            {
                              color: index % 2 === 0 ? INK : ACID
                            }
                          ]}
                        >
                          {initials(person.name).slice(0, 1)}
                        </Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={[ownerText.name, { color: palette.ink }]}
                        >
                          {person.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[ownerText.line, { color: palette.muted }]}
                        >
                          {person.validatedAt
                            ? `${formatTime(person.validatedAt)} · `
                            : ''}
                          {person.arrival ? visitLine(person.arrival) : ''}
                        </Text>
                      </View>
                      <OkPill>
                        {person.arrival?.offer ? 'Oferta liberada' : 'Validou'}
                      </OkPill>
                    </OwnerRow>
                  </Animated.View>
                ))
              ) : (
                <Text
                  style={[
                    text(14.5, 'Regular', 1.45),
                    { color: palette.muted, paddingVertical: 16 }
                  ]}
                >
                  Ninguém validou o código hoje ainda. Quem chegar e mostrar o
                  código aparece aqui.
                </Text>
              )}
            </OwnerCard>
          </>
        ) : null}

        <OwnerLabel>
          {offer && owner.elite
            ? `Hoje na casa · oferta: ${offer.length > 34 ? `${offer.slice(0, 33).trimEnd()}…` : offer}`
            : 'Hoje na casa'}
        </OwnerLabel>
        {!events.isError && !events.isPending && !games.length ? (
          next ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Abre a aba Jogos"
              onPress={() => router.push('/jogos')}
            >
              <InkCallout
                kicker="Nenhum jogo hoje"
                title="Seu próximo jogo é"
                hot={nextGameWhen(next.startsAt, now)}
                body={gameTitle(next)}
              />
            </Pressable>
          ) : (
            <InkCallout
              kicker="Sem jogo marcado"
              title="Nenhum jogo"
              hot="na grade"
              body="Quem procura onde ver o jogo só acha o seu bar com o jogo cadastrado. Leva um minuto."
              action={{
                label: 'Cadastrar o primeiro jogo',
                onPress: () => router.push('/novo-jogo')
              }}
            />
          )
        ) : (
          <OwnerCard>
            {events.isError ? (
              <View style={{ paddingVertical: 12 }}>
                <ErrorState
                  kind="block"
                  error={events.error}
                  onRetry={() => events.refetch()}
                  retrying={events.isFetching}
                />
              </View>
            ) : games.length ? (
              games.map((game, index) => {
                const state = gameState(game, now)
                const people = goingById.get(game.id)?.people ?? []
                const validated = people.filter((p) => p.validatedAt).length
                return (
                  <Pressable
                    key={game.id}
                    accessibilityRole="button"
                    accessibilityHint="Abre a edição do jogo"
                    onPress={() =>
                      router.push({
                        pathname: '/novo-jogo',
                        params: { id: game.id }
                      })
                    }
                  >
                    <OwnerRow first={index === 0}>
                      <Text
                        style={[
                          styles.time,
                          {
                            color:
                              state === 'live' ? palette.live : palette.muted
                          }
                        ]}
                      >
                        {formatTime(game.startsAt)}
                      </Text>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={2}
                          style={[ownerText.name, { color: palette.ink }]}
                        >
                          {gameTitle(game)}
                        </Text>
                        {owner.elite ? (
                          <Text
                            numberOfLines={1}
                            style={[ownerText.line, { color: palette.muted }]}
                          >
                            {[
                              people.length
                                ? `${people.length} ${people.length === 1 ? 'vai' : 'vão'}`
                                : 'ninguém marcou ainda',
                              validated
                                ? `${validated} ${validated === 1 ? 'validou' : 'validaram'}`
                                : null
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        ) : (
                          <Text
                            numberOfLines={1}
                            style={[ownerText.line, { color: palette.muted }]}
                          >
                            {game.championship}
                          </Text>
                        )}
                      </View>
                      <StateTag state={state} />
                    </OwnerRow>
                  </Pressable>
                )
              })
            ) : (
              <Text
                style={[
                  text(14.5, 'Regular', 1.45),
                  { color: palette.muted, paddingVertical: 16 }
                ]}
              >
                Carregando a agenda…
              </Text>
            )}
          </OwnerCard>
        )}

        <ThirtyDays now={now} />

        {suggestion ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${suggestion.title} na sua grade?`}
            onPress={() =>
              router.push({
                pathname: '/novo-jogo',
                params: { sugestao: suggestion.key }
              })
            }
          >
            <HardShadow color={palette.drop} offset={4} radius={24} />
            <View
              style={[
                styles.suggest,
                { backgroundColor: palette.card, borderColor: ACID }
              ]}
            >
              <Icon name="fire" size={22} color={palette.muted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={2}
                  style={[text(17, 'Bold', 1.25), { color: palette.ink }]}
                >
                  {suggestion.title} na sua grade?
                </Text>
                <Text
                  numberOfLines={1}
                  style={[ownerText.line, { color: palette.muted }]}
                >
                  {suggestionWhen(suggestion.startsAt, now)} · outros bares
                  perto já marcaram
                </Text>
              </View>
            </View>
          </Pressable>
        ) : null}
      </ScrollView>
      {profileAlert.toast}
      {soon.toast}
    </View>
  )
}

const NUDGE_KEY = 'hoje-elite'
const MONTHS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez'
]
const CHART_W = 600
const CHART_H = 150
const CHART_BASE = CHART_H - 14
const CHART_HEIGHT = 70

/**
 * "Seu bar nos últimos 30 dias", o gráfico do Hoje do painel web (WEB-449,
 * todos os planos): aberturas do perfil e contatos por dia, a curva redonda
 * do web, o mesmo degradê e o ponto no último dia.
 */
function ThirtyDays({ now }: { now: number }) {
  const palette = usePalette()
  const from = brasiliaDay(now, -29)
  const query = useQuery(
    trpc.commercialAnalytics.getMyAnalyticsOverview.queryOptions({
      from,
      to: brasiliaDay(now)
    })
  )
  const d = query.data
  const raw = d ? sumDaily([d.dailyProfileViews, d.dailyHighIntentActions]) : []
  if (query.isError)
    return (
      <OwnerCard>
        <View style={{ paddingVertical: 12 }}>
          <ErrorState
            kind="block"
            error={query.error}
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
          />
        </View>
      </OwnerCard>
    )
  if (!d || raw.length < 2) return null
  const values = raw.map(
    (v, i) => ((raw[i - 1] ?? v) + 2 * v + (raw[i + 1] ?? v)) / 4
  )
  const max = Math.max(4, ...values) * 1.1
  const points = values.map(
    (v, i) =>
      [
        (i * CHART_W) / (values.length - 1),
        CHART_BASE - (v / max) * (CHART_H - 34)
      ] as [number, number]
  )
  const line = smooth(points, CHART_BASE)
  const last = points[points.length - 1] as [number, number]
  const peak = Math.max(...raw)
  const start = new Date(`${from}T12:00:00Z`)
  return (
    <OwnerCard pad={14}>
      <View style={{ paddingTop: 14, paddingBottom: 10 }}>
        <View style={styles.chartHead}>
          <Text
            style={[text(16, 'Bold', 1.25), { color: palette.ink, flex: 1 }]}
          >
            Seu bar nos últimos 30 dias
          </Text>
          <Text style={[styles.chartMono, { color: palette.muted }]}>
            {`PICO ${peak}`}
          </Text>
        </View>
        <Text
          style={[
            text(13.5, 'Regular', 1.35),
            { color: palette.muted, marginTop: 2 }
          ]}
        >
          <Text style={{ color: palette.ink, fontFamily: 'Archivo-Bold' }}>
            {d.uniqueVisitors.toLocaleString('pt-BR')}
          </Text>
          {' viram o bar · '}
          <Text style={{ color: palette.ink, fontFamily: 'Archivo-Bold' }}>
            {d.highIntentActions.toLocaleString('pt-BR')}
          </Text>
          {d.highIntentActions === 1 ? ' contato' : ' contatos'}
        </Text>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Atividade por dia nos últimos 30 dias, pico de ${peak}`}
          style={{ marginTop: 8, height: CHART_HEIGHT }}
        >
          <Svg
            width="100%"
            height={CHART_HEIGHT}
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            preserveAspectRatio="none"
          >
            <Defs>
              <LinearGradient id="hoje30" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={ACID} stopOpacity={0.75} />
                <Stop offset="1" stopColor={ACID} stopOpacity={0.04} />
              </LinearGradient>
            </Defs>
            {[0.25, 0.5, 0.75].map((g) => (
              <Line
                key={g}
                x1={0}
                x2={CHART_W}
                y1={CHART_BASE - g * (CHART_H - 34)}
                y2={CHART_BASE - g * (CHART_H - 34)}
                stroke={palette.line}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <Path
              d={`${line} L${CHART_W} ${CHART_BASE} L0 ${CHART_BASE} Z`}
              fill="url(#hoje30)"
            />
            <Path
              d={line}
              fill="none"
              stroke={palette.ink}
              strokeWidth={2.5}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </Svg>
          {/* O ponto fora do SVG: com `preserveAspectRatio="none"` o círculo esticaria. */}
          <View
            style={[
              styles.chartDot,
              {
                top: (last[1] / CHART_H) * CHART_HEIGHT - 6.5,
                backgroundColor: palette.ink,
                borderColor: palette.card
              }
            ]}
          />
        </View>
        <View style={styles.chartFoot}>
          <Text style={[styles.chartMono, { color: palette.muted }]}>
            {`${start.getUTCDate()} ${MONTHS[start.getUTCMonth()]}`}
          </Text>
          <Text style={[styles.chartMono, { color: palette.muted }]}>hoje</Text>
        </View>
      </View>
    </OwnerCard>
  )
}

/** "Sáb 16:00". */
function suggestionWhen(startsAt: string, now: number) {
  const day =
    brasiliaDay(startsAt) === brasiliaDay(now)
      ? 'Hoje'
      : new Intl.DateTimeFormat('pt-BR', {
          timeZone: 'America/Sao_Paulo',
          weekday: 'short'
        })
          .format(new Date(startsAt))
          .replace('.', '')
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} ${formatTime(startsAt)}`
}

const styles = StyleSheet.create({
  chartHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  chartMono: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.6
  },
  chartDot: {
    position: 'absolute',
    right: -6.5,
    width: 13,
    height: 13,
    borderRadius: 6.5,
    borderWidth: 3
  },
  chartFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4
  },
  center: { flex: 1, justifyContent: 'center', padding: 24 },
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
  bell: { width: 44, height: 44, marginBottom: 2 },
  bellFace: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center'
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center'
  },
  // Largura mínima, não fixa: com o texto grande do iOS, "21:30" não quebra.
  time: {
    minWidth: 64,
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 19,
    fontVariant: ['tabular-nums']
  },
  suggest: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 24,
    borderWidth: 2
  }
})
