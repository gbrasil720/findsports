import { brasiliaDay } from '@findsports_oficial/db/event-window'
import { gameTitle } from '@findsports_oficial/db/game-title'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import {
  Alert,
  Linking,
  Switch as NativeSwitch,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View
} from 'react-native'
import {
  BarState,
  OwnerCard,
  OwnerLabel,
  OwnerRow,
  PlanCta
} from '@/components/bar-owner'
import { HardShadow, Photo } from '@/components/explore'
import { useColumn } from '@/components/layout'
import { haptic } from '@/components/motion'
import { PlanMedal } from '@/components/plan-medal'
import { isLost, Waiting } from '@/components/states'
import { usePalette } from '@/components/theme'
import {
  ACID,
  ErrorState,
  errorMessage,
  Icon,
  INK,
  PAPER,
  PillButton,
  Text,
  TextInput,
  text,
  useStatusBar
} from '@/components/ui'
import {
  FootballDataNote,
  hasCatalog,
  PlacarCard,
  rowDay,
  useWeekGames,
  type WeekGame,
  WeekRow
} from '@/components/week-games'
import { dayKicker } from '@/lib/bar-owner'
import { env } from '@/lib/env'
import { formatTime } from '@/lib/explore'
import { useSafeAreaInsets, useSkinBand } from '@/lib/insets'
import { useOwnerBar } from '@/lib/owner'
import { queryClient, trpc } from '@/lib/trpc'

/*
 * Novo jogo (rodada 10, tela 4, folha): a busca devolve os jogos como
 * cartões de placar (dia, hora, campeonato), o escolhido em contorno; telão,
 * som, oferta e lista de quem vai em linhas; e a prévia do cartão do bar
 * como aparece no Explorar. A fonte da busca é a mesma do "Seu primeiro
 * jogo" do painel (`pub.gameSuggestions`: o que os bares perto já marcaram);
 * jogo fora dela se monta no painel do site, que tem o formulário inteiro.
 *
 * Com `?id=` é a edição de um jogo da grade (as mesmas linhas, sem a busca),
 * e um rascunho ganha "Publicar".
 *
 * Publicar conta a fase ("Publicando…") e, pronto, a folha fecha com o
 * háptico de sucesso e o jogo entra na agenda.
 */

