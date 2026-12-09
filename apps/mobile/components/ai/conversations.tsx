import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useExploreState } from '@/components/explore-state'
import { Glass } from '@/components/glass'
import { ScalePress } from '@/components/motion'
import {
  ACID,
  DISPLAY_FONT_SCALE,
  Icon,
  INK,
  Text,
  TextInput,
  text
} from '@/components/ui'
import {
  conversationDate,
  plainText,
  type Recent,
  shownReply
} from '@/lib/ai-chat'
import { authClient } from '@/lib/auth-client'
import { formatTime } from '@/lib/explore'
import { gameDayLabel, teamGames } from '@/lib/explore-board'
import { trpc } from '@/lib/trpc'
import { Round, RoundButton } from './header'
import { AiIcon } from './icons'
import { MascotStill } from './mascot'
import type { AiPalette } from './theme'

/*
 * "Conversas" (Adaptativo 03, WEB-488): no tablet deitado e no Duo aberto,
 * as conversas guardadas no aparelho ficam numa coluna à esquerda do chat,
 * sempre à vista, com a busca por elas e o "+" de conversa nova.
 */
export function Conversations({
  recents,
  current,
  now,
  palette,
  top,
  onOpen,
  onNew,
  onBack,
  onDelete,
  onClose,
  onAsk,
  inSheet
}: {
  recents: Recent[]
  /** A conversa aberta, marcada na lista. */
  current: string
  now: number
  palette: AiPalette
  /** Respiro de cima (a barra de status). */
  top: number
  onOpen: (recent: Recent) => void
  onNew: () => void
  /**
   * O iPad deitado não tem por onde sair no design (o Galaxy Tab tem o rail):
   * o voltar entra antes do título, o menor acréscimo.
   */
  onBack?: () => void
  /** Segurar a conversa oferece apagar (a folha do celular). */
  onDelete?: (recent: Recent) => void
  /** Na folha do celular: o X à direita, para fechar sem arrastar (TestFlight 13). */
  onClose?: () => void
  /** A busca sem resultado pergunta o termo ao Jules (opção F). */
  onAsk?: (question: string) => void
  /** Na folha do celular (TestFlight 13): sem a borda da coluna. */
  inSheet?: boolean
}) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLocaleLowerCase('pt-BR')
  const shown = q
    ? recents.filter((r) => r.title.toLocaleLowerCase('pt-BR').includes(q))
    : recents
  return (
    <View
      style={[
        styles.column,
        {
          backgroundColor: palette.dark ? '#161613' : '#ebe8df',
          borderRightColor: palette.line
        },
        inSheet && { borderRightWidth: 0 }
      ]}
    >
      <ScrollView
        contentContainerStyle={[styles.body, { paddingTop: top }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.head}>
          {onBack ? (
            <RoundButton
              icon="back"
              label="Voltar"
              palette={palette}
              size={38}
              onPress={onBack}
            />
          ) : null}
          <Text style={[styles.title, { color: palette.ink, flex: 1 }]}>
            Conversas
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Nova conversa"
            hitSlop={6}
            onPress={onNew}
          >
            <Round palette={palette}>
              <AiIcon name="plus" size={17} color={palette.ink} />
            </Round>
          </Pressable>
          {onClose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fechar"
              hitSlop={6}
              onPress={onClose}
            >
              <Round palette={palette}>
                <Icon name="close" size={17} color={palette.ink} />
              </Round>
            </Pressable>
          ) : null}
        </View>
        {recents.length ? (
          <Glass tone={palette.dark ? 'dark' : 'light'} style={styles.search}>
            <Icon name="search" size={16} color={palette.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar em conversas"
              placeholderTextColor={palette.muted}
              returnKeyType="search"
              style={[text(14), styles.input, { color: palette.ink }]}
            />
          </Glass>
        ) : null}
        {!recents.length ? (
          <NoConversations
            palette={palette}
            onNew={onNew}
            canDelete={!!onDelete}
          />
        ) : shown.length ? null : (
          <NoMatch query={query.trim()} palette={palette} onAsk={onAsk} />
        )}
        <View style={{ gap: 8 }}>
          {shown.map((r) => {
            const on = r.id === current
            const date = conversationDate(r.at, now)
            const first = r.turns[0] ? shownReply(r.turns[0]).text : ''
            return (
              <ScalePress
                key={r.id}
                to={0.98}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Reabrir: ${r.title}`}
                onPress={() => onOpen(r)}
                onLongPress={
                  onDelete
                    ? () =>
                        Alert.alert('Apagar esta conversa?', r.title, [
                          { text: 'Cancelar', style: 'cancel' },
                          {
                            text: 'Apagar',
                            style: 'destructive',
                            onPress: () => onDelete(r)
                          }
                        ])
                    : undefined
                }
                style={[
                  styles.item,
                  {
                    backgroundColor: on
                      ? palette.dark
                        ? '#262621'
                        : '#fff'
                      : palette.card,
                    borderColor: on ? palette.outline : palette.line
                  }
                ]}
              >
                <View style={styles.date}>
                  <Text style={[styles.dateTop, { color: palette.muted }]}>
                    {date.top}
                  </Text>
                  <Text
                    style={[
                      date.today ? styles.dateClock : styles.dateDay,
                      { color: palette.ink }
                    ]}
                    numberOfLines={1}
                  >
                    {date.main}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={[text(14.5, 'Bold', 1.3), { color: palette.ink }]}
                    numberOfLines={1}
                  >
                    {r.title}
                  </Text>
                  <Text
                    style={[
                      text(12.5, 'Regular', 1.4),
                      { color: palette.muted }
                    ]}
                    numberOfLines={1}
                  >
                    {first ? plainText(first) : ' '}
                  </Text>
                </View>
              </ScalePress>
            )
          })}
        </View>
        {/* Com pouca conversa, o resto da folha sugere a próxima
            (TestFlight 14, 2C com o A). */}
        {onAsk && !q && recents.length > 0 && recents.length < FEW ? (
          <NextQuestions palette={palette} now={now} onAsk={onAsk} />
        ) : null}
      </ScrollView>
    </View>
  )
}

/**
 * Sem nenhuma conversa (TestFlight 13, opção B): três linhas fantasma mostram
 * o formato da lista, o Jules diz num balão que elas aparecem ali (a ponta
 * do balão sai dele), e um botão só começa a primeira.
 */
function NoConversations({
  palette,
  onNew,
  canDelete
}: {
  palette: AiPalette
  onNew: () => void
  /** Segurar para apagar só existe na folha do celular. */
  canDelete: boolean
}) {
  return (
    <View style={styles.none}>
      <View accessible={false} importantForAccessibility="no-hide-descendants">
        {GHOSTS.map((g) => (
          <View
            key={g.title}
            style={[
              styles.ghost,
              { borderColor: palette.dash, opacity: g.fade }
            ]}
          >
            <View style={styles.ghostDate}>
              <View
                style={[
                  styles.bar,
                  { width: 30, backgroundColor: palette.soft }
                ]}
              />
              <View
                style={[
                  styles.bar,
                  { width: 38, height: 14, backgroundColor: palette.soft }
                ]}
              />
            </View>
            <View style={{ flex: 1, gap: 8, paddingTop: 2 }}>
              <View
                style={[
                  styles.bar,
                  { width: g.title, height: 12, backgroundColor: palette.soft }
                ]}
              />
              <View
                style={[
                  styles.bar,
                  { width: g.line, backgroundColor: palette.soft }
                ]}
              />
            </View>
          </View>
        ))}
        <View style={styles.speaker}>
          <View style={[styles.balloon, { backgroundColor: palette.bubble }]}>
            <Text
              style={[
                text(13.5, 'SemiBold', 1.35),
                { color: palette.bubbleText }
              ]}
            >
              Suas conversas aparecem aqui
            </Text>
            {/* A ponta do balão, apontando para o Jules à direita. */}
            <View style={[styles.tail, { borderLeftColor: palette.bubble }]} />
          </View>
          <MascotStill size={64} ink={!palette.dark} />
        </View>
      </View>
      <View style={[styles.empty, { paddingTop: 22 }]}>
        <Text
          style={[
            text(18, 'Bold', 1.3),
            { color: palette.ink, textAlign: 'center' }
          ]}
        >
          Comece a primeira
        </Text>
        <Text
          style={[
            text(14, 'Regular', 1.45),
            { color: palette.muted, textAlign: 'center' }
          ]}
        >
          {canDelete
            ? 'Cada pergunta ao Jules fica aqui, só neste aparelho. Toque numa para retomar; segure para apagar.'
            : 'Cada pergunta ao Jules fica aqui, só neste aparelho. Toque numa para retomar.'}
        </Text>
        <ScalePress
          accessibilityRole="button"
          to={0.96}
          onPress={onNew}
          style={styles.start}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[text(15, 'Bold', 1.2), { color: INK }]}
          >
            Perguntar ao Jules
          </Text>
        </ScalePress>
      </View>
    </View>
  )
}

/**
 * A busca sem resultado (TestFlight 13, opção F): a manchete do início do
 * Jules, "Nunca falamos de" e o termo em acid, com a taça ao lado; embaixo, o
 * campo já com o termo e a seta, que pergunta ao Jules numa conversa nova.
 * Cabe na faixa entre a busca e o teclado.
 */
function NoMatch({
  query,
  palette,
  onAsk
}: {
  query: string
  palette: AiPalette
  onAsk?: (question: string) => void
}) {
  return (
    <View style={styles.noMatch}>
      <View style={styles.headline}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[styles.big, { color: palette.ink }]}
          >
            Nunca
          </Text>
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[styles.big, { color: palette.ink }]}
          >
            falamos de
          </Text>
          {/* O termo numa linha só: longo, encolhe em vez de quebrar. */}
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.45}
            style={[styles.big, { color: palette.hot }]}
          >
            {query}
          </Text>
        </View>
        <MascotStill size={68} ink={!palette.dark} />
      </View>
      {onAsk ? (
        <ScalePress
          accessibilityRole="button"
          accessibilityLabel={`Perguntar ao Jules: ${query}`}
          to={0.98}
          onPress={() => onAsk(query)}
          style={[
            styles.askField,
            {
              backgroundColor: palette.card,
              borderColor: palette.line,
              shadowColor: palette.drop
            }
          ]}
        >
          <Text
            numberOfLines={2}
            style={[
              text(15.5, 'Regular', 1.4),
              { color: palette.ink, flex: 1 }
            ]}
          >
            {query}
          </Text>
          <View style={[styles.askGo, { backgroundColor: palette.ink }]}>
            <Icon name="arrowUp" size={18} color={palette.bg} />
          </View>
        </ScalePress>
      ) : null}
      <Text style={[styles.hint, { color: palette.muted }]}>
        {onAsk
          ? 'a busca olha os títulos · a seta pergunta ao Jules'
          : 'a busca olha o título de cada conversa'}
      </Text>
    </View>
  )
}

/** Abaixo disso a folha sobra: entram os jogos dos times e os pedidos. */
const FEW = 4
/** Pedidos prontos do "Pergunte outra": um toque abre conversa nova. */
const STARTERS = [
  'Bar com telão perto de mim hoje',
  'Onde ver o jogo amanhã com área externa?',
  'Um bar com som ligado para ver com os amigos'
]

/**
 * "Seus times jogam" e "Pergunte outra" (TestFlight 14, 2C e 2A): os
 * próximos jogos dos times favoritos nos três dias da régua, cada um com
 * "Perguntar onde passa", e o Jules com três pedidos prontos. Sem time ou sem
 * jogo, só o segundo.
 */
function NextQuestions({
  palette,
  now,
  onAsk
}: {
  palette: AiPalette
  now: number
  onAsk: (question: string) => void
}) {
  const user = authClient.useSession().data?.user
  const { device } = useExploreState()
  const teams = useQuery({
    ...trpc.pubs.getMyTeams.queryOptions(),
    enabled: !!user
  })
  const city = useQuery({
    ...trpc.pubs.getMyCity.queryOptions(),
    enabled: !!user
  })
  // Os mesmos lugares que o chat usa (aparelho ou cidade do perfil): a
  // cidade escolhida só no aparelho não chega ao Jules, e a pergunta
  // ficaria "sem localização".
  const center = device ?? city.data
  // Depois de sair da conta o cache dos times ainda existe: só com sessão.
  const names = (user ? (teams.data ?? []) : [])
    .filter((team) => team.kind !== 'race')
    .map((team) => team.name)
  const days = useQueries({
    queries: [0, 1, 2].map((plus) => ({
      ...trpc.pubs.gameBoard.queryOptions({
        lat: center?.lat ?? 0,
        lng: center?.lng ?? 0,
        radiusKm: 20,
        day: brasiliaDay(now, plus)
      }),
      enabled: !!center && names.length > 0
    }))
  })
  const games = teamGames(
    days.map((day) => day.data?.games ?? []),
    names,
    now
  )
  return (
    <View style={styles.next}>
      {games.length ? (
        <View style={{ gap: 8 }}>
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[styles.section, { color: palette.ink }]}
          >
            Seus times jogam
          </Text>
          <Text style={[styles.hint, { color: palette.muted }]}>
            um toque pergunta ao Jules onde passa
          </Text>
          {games.map((game) => {
            const day = gameDayLabel(game.startsAt, now)
            const time = formatTime(game.startsAt)
            return (
              <ScalePress
                key={game.key}
                to={0.98}
                accessibilityRole="button"
                accessibilityLabel={`Perguntar onde passa ${game.title}, ${day} às ${time}`}
                onPress={() =>
                  onAsk(`Onde passa ${game.title} ${day} às ${time}?`)
                }
                style={[
                  styles.game,
                  { backgroundColor: palette.card, borderColor: palette.line }
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.gameWhen, { color: palette.hot }]}
                >
                  {`${day} · ${time} · ${game.championship}`.toLocaleUpperCase(
                    'pt-BR'
                  )}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[text(15.5, 'Bold', 1.3), { color: palette.ink }]}
                >
                  {game.title}
                </Text>
                <Text
                  style={[text(13, 'Regular', 1.35), { color: palette.muted }]}
                >
                  Perguntar onde passa ›
                </Text>
              </ScalePress>
            )
          })}
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        <View style={styles.askHead}>
          <MascotStill size={44} ink={!palette.dark} />
          <Text
            maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
            style={[styles.section, { color: palette.ink, flex: 1 }]}
          >
            Pergunte outra
          </Text>
        </View>
        {STARTERS.map((question) => (
          <ScalePress
            key={question}
            to={0.98}
            accessibilityRole="button"
            accessibilityLabel={`Perguntar ao Jules: ${question}`}
            onPress={() => onAsk(question)}
            style={[styles.starter, { borderColor: palette.dash }]}
          >
            <Text
              style={[
                text(14.5, 'SemiBold', 1.35),
                { color: palette.ink, flex: 1 }
              ]}
            >
              {question}
            </Text>
            <Icon name="next" size={16} color={palette.hot} />
          </ScalePress>
        ))}
      </View>
    </View>
  )
}

const GHOSTS = [
  { title: 170, line: 220, fade: 1 },
  { title: 140, line: 200, fade: 0.6 },
  { title: 190, line: 160, fade: 0.3 }
]

const styles = StyleSheet.create({
  next: { paddingTop: 20, gap: 26 },
  // Anton: margem negativa no lugar de `lineHeight` menor (corta o topo).
  section: {
    fontFamily: 'Anton',
    fontSize: 22,
    textTransform: 'uppercase',
    marginVertical: -5
  },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  game: {
    gap: 3,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1
  },
  gameWhen: { fontFamily: 'GeistMono-SemiBold', fontSize: 11 },
  starter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1.5,
    borderStyle: 'dashed'
  },
  none: { paddingTop: 18, gap: 28 },
  noMatch: { paddingTop: 18, gap: 18 },
  headline: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  // Anton: margem negativa no lugar de `lineHeight` menor (corta o topo).
  big: {
    fontFamily: 'Anton',
    fontSize: 46,
    letterSpacing: -0.9,
    marginVertical: -11,
    textTransform: 'uppercase'
  },
  askField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 24,
    borderWidth: 1.5,
    paddingVertical: 10,
    paddingLeft: 16,
    paddingRight: 10,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  askGo: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center'
  },
  hint: { fontFamily: 'GeistMono-SemiBold', fontSize: 12 },
  ghost: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderRadius: 18,
    borderWidth: 1.5,
    borderStyle: 'dashed'
  },
  ghostDate: { width: 46, alignItems: 'center', gap: 6 },
  bar: { height: 10, borderRadius: 5 },
  // O Jules por cima da terceira linha, com o balão à esquerda dele.
  speaker: {
    position: 'absolute',
    right: 4,
    bottom: -18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  balloon: {
    maxWidth: 240,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 14
  },
  tail: {
    position: 'absolute',
    right: -7,
    top: '50%',
    marginTop: -6,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 8,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent'
  },
  start: {
    marginTop: 10,
    height: 48,
    paddingHorizontal: 22,
    borderRadius: 24,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: `0 3px 0 ${INK}`
  },
  column: { height: '100%', borderRightWidth: 1 },
  body: { paddingHorizontal: 14, paddingBottom: 32, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingTop: 72,
    paddingHorizontal: 24
  },
  // Anton 28 do design, sem `lineHeight` (corta no iOS): margem negativa.
  title: {
    fontFamily: 'Anton',
    fontSize: 28,
    textTransform: 'uppercase',
    marginVertical: -7
  },
  search: {
    height: 42,
    borderRadius: 21,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    overflow: 'hidden'
  },
  input: { flex: 1, height: 42 },
  item: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    // O cartão do app de hoje (TestFlight 14, 4A): canto 18, sem a sombra
    // acid deslocada do desenho anterior.
    borderRadius: 18,
    borderWidth: 1
  },
  date: { width: 46, alignItems: 'center', gap: 4 },
  dateTop: { fontFamily: 'GeistMono-SemiBold', fontSize: 11 },
  dateClock: { fontFamily: 'GeistMono-SemiBold', fontSize: 15 },
  dateDay: { fontFamily: 'Anton', fontSize: 20, marginVertical: -5 }
})
