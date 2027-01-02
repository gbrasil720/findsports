import { eventCount } from '@findsports_oficial/db/event-noun'
import {
  brasiliaDay,
  hasEventEnded,
  isEventLive
} from '@findsports_oficial/db/event-window'
import { useQuery } from '@tanstack/react-query'
import * as Location from 'expo-location'
import { useRouter } from 'expo-router'
import { useContext, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Animated, { FadeInDown } from 'react-native-reanimated'
import { useExploreState } from '@/components/explore-state'
import { NAV, useLayout } from '@/components/layout'
import { EASE } from '@/components/motion'
import { AcidButton } from '@/components/ob-frame'
import { OnsideMark } from '@/components/onside-mark'
import { SplashDone } from '@/components/splash'
import { isLost } from '@/components/states'
import { usePalette } from '@/components/theme'
import {
  ErrorState,
  Icon,
  PAPER,
  Screen,
  Text,
  Title,
  text,
  useBrandFrame,
  useStatusBar
} from '@/components/ui'
import { SAO_PAULO } from '@/lib/explore'
import { leaveFirstOpen } from '@/lib/first-open'
import { useSafeAreaInsets } from '@/lib/insets'
import { readTodayCode } from '@/lib/maintenance'
import { trpc } from '@/lib/trpc'

/*
 * "O jogo de hoje" (rodada 1 do redesign, tela 2), no lugar das quatro páginas
 * da apresentação: os jogos reais de hoje na cidade, cada um com quantos
 * bares vão passar. Aparece só na primeira abertura, até a primeira escolha
 * (`lib/first-open.ts`). A localização só é pedida no toque em "Ver bares
 * perto de mim"; recusou, o Explorar abre na cidade.
 *
 * Fora do celular, na moldura das telas de entrar: a pergunta sobre a foto e
 * os jogos numa coluna ao lado (ou embaixo, no tablet em pé).
 */

/** Raio da régua da cidade: o centro de São Paulo cobre a cidade em 25 km. */
const CITY_RADIUS_KM = 25
/** Linhas do placar; o resto vira "+ N jogos hoje". */
const SHOWN = 4
// Entrada em sequência das linhas (constantes de módulo: o Reanimated
// recomeça a entrada quando o objeto muda). 260 ms, 40 ms entre elas.
const ROW_IN = Array.from({ length: SHOWN + 1 }, (_, i) =>
  FadeInDown.duration(260)
    .easing(EASE)
    .delay(i * 40)
    .withInitialValues({ transform: [{ translateY: 8 }] })
)

const kickoff = (startsAt: string) =>
  new Date(startsAt).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo'
  })