const fold = (value: string) =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export default function NovoJogo() {
  const router = useRouter()
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  const band = useSkinBand()
  useStatusBar(palette.dark ? 'light' : 'dark')
  const { id, primeiro, sugestao } = useLocalSearchParams<{
    id?: string
    primeiro?: string
    /** A sugestão tocada em Hoje na casa já vem escolhida. */
    sugestao?: string
  }>()
  // O primeiro jogo do cadastro (rodada 10): depois de publicar, a tela
  // "está no ar"; "Pular por enquanto" segue para completar o perfil.
  const first = primeiro === '1'
  const owner = useOwnerBar()
  const bar = owner.bar
  const events = useQuery(trpc.pub.getMyEvents.queryOptions())
  const editing = id ? events.data?.find((game) => game.id === id) : undefined
  // Os jogos da semana (WEB-433): com o catálogo, o mais indicado vai no
  // card Placar e o resto em linhas; sem, a lista dos bares perto.
  const suggestions = useWeekGames(!id)
  const catalog = hasCatalog(suggestions.data)
  const policy = useQuery({
    ...trpc.pub.getMyEventCreationPolicy.queryOptions(),
    enabled: !id
  })
  const [query, setQuery] = useState('')
  // `undefined` até a pessoa tocar: com o catálogo, o mais indicado já vem
  // escolhido (AN-depois, AP-depois); desmarcar fica desmarcado.
  const [picked_, setChosen] = useState<string | null | undefined>(sugestao)
  const chosen =
    picked_ !== undefined
      ? picked_
      : catalog
        ? (suggestions.data?.find((game) => game.featured)?.key ?? null)
        : null
  const hasScreen = bar?.amenities?.includes(1) ?? true
  const [screen, setScreen] = useState<boolean | null>(null)
  const [sound, setSound] = useState<boolean | null>(null)
  const [offer, setOffer] = useState<boolean | null>(null)
  const [list, setList] = useState<boolean | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // O rodapé com o Publicar fica por cima da lista (WEB-531): o fim da lista
  // reserva a altura dele, e tocar num jogo rola até as opções aparecerem
  // inteiras acima do botão.
  const scroll = useRef<ScrollView>(null)
  const scrollY = useRef(0)
  const footTop = useRef<number | null>(null)
  const options = useRef<{ y: number; height: number } | null>(null)
  const reveal = useRef(false)
  const [footHeight, setFootHeight] = useState<number | null>(null)
  const showOptions = () => {
    const box = options.current
    if (!reveal.current || !box || footTop.current === null) return
    reveal.current = false
    const target = box.y + box.height + 12 - footTop.current
    if (target > scrollY.current) scroll.current?.scrollTo({ y: target })
  }
  const done = () => {
    haptic.success()
    queryClient.invalidateQueries()
    if (first && picked)
      return router.replace({
        pathname: '/jogo-no-ar',
        params: { title: picked.title, startsAt: picked.startsAt }
      })
    router.back()
  }
  const fail = (error: unknown) => {
    haptic.error()
    setProblem(errorMessage(error, 'Não deu para salvar. Tente de novo.'))
  }
  const create = useMutation(
    trpc.pub.createEvent.mutationOptions({ onSuccess: done, onError: fail })
  )
  const update = useMutation(
    trpc.pub.updateEvent.mutationOptions({ onSuccess: done, onError: fail })
  )

  const list_ = (suggestions.data ?? []).filter((game) =>
    query.trim()
      ? fold(`${game.title} ${game.championship}`).includes(fold(query.trim()))
      : true
  )
  const picked =
    (suggestions.data ?? []).find((game) => game.key === chosen) ?? null
  const title = editing ? gameTitle(editing) : (picked?.title ?? null)
  const startsAt = editing?.startsAt ?? picked?.startsAt ?? null
  // Os valores: o que a pessoa mexeu, senão o do jogo, senão o do bar.
  const onScreen = screen ?? editing?.onBigScreen ?? hasScreen
  const withSound = sound ?? editing?.withSound ?? true
  const withOffer =
    offer ?? (editing ? !editing.noHouseOffer : Boolean(bar?.houseOffer))
  const withList = list ?? editing?.attendanceEnabled ?? true
  const draft = editing && !editing.publishedAt
  const [checking, setChecking] = useState(false)
  const busy = checking || create.isPending || update.isPending
  const blocked = !id && policy.data && !policy.data.canCreate
  // Os jogos do mês do Starter acabaram: a tela vira o limite e o convite.
  const full =
    !id && policy.data?.status === 'limited' && !policy.data.canCreate
      ? policy.data
      : null
  // Trocar de um jogo para outro não mede de novo as opções: rola daqui.
  // biome-ignore lint/correctness/useExhaustiveDependencies: roda a cada escolha
  useEffect(() => {
    if (!picked) options.current = null
    showOptions()
  }, [chosen])

  /**
   * Publicar confere antes a lista da semana e os outros bares (WEB-582): com
   * horário ou adversário diferente, a pessoa escolhe. Avisa, não bloqueia; sem
   * resposta em 4 s, publica. O jogo da própria lista não precisa.
   */
  const submit = async () => {
    const game = draft
      ? {
          sportId: editing.sportId,
          championship: editing.championship,
          startsAt: editing.startsAt,
          participantIds: editing.participants.map((p) => p.team.id),
          participantFreeText: editing.participantFreeText ?? undefined
        }
      : picked && !picked.catalogId
        ? {
            sportId: picked.sportId,
            championship: picked.championship,
            startsAt: picked.startsAt,
            participantIds: picked.participantIds,
            participantFreeText: picked.participantFreeText ?? undefined
          }
        : null
    if (!game) return save()
    setProblem(null)
    setChecking(true)
    const conflicts = await Promise.race([
      queryClient
        .fetchQuery({
          ...trpc.pub.gameConflicts.queryOptions(game),
          staleTime: 0,
          retry: false
        })
        .catch(() => []),
      new Promise<[]>((resolve) => setTimeout(resolve, 4000, []))
    ])
    setChecking(false)
    if (!conflicts.length) return save()
    Alert.alert(
      'Confira o jogo',
      `Aqui está às ${formatTime(game.startsAt)}.\n${conflicts
        .map((other) => {
          const day = brasiliaDay(other.startsAt)
          const when =
            day === brasiliaDay(game.startsAt)
              ? ''
              : `em ${day.slice(8)}/${day.slice(5, 7)} `
          return `${other.source === 'list' ? 'A lista da semana tem' : 'Outro bar publicou'} ${other.title} ${when}às ${formatTime(other.startsAt)}.`
        })
        .join('\n')}`,
      [
        { text: 'Voltar', style: 'cancel' },
        { text: 'Publicar assim mesmo', onPress: save }
      ]
    )
  }

  const save = () => {
    setProblem(null)
    const common = {
      onBigScreen: onScreen,
      withSound,
      ...(owner.elite
        ? {
            attendanceEnabled: withList,
            // Só com a oferta padrão o interruptor aparece: sem ela, nada a
            // desligar, e o jogo herda a oferta quando o bar criar uma.
            ...(bar?.houseOffer ? { noHouseOffer: !withOffer } : {})
          }
        : {})
    }
    if (editing)
      return update.mutate({
        eventId: editing.id,
        ...common,
        ...(draft ? { publish: true as const } : {})
      })
    if (!picked) return
    create.mutate({
      sportId: picked.sportId,
      championship: picked.championship,
      startsAt: picked.startsAt,
      participantIds: picked.participantIds.length
        ? picked.participantIds
        : undefined,
      participantFreeText: picked.participantFreeText ?? undefined,
      ...common
    })
  }

  const head = (
    <View style={styles.head}>
      <Text
        accessibilityRole="header"
        style={[styles.title, { color: palette.ink }]}
      >
        {id ? 'Editar jogo' : first ? 'Seu primeiro jogo' : 'Novo jogo'}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fechar"
        hitSlop={12}
        onPress={() =>
          first ? router.replace('/completar-perfil') : router.back()
        }
        style={[styles.close, { backgroundColor: palette.mark }]}
      >
        <Icon name="close" size={20} color={palette.ink} />
      </Pressable>
    </View>
  )
  // No iOS a modal é um cartão abaixo da barra de status (a faixa da pele
  // cobre o topo dele); no Android é a tela inteira.
  const top = first || Platform.OS === 'android' ? insets.top + 12 : 22 + band
  // Sem o bar não se sabem as características, a oferta nem o plano, e com
  // `?id=`, sem os jogos, a tela seria a de criar: o padrão iria gravado.
  const waiting = !bar ? (
    <BarState owner={owner} />
  ) : !id || editing ? null : events.data ? (
    <Note>Esse jogo não está mais na grade.</Note>
  ) : (
    <Waiting queries={[events]} title="Não deu para abrir o jogo." count={1} />
  )
  if (waiting)
    return (
      <View style={{ flex: 1, backgroundColor: palette.bg }}>
        <View
          style={{
            ...column(18),
            flex: 1,
            gap: 12,
            paddingTop: top,
            paddingBottom: insets.bottom
          }}
        >
          {head}
          {waiting}
        </View>
      </View>
    )

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <ScrollView
        ref={scroll}
        onScroll={(event) => {
          scrollY.current = event.nativeEvent.contentOffset.y
        }}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          ...column(18),
          paddingTop: top,
          paddingBottom: (footHeight ?? insets.bottom + 86) + 24,
          gap: 12
        }}
      >
        {head}

        {blocked && !full ? (
          <Note>O bar está fora do ar: publique um jogo depois de voltar.</Note>
        ) : null}
        {full ? (
          <LimitReached
            used={full.used}
            limit={full.limit}
            back={full.periodEnd}
            pastDue={bar?.subscription?.status === 'past_due'}
            games={[...(suggestions.data ?? [])].sort(
              (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)
            )}
          />
        ) : null}

        {editing || full ? null : (
          <>
            <View
              style={[
                styles.search,
                { borderColor: palette.ink, backgroundColor: palette.card }
              ]}
            >
              <Icon name="search" size={20} color={palette.ink} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Time ou campeonato"
                placeholderTextColor={palette.muted}
                style={[
                  text(18, 'SemiBold', 1.2),
                  styles.input,
                  { color: palette.ink }
                ]}
                returnKeyType="search"
              />
            </View>
            {catalog && list_.length ? (
              <WeekChoice
                games={list_}
                first={first}
                // O primeiro jogo mostra dois outros, como a prancha; a busca, todos.
                others={first && !query.trim() ? 2 : undefined}
                chosen={chosen}
                onChoose={(key) => {
                  haptic.select()
                  reveal.current = key !== chosen
                  setChosen(key === chosen ? null : key)
                }}
              />
            ) : list_.length ? (
              list_.map((game) => {
                const on = game.key === chosen
                return (
                  <Pressable
                    key={game.key}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => {
                      haptic.select()
                      reveal.current = !on
                      setChosen(on ? null : game.key)
                    }}
                  >
                    <HardShadow color={palette.drop} offset={3} radius={20} />
                    <View
                      style={[
                        styles.game,
                        {
                          backgroundColor: palette.card,
                          borderColor: on ? palette.ink : 'transparent'
                        }
                      ]}
                    >
                      <View style={{ width: 64 }}>
                        <Text
                          style={[styles.gameDay, { color: palette.muted }]}
                        >
                          {brasiliaDay(game.startsAt) ===
                          brasiliaDay(Date.now())
                            ? 'HOJE'
                            : dayKicker(Date.parse(game.startsAt)).split(
                                ' '
                              )[0]}
                        </Text>
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          style={[styles.gameTime, { color: palette.ink }]}
                        >
                          {formatTime(game.startsAt)}
                        </Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={[
                            text(16, 'Bold', 1.25),
                            { color: palette.ink }
                          ]}
                        >
                          {game.title}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            text(13.5, 'Regular', 1.3),
                            { color: palette.muted }
                          ]}
                        >
                          {`${game.championship} · bares perto já marcaram`}
                        </Text>
                      </View>
                      {on ? (
                        <View style={styles.check}>
                          <Icon name="check" size={16} color={INK} />
                        </View>
                      ) : null}
                    </View>
                  </Pressable>
                )
              })
            ) : isLost(suggestions) ? (
              <ErrorState
                title="Não deu para carregar os jogos."
                error={suggestions.error}
                onRetry={() => suggestions.refetch()}
              />
            ) : (
              <Note>
                {suggestions.isPending
                  ? 'Buscando os jogos…'
                  : 'Nenhum jogo da lista com esse nome. Jogo fora da lista se monta no painel do bar em onside.sh.'}
              </Note>
            )}
          </>
        )}

        {editing || (picked && !full) ? (
          <>
            <View
              style={{ gap: 12 }}
              onLayout={(event) => {
                options.current = event.nativeEvent.layout
                showOptions()
              }}
            >
              <Line
                icon="tv"
                label="Telão neste jogo"
                on={onScreen}
                onChange={setScreen}
              />
              <Line
                icon="sound"
                label="Som ligado"
                on={withSound}
                onChange={setSound}
              />
              {owner.elite && bar?.houseOffer ? (
                <Line
                  icon="ticket"
                  label={`Oferta: ${bar.houseOffer}`}
                  on={withOffer}
                  onChange={setOffer}
                />
              ) : null}
              {owner.elite ? (
                <Line
                  icon="people"
                  label="Lista de quem vai"
                  on={withList}
                  onChange={setList}
                />
              ) : null}
            </View>

            <View style={[styles.preview, { backgroundColor: palette.mark }]}>
              <Text style={[styles.previewKicker, { color: palette.muted }]}>
                ASSIM O TORCEDOR VÊ
              </Text>
              <View
                style={[styles.previewCard, { backgroundColor: palette.card }]}
              >
                <Photo
                  uri={bar?.photoUrl ?? null}
                  name={bar?.name ?? ''}
                  style={styles.previewPhoto}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <Text
                    numberOfLines={1}
                    style={[text(17, 'Bold', 1.2), { color: palette.ink }]}
                  >
                    {bar?.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[text(14, 'Regular', 1.3), { color: palette.muted }]}
                  >
                    {[
                      title,
                      startsAt
                        ? `${dayKicker(new Date(startsAt).getTime()).split(' ')[0].toLowerCase()} ${formatTime(startsAt)}`
                        : null
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <View style={styles.previewTags}>
                    {onScreen ? <Feature icon="tv" label="Telão" /> : null}
                    {withSound ? <Feature icon="sound" label="Som" /> : null}
                    {owner.elite && withOffer && bar?.houseOffer ? (
                      <Feature icon="ticket" label="Oferta" />
                    ) : null}
                  </View>
                </View>
              </View>
            </View>
          </>
        ) : null}
        {problem ? (
          <Text style={[text(14, 'SemiBold', 1.4), { color: palette.live }]}>
            {problem}
          </Text>
        ) : null}
      </ScrollView>
      {full ? null : (
        <View
          style={[
            styles.foot,
            column(18),
            { paddingBottom: insets.bottom + 12 }
          ]}
          onLayout={(event) => {
            footTop.current = event.nativeEvent.layout.y
            setFootHeight(event.nativeEvent.layout.height)
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityHint={
              !editing && blocked
                ? 'O limite de jogos do mês acabou'
                : !editing && !picked
                  ? 'Escolha um jogo da lista'
                  : undefined
            }
            disabled={busy || (!editing && (!picked || blocked === true))}
            onPress={submit}
          >
            <HardShadow color="#7f9a12" offset={4} radius={999} />
            <View
              style={[
                styles.publish,
                (busy || (!editing && (!picked || blocked === true))) && {
                  opacity: 0.55
                }
              ]}
            >
              <Text style={[text(18, 'Bold', 1.2), { color: INK }]}>
                {busy
                  ? editing && !draft
                    ? 'Salvando…'
                    : 'Publicando…'
                  : editing && !draft
                    ? 'Salvar'
                    : 'Publicar'}
              </Text>
            </View>
          </Pressable>
        </View>
      )}
    </View>
  )
}

function Line({
  icon,
  label,
  on,
  onChange
}: {
  icon: 'tv' | 'sound' | 'ticket' | 'people'
  label: string
  on: boolean
  onChange: (next: boolean) => void
}) {
  const palette = usePalette()
  return (
    <View>
      <HardShadow color={palette.drop} offset={3} radius={20} />
      <View style={[styles.line, { backgroundColor: palette.card }]}>
        <Icon name={icon} size={20} color={palette.ink} />
        <Text
          numberOfLines={1}
          style={[text(16, 'SemiBold', 1.25), { color: palette.ink, flex: 1 }]}
        >
          {label}
        </Text>
        {/* Caixa fixa: o interruptor do iOS 26 não informa a altura e
            subia para o topo da linha. */}
        <View style={styles.switchBox}>
          <NativeSwitch
            accessibilityLabel={label}
            value={on}
            onValueChange={(next) => {
              haptic.select()
              onChange(next)
            }}
            trackColor={{ false: palette.mark, true: ACID }}
            thumbColor={on ? INK : '#ffffff'}
            ios_backgroundColor={palette.mark}
          />
        </View>
      </View>
    </View>
  )
}

function Feature({
  icon,
  label
}: {
  icon: 'tv' | 'sound' | 'ticket'
  label: string
}) {
  const palette = usePalette()
  return (
    <View style={styles.feature}>
      <Icon name={icon} size={14} color={palette.muted} />
      <Text style={[styles.featureText, { color: palette.ink }]}>{label}</Text>
    </View>
  )
}

/**
 * O mais indicado no card Placar e os outros em linha (AN-depois e
 * AP-depois); tocar escolhe, e o Publicar de baixo publica.
 */
function WeekChoice({
  games,
  first,
  others,
  chosen,
  onChoose
}: {
  games: WeekGame[]
  first: boolean
  /** Quantos outros em linha; sem, todos. */
  others?: number
  chosen: string | null
  onChoose: (key: string) => void
}) {
  const palette = usePalette()
  const top = games.find((game) => game.featured) ?? games[0]
  const rest = games.filter((game) => game !== top).slice(0, others)
  const label = [styles.weekLabel, { color: palette.muted }]
  return (
    <View style={{ gap: 8 }}>
      {top ? (
        <>
          <Text style={label}>
            {first
              ? 'O MAIS INDICADO PRO SEU PRIMEIRO JOGO'
              : 'O MAIS INDICADO DA SEMANA'}
          </Text>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen === top.key }}
            onPress={() => onChoose(top.key)}
          >
            <PlacarCard game={top} selected={chosen === top.key} />
          </Pressable>
        </>
      ) : null}
      {rest.length ? (
        <Text style={[label, { marginTop: 6 }]}>OUTROS DESTA SEMANA</Text>
      ) : null}
      {rest.map((game) => (
        <WeekRow
          key={game.key}
          game={game}
          selected={chosen === game.key}
          onPress={() => onChoose(game.key)}
        />
      ))}
      {first ? (
        <View style={styles.monday}>
          <Icon name="sparkle" size={16} color={ACID} />
          <Text style={[text(13, 'Regular', 1.35), { color: PAPER, flex: 1 }]}>
            <Text style={[text(13, 'Bold', 1.35), { color: PAPER }]}>
              Toda segunda, uma lista nova
            </Text>
            , em Hoje e em Jogos.
          </Text>
        </View>
      ) : (
        <Pressable
          accessibilityRole="link"
          onPress={() =>
            Linking.openURL(`${env.EXPO_PUBLIC_SERVER_URL}/admin/jogos`)
          }
        >
          <Text style={[text(14, 'Bold', 1.3), { color: palette.ink }]}>
            Não está aqui? Montar um jogo fora da lista ›
          </Text>
        </Pressable>
      )}
      <FootballDataNote />
    </View>
  )
}

