import { useQuery } from '@tanstack/react-query'
import { type Href, useRouter } from 'expo-router'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Photo } from '@/components/explore'
import { DashedNote, emptyCard } from '@/components/friends-empty'
import { GroupLabel, LineList } from '@/components/game-line'
import { useLayout } from '@/components/layout'
import { MedalImage } from '@/components/medal'
import { MyFanCard } from '@/components/my-fan-card'
import { useTabBarSpace } from '@/components/tab-bar'
import { usePalette } from '@/components/theme'
import {
  ACID,
  Icon,
  PAPER,
  PillButton,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { authClient } from '@/lib/auth-client'
import type { MedalId } from '@/lib/medals'
import { topBars } from '@/lib/profile'
import { trpc } from '@/lib/trpc'

/*
 * Perfil (rodada 6, tela 2l): a carteirinha do onboarding inteira, o placar
 * (visitas, bares, conquistas, posição no mês), as medalhas recentes e os
 * bares mais visitados. É o que a pessoa perderia ao sair (perda percebida).
 * A engrenagem abre as Configurações; cada campo da carteirinha se edita nas
 * Preferências.
 */

/** As medalhas seguintes, na ordem em que costumam sair. */
const NEXT_MEDALS: [MedalId, string][] = [
  ['bar5', 'Desbravador'],
  ['esp2', 'Eclético'],
  ['ava1', 'Primeira resenha']
]

export default function Profile() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const tabBar = useTabBarSpace()
  const palette = usePalette()
  const layout = useLayout()
  useStatusBar('auto')
  const session = authClient.useSession()
  const user = session.data?.user
  const achievements = useQuery(trpc.achievements.mine.queryOptions())
  const visits = useQuery(trpc.attendance.visits.queryOptions())
  const ranking = useQuery(
    trpc.ranking.friends.queryOptions({ metric: 'bars' })
  )

  const now = Date.now()
  const list = visits.data ?? []
  const medals = achievements.data?.achievements ?? []
  const unlocked = medals
    .filter((medal) => medal.unlockedAt)
    .sort((a, b) => String(b.unlockedAt).localeCompare(String(a.unlockedAt)))
  // Sem bar no mês, "1º" de um ranking só com você não diz nada: fica "—".
  const position = ranking.data?.rows.find(
    (row) => row.id === user?.id && row.value > 0
  )
  // Nenhuma visita ainda: a primeira medalha e o caminho até ela (opção A do
  // canvas dos vazios). A partir da primeira visita, o perfil de sempre.
  // Sem visita ainda pode haver medalha (o Jules, que é secreta): o card diz
  // "próxima" e a fila pula o que já saiu.
  const fresh = !!visits.data && list.length === 0
  const queue = NEXT_MEDALS.filter(
    ([id]) => !unlocked.some((medal) => medal.id === id)
  )
  const top = topBars(list, now)
  const plural = (n: number, one: string, many: string) =>
    n === 1 ? one : many
  const barCount = new Set(list.map((v) => v.barId)).size
  // "—" até a consulta chegar: zero é um número de verdade.
  const stats: [string, string][] = [
    [
      visits.data ? String(list.length) : '—',
      plural(list.length, 'visita', 'visitas')
    ],
    [visits.data ? String(barCount) : '—', plural(barCount, 'bar', 'bares')],
    [
      achievements.data ? String(unlocked.length) : '—',
      plural(unlocked.length, 'conquista', 'conquistas')
    ],
    [position ? `${position.position}º` : '—', 'no mês']
  ]
  // Fora do celular, a mesma coluna no meio (até 560).
  const column = layout.kind === 'phone' ? undefined : 560

  return (
    // Dentro de uma View, como Conquistas: a ScrollView na raiz da tela
    // ganhava do iOS o topo seguro outra vez, além do `paddingTop`.
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingTop: insets.top + 8, paddingBottom: tabBar + 32 },
          column ? { width: column, alignSelf: 'center' } : null
        ]}
      >
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voltar"
            hitSlop={8}
            onPress={() =>
              router.canGoBack() ? router.back() : router.navigate('/voce')
            }
            style={[
              styles.round,
              { backgroundColor: palette.card, shadowColor: palette.drop }
            ]}
          >
            <Icon name="back" size={20} color={palette.ink} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Configurações"
            hitSlop={8}
            onPress={() => router.push('/configuracoes')}
            style={[
              styles.round,
              { backgroundColor: palette.card, shadowColor: palette.drop }
            ]}
          >
            <Icon name="gear" size={20} color={palette.ink} />
          </Pressable>
        </View>

        <MyFanCard />

        <View style={styles.stats}>
          {stats.map(([value, label]) => (
            <View
              key={label}
              style={[
                styles.stat,
                { backgroundColor: palette.card, shadowColor: palette.drop }
              ]}
            >
              <Text style={[styles.statValue, { color: palette.ink }]}>
                {value}
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.statLabel, { color: palette.muted }]}
              >
                {label.toLocaleUpperCase('pt-BR')}
              </Text>
            </View>
          ))}
        </View>

        {unlocked.length ? (
          <>
            <GroupLabel>Medalhas recentes</GroupLabel>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Ver as ${medals.length} conquistas`}
              onPress={() => router.navigate('/voce/conquistas')}
              style={styles.medals}
            >
              {unlocked.slice(0, 4).map((medal) => (
                <View key={medal.id} style={styles.medal}>
                  <MedalImage id={medal.id as MedalId} size={56} />
                </View>
              ))}
              <Text style={[styles.more, { color: palette.muted }]}>
                ver as {medals.length}
              </Text>
            </Pressable>
          </>
        ) : null}

        {fresh ? (
          <>
            <View style={[styles.first, emptyCard.dark]}>
              <Text style={[styles.eyebrow, { color: ACID }]}>
                {unlocked.length ? 'PRÓXIMA MEDALHA' : 'SUA PRIMEIRA MEDALHA'}
              </Text>
              <View style={styles.firstRow}>
                <MedalImage id="bar1" locked size={72} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[styles.firstTitle, { color: PAPER }]}>
                    Primeira rodada
                  </Text>
                  <Text
                    style={[text(14, 'Regular', 1.4), { color: '#c9c7c0' }]}
                  >
                    Marque “Vou assistir aqui” e valide o código no balcão.
                  </Text>
                </View>
              </View>
              <PillButton
                label="Ver o que passa hoje"
                edge="#7f9a12"
                onPress={() => router.navigate('/explore')}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ver todas as conquistas"
              onPress={() => router.navigate('/voce/conquistas')}
              style={{ gap: 14 }}
            >
              <View style={styles.queueHead}>
                <GroupLabel>Na fila</GroupLabel>
                <Text style={[text(13, 'Bold'), { color: palette.ink }]}>
                  Ver todas
                </Text>
              </View>
              <View style={styles.queue}>
                {queue.map(([id, name]) => (
                  <View
                    key={id}
                    style={[
                      styles.queueItem,
                      {
                        backgroundColor: palette.card,
                        shadowColor: palette.drop
                      }
                    ]}
                  >
                    <MedalImage id={id} locked size={52} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      style={[text(12, 'Bold', 1.25), { color: palette.ink }]}
                    >
                      {name}
                    </Text>
                  </View>
                ))}
              </View>
            </Pressable>
            <GroupLabel>Bares mais visitados</GroupLabel>
            <DashedNote>
              Cada código validado conta uma visita. Seus bares de sempre
              aparecem aqui.
            </DashedNote>
          </>
        ) : null}

        {top.bars.length ? (
          <>
            <GroupLabel>Bares mais visitados</GroupLabel>
            <LineList>
              {top.bars.map((bar, i) => (
                <Pressable
                  key={bar.barId}
                  accessibilityRole="button"
                  onPress={() => router.push(`/bar/${bar.barId}` as Href)}
                  style={({ pressed }) => [
                    styles.bar,
                    i > 0 && {
                      borderTopWidth: 1,
                      borderTopColor: palette.line
                    },
                    pressed && { opacity: 0.7 }
                  ]}
                >
                  <Photo
                    uri={bar.photoUrl}
                    name={bar.barName}
                    style={styles.photo}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      numberOfLines={1}
                      style={[text(15.5, 'Bold', 1.2), { color: palette.ink }]}
                    >
                      {bar.barName}
                    </Text>
                    {bar.neighborhood ? (
                      <Text
                        style={[
                          text(12.5, 'Regular', 1.3),
                          { color: palette.muted }
                        ]}
                      >
                        {bar.neighborhood}
                      </Text>
                    ) : null}
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[styles.times, { color: palette.ink }]}>
                      {bar.games}×
                    </Text>
                    <Text style={[styles.went, { color: palette.muted }]}>
                      FOI
                    </Text>
                  </View>
                </Pressable>
              ))}
            </LineList>
          </>
        ) : null}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, gap: 14 },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  stats: { flexDirection: 'row', gap: 8 },
  stat: {
    flex: 1,
    borderRadius: 16,
    padding: 10,
    gap: 2,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  // Anton 30/1: margem negativa no lugar do entrelinha curto.
  statValue: { fontFamily: 'Anton', fontSize: 30, marginVertical: -7.3 },
  statLabel: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.42,
    marginTop: 2
  },
  medals: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  first: { padding: 18, gap: 14, borderRadius: 26 },
  eyebrow: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.88
  },
  firstRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  // Anton 24: margem negativa no lugar do entrelinha curto.
  firstTitle: {
    fontFamily: 'Anton',
    fontSize: 24,
    textTransform: 'uppercase',
    marginVertical: -5.8
  },
  queueHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  queue: { flexDirection: 'row', gap: 10 },
  queueItem: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    padding: 10,
    borderRadius: 18,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  medal: {
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 4 }
  },
  more: { marginLeft: 'auto', fontFamily: 'GeistMono-SemiBold', fontSize: 12 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10
  },
  photo: { width: 52, height: 52, borderRadius: 12 },
  times: { fontFamily: 'GeistMono-SemiBold', fontSize: 14 },
  went: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.6
  }
})