export default function Today() {
  const router = useRouter()
  // Servidor fora do ar, a sessão não se confirma e a pessoa cai aqui: o
  // código de hoje guardado no aparelho abre igual (26a).
  const saved = readTodayCode(undefined)
  const codeOnDevice = saved
    ? () =>
        router.push({
          pathname: '/codigo/[eventId]',
          params: { eventId: saved.eventId }
        })
    : undefined
  const insets = useSafeAreaInsets()
  const palette = usePalette()
  const layout = useLayout()
  const framed = useBrandFrame()
  const stack = layout.kind === 'stack'
  const splashDone = useContext(SplashDone)
  useStatusBar(palette.dark || framed ? 'light' : 'dark')
  const { localCity, locate } = useExploreState()
  const center = localCity ?? SAO_PAULO
  const cityName = localCity?.name ?? 'São Paulo'
  const [now] = useState(() => new Date())
  const board = useQuery(
    trpc.pubs.gameBoard.queryOptions({
      lat: center.lat,
      lng: center.lng,
      radiusKm: CITY_RADIUS_KM,
      day: brasiliaDay(now)
    })
  )
  // Os que ainda não acabaram; os ao vivo primeiro, depois pela hora.
  const games = (board.data?.games ?? [])
    .filter((game) => !hasEventEnded(game, now))
    .map((game) => ({ ...game, live: isEventLive(game, now) }))
    .sort(
      (a, b) =>
        Number(b.live) - Number(a.live) || a.startsAt.localeCompare(b.startsAt)
    )
  const red = palette.live

  const [locating, setLocating] = useState(false)
  const nearMe = async () => {
    setLocating(true)
    // O pedido do iOS sai aqui, quando a razão é óbvia. Recusou: o Explorar
    // abre na cidade.
    await Location.requestForegroundPermissionsAsync().catch(() => null)
    await locate()
    leaveFirstOpen()
  }

  const lead = `O que passa hoje em ${cityName} e quantos bares vão passar cada um.`
  const signIn = (color: string) => (
    <Pressable
      accessibilityRole="button"
      hitSlop={12}
      onPress={() => router.push('/entrar')}
    >
      <Text
        style={[
          text(15, 'SemiBold'),
          { color, textDecorationLine: 'underline' }
        ]}
      >
        Entrar
      </Text>
    </Pressable>
  )
  const list = (
    <>
      {isLost(board) ? (
        <ErrorState
          kind="signal"
          title="Não deu pra carregar o que passa hoje."
          error={board.error}
          onRetry={() => board.refetch()}
          retrying={board.isFetching}
          onCode={codeOnDevice}
          // No painel do tablet a lista apagada empurraria o botão para fora.
          ghosts={!framed}
          style={{ marginTop: 22 }}
        />
      ) : !board.data || !splashDone ? (
        // Sem esqueleto: a resposta chega durante a splash quase sempre.
        <View style={{ height: 22 }} />
      ) : games.length === 0 ? (
        <Animated.View
          entering={ROW_IN[0]}
          style={[
            styles.board,
            styles.empty,
            { backgroundColor: palette.card, shadowColor: palette.drop }
          ]}
        >
          <Text style={[text(16, 'Bold', 1.2), { color: palette.ink }]}>
            Nada marcado hoje em {cityName}
          </Text>
          <Text style={[text(13.5), { color: palette.muted, marginTop: 4 }]}>
            Veja os bares perto de você e quando eles passam o próximo.
          </Text>
        </Animated.View>
      ) : (
        <View
          style={[
            styles.board,
            { backgroundColor: palette.card, shadowColor: palette.drop }
          ]}
        >
          {games.slice(0, SHOWN).map((game, i) => (
            <Animated.View key={game.key} entering={ROW_IN[i]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${game.title}, ${game.live ? 'ao vivo' : `hoje às ${kickoff(game.startsAt)}`}, ${game.bars.length} ${game.bars.length === 1 ? 'bar' : 'bares'}`}
                onPress={() => leaveFirstOpen({ jogo: game.key })}
                style={({ pressed }) => [
                  styles.row,
                  i > 0 && {
                    borderTopWidth: 1,
                    borderTopColor: palette.line
                  },
                  pressed && { backgroundColor: palette.mark }
                ]}
              >
                <View style={styles.time}>
                  {/* A coluna tem 62 pt: com a letra grande a hora encolhe, em
                      vez de quebrar em "14:2" e "2". */}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[
                      styles.clock,
                      { color: game.live ? red : palette.ink }
                    ]}
                  >
                    {kickoff(game.startsAt)}
                  </Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[styles.when, { color: palette.muted }]}
                  >
                    {game.live ? 'AO VIVO' : 'HOJE'}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={2}
                    style={[text(16, 'Bold', 1.2), { color: palette.ink }]}
                  >
                    {game.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[text(13.5), { color: palette.muted, marginTop: 2 }]}
                  >
                    {game.championship} · {game.bars.length}{' '}
                    {game.bars.length === 1 ? 'bar' : 'bares'}
                  </Text>
                </View>
                <Icon name="next" size={18} color={palette.muted} />
              </Pressable>
            </Animated.View>
          ))}
        </View>
      )}
      {splashDone && games.length > SHOWN ? (
        <Animated.View entering={ROW_IN[SHOWN]}>
          <Text style={[styles.more, { color: palette.muted }]}>
            + {eventCount(games.slice(SHOWN).map((game) => game.sport.slug))}{' '}
            hoje
          </Text>
        </Animated.View>
      ) : null}
    </>
  )
  const actions = (
    <View style={styles.cta}>
      <AcidButton
        label={locating ? 'Procurando você…' : 'Ver bares perto de mim'}
        leading="pin"
        busy={locating}
        onPress={nearMe}
      />
      <View style={styles.alt}>
        <Text style={[text(14.5), { color: palette.muted }]}>ou</Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() =>
            router.push({ pathname: '/cidade', params: { de: 'hoje' } })
          }
        >
          <Text
            style={[
              text(14.5, 'SemiBold'),
              { color: palette.ink, textDecorationLine: 'underline' }
            ]}
          >
            escolher a cidade
          </Text>
        </Pressable>
      </View>
    </View>
  )

  if (framed)
    return (
      <View style={{ flex: 1 }}>
        <Screen
          brand={{ title: ['Onde vai', 'ser'], accent: 'hoje?', lead }}
          gap={0}
          // A linha do "Entrar": o conteúdo alto não passa por baixo dele.
          top={56}
        >
          {list}
          {actions}
        </Screen>
        {/* No canto, como no celular, na linha da marca: sobre a foto no
            tablet em pé e antes do relógio no Duo aberto. */}
        <View
          style={[
            styles.corner,
            { top: insets.top + (stack ? 20 : 16) },
            layout.nav === 'duoRail' && !stack && { right: 100 }
          ]}
        >
          {signIn(stack ? PAPER : palette.ink)}
        </View>
      </View>
    )

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <ScrollView
        contentContainerStyle={[
          styles.page,
          {
            paddingTop: insets.top + 14,
            paddingBottom: insets.bottom + 16,
            // Duo fechado: a barra de status fica numa faixa à direita.
            paddingRight:
              22 + (layout.kind === 'duoClosed' ? NAV.duoRail.width : 0)
          }
        ]}
      >
        <View style={styles.top}>
          <View
            accessible
            accessibilityRole="image"
            accessibilityLabel="Onside"
            style={styles.mark}
          >
            <OnsideMark size={25} color={palette.ink} dot={palette.live} />
          </View>
          {signIn(palette.ink)}
        </View>

        <View style={{ marginTop: 30 }}>
          <Title
            lines={[['Onde vai ser'], ['', 'hoje?']]}
            size={56}
            color={palette.ink}
            accentColor={red}
          />
        </View>
        <Text
          style={[
            text(16.5, 'Regular', 1.45),
            { color: palette.muted, marginTop: 12, maxWidth: 320 }
          ]}
        >
          {lead}
        </Text>

        {list}

        {actions}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  // O teto só vale na mesa (Duo em laptop): uma coluna de leitura.
  page: {
    flexGrow: 1,
    paddingHorizontal: 22,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center'
  },
  corner: {
    position: 'absolute',
    right: 40,
    height: 32,
    justifyContent: 'center'
  },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  mark: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center'
  },
  board: {
    marginTop: 22,
    borderRadius: 24,
    paddingVertical: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0
  },
  empty: { paddingHorizontal: 18, paddingVertical: 18 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13
  },
  time: { width: 62 },
  // A Geist Mono tem 1,3em de altura natural: sem `lineHeight` menor.
  clock: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 17,
    fontVariant: ['tabular-nums']
  },
  when: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.6,
    marginTop: 2
  },
  more: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 13,
    textAlign: 'center',
    paddingTop: 10
  },
  cta: { marginTop: 'auto', paddingTop: 28, gap: 10 },
  alt: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4
  }
})