function Note({ children }: { children: string }) {
  const palette = usePalette()
  return (
    <View style={[styles.note, { backgroundColor: palette.mark }]}>
      <Text style={[text(14, 'Regular', 1.45), { color: palette.ink }]}>
        {children}
      </Text>
    </View>
  )
}

/**
 * O limite do Starter usado: quanto, quando volta e, no lugar da lista, os
 * jogos da semana que ficam de fora (dono, 17/12/2026).
 */
function LimitReached({
  used,
  limit,
  back,
  pastDue,
  games
}: {
  used: number
  limit: number
  back: string | null
  /** Cobrança pendente: o plano pago volta com o pagamento, não há oferta. */
  pastDue: boolean
  games: readonly WeekGame[]
}) {
  const palette = usePalette()
  const router = useRouter()
  return (
    <>
      <OwnerCard radius={20}>
        <View style={{ paddingVertical: 16 }}>
          <Text style={[styles.limitKicker, { color: palette.muted }]}>
            {`${Math.min(used, limit)} DE ${limit} JOGOS NO MÊS`}
          </Text>
          <View style={styles.limitBars}>
            {Array.from({ length: limit }, (_, i) => (
              <View
                key={String(i)}
                style={[styles.limitBar, { backgroundColor: palette.ink }]}
              />
            ))}
          </View>
          <Text
            style={[
              text(18, 'Bold', 1.25),
              { color: palette.ink, marginTop: 14 }
            ]}
          >
            Os jogos do mês acabaram
          </Text>
          {back && !pastDue ? (
            <Text
              style={[
                text(15, 'Regular', 1.4),
                { color: palette.muted, marginTop: 4 }
              ]}
            >
              {`No Starter voltam em ${new Date(back).toLocaleDateString(
                'pt-BR',
                {
                  day: 'numeric',
                  month: 'long',
                  timeZone: 'America/Sao_Paulo'
                }
              )}.`}
            </Text>
          ) : null}
          {pastDue ? (
            <View style={{ marginTop: 16, gap: 14 }}>
              <Text
                style={[text(15, 'Regular', 1.4), { color: palette.muted }]}
              >
                A cobrança do seu plano não passou. Quando o pagamento passar, o
                plano volta sozinho.
              </Text>
              <PillButton
                label="Ver a cobrança"
                onPress={() => router.dismissTo('/plano')}
              />
            </View>
          ) : (
            <>
              <View
                style={[styles.limitPitch, { borderTopColor: palette.line }]}
              >
                <PlanMedal plan="pro" size={52} />
                <Text
                  style={[
                    text(15, 'Regular', 1.4),
                    { color: palette.muted, flex: 1 }
                  ]}
                >
                  <Text style={[text(15, 'Bold', 1.4), { color: palette.ink }]}>
                    {'No Pro a grade não tem limite. '}
                  </Text>
                  Cada jogo a mais é mais uma busca em que o bar aparece.
                </Text>
              </View>
              <PlanCta
                to="pro"
                note={(end) => `Sem cartão. O teste continua até ${end}.`}
              />
            </>
          )}
        </View>
      </OwnerCard>
      {games.length ? (
        <View style={{ gap: 8, marginTop: 8 }}>
          <OwnerLabel>Ficam de fora esta semana</OwnerLabel>
          <OwnerCard radius={20}>
            {games.slice(0, 4).map((game, index) => (
              <OwnerRow key={game.key} first={index === 0}>
                <View style={{ width: 64 }}>
                  <Text style={[styles.gameDay, { color: palette.muted }]}>
                    {rowDay(game.startsAt)}
                  </Text>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[styles.gameTime, { color: palette.ink }]}
                  >
                    {formatTime(game.startsAt)}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={2}
                    style={[text(16, 'Bold', 1.25), { color: palette.ink }]}
                  >
                    {game.title}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      text(13.5, 'Regular', 1.3),
                      { color: palette.muted }
                    ]}
                  >
                    {game.championship}
                  </Text>
                </View>
                <View
                  accessible
                  accessibilityLabel="No Pro"
                  style={[styles.proTag, { backgroundColor: palette.mark }]}
                >
                  <PlanMedal plan="pro" size={14} />
                  <Text style={[styles.proTagText, { color: palette.ink }]}>
                    PRO
                  </Text>
                </View>
              </OwnerRow>
            ))}
          </OwnerCard>
        </View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  limitKicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12.5,
    letterSpacing: 1.1
  },
  limitBars: { flexDirection: 'row', gap: 5, marginTop: 10 },
  limitBar: { flex: 1, height: 8, borderRadius: 4 },
  limitPitch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginVertical: 16,
    paddingTop: 14,
    borderTopWidth: 1
  },
  proTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 4
  },
  proTagText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.8
  },
  weekLabel: {
    marginHorizontal: 2,
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    letterSpacing: 1.15
  },
  monday: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: INK
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  title: {
    fontFamily: 'Anton',
    fontSize: 44,
    textTransform: 'uppercase',
    marginVertical: -10.7
  },
  close: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center'
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 60,
    paddingHorizontal: 18,
    borderRadius: 30,
    borderWidth: 2.5
  },
  input: { flex: 1, height: '100%' },
  game: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: 2.5
  },
  gameDay: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.8
  },
  gameTime: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 20,
    fontVariant: ['tabular-nums']
  },
  check: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center'
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 16,
    borderRadius: 20
  },
  preview: { borderRadius: 24, padding: 14, gap: 12 },
  previewKicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    letterSpacing: 1.2
  },
  previewCard: {
    flexDirection: 'row',
    gap: 12,
    padding: 10,
    borderRadius: 18,
    alignItems: 'center'
  },
  previewPhoto: { width: 76, height: 76, borderRadius: 14 },
  previewTags: { flexDirection: 'row', gap: 12, marginTop: 4 },
  feature: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  featureText: { fontFamily: 'GeistMono-SemiBold', fontSize: 11.5 },
  note: { borderRadius: 18, padding: 14 },
  switchBox: {
    width: 64,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center'
  },
  foot: { position: 'absolute', bottom: 0 },
  publish: {
    height: 58,
    borderRadius: 999,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
