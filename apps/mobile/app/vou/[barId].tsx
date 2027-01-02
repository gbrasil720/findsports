import { actionPhase } from '@findsports_oficial/api/lib/transient-error'
import { eventWords } from '@findsports_oficial/db/event-noun'
import { gameTitle } from '@findsports_oficial/db/game-title'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View
} from 'react-native'
import Animated, { useReducedMotion } from 'react-native-reanimated'
import { Mascot, MascotStill } from '@/components/ai/mascot'
import { useAiPalette } from '@/components/ai/theme'
import { dayLabel } from '@/components/explore'
import { useColumn, useRoomy } from '@/components/layout'
import { ErrorText, haptic, SWAP } from '@/components/motion'
import { AcidButton, ObTitle } from '@/components/ob-frame'
import { Waiting } from '@/components/states'
import { usePalette } from '@/components/theme'
import {
  ACID,
  BackButton,
  errorMessage,
  Icon,
  INK,
  LIVE,
  phaseBusy,
  phaseLabel,
  Text,
  TextLink,
  text
} from '@/components/ui'
import { useFan } from '@/lib/account'
import { formatTime, goingSummary, isLive } from '@/lib/explore'
import { useSafeAreaInsets } from '@/lib/insets'
import { trpc } from '@/lib/trpc'

/*
 * "Vou assistir aqui" (rodada 3 do redesign, tela 1): folha sólida do
 * sistema por cima da página do bar. Os jogos viram linhas de placar (a hora
 * em mono, o jogo, telão ou som), o escolhido em tinta; quem vai; os amigos
 * para chamar (tela 5); a oferta deste jogo no Elite, antes do botão, que é o
 * motivo do código; sem código, o convite ao check-in. O botão diz o que
 * acontece. No Elite o código abre por cima (`/codigo`, fade); nos outros a
 * folha fecha. Não há pedido nem resposta do bar (dono, 16/10/2026).
 */

// ponytail: seis jogos; a página do bar lista o resto.
const MAX_GAMES = 6
// Os amigos da fileira (rola de lado depois do quinto).
const MAX_FRIENDS = 8

export default function GoingSheet() {
  const { barId, eventId, runId } = useLocalSearchParams<{
    barId: string
    eventId?: string
    /** Veio do card de "Bares pra você": a presença vai com a atribuição. */
    runId?: string
  }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  const roomy = useRoomy()
  const palette = usePalette()
  const queryClient = useQueryClient()
  // O jogo cuja presença acabou de ser marcada: a comemoração do Jules.
  const [party, setParty] = useState<string | null>(null)
  // Na comemoração a folha encolhe até o Jules e o título: aberta em 75%,
  // sobrava meia tela vazia (TestFlight 14). A altura vem da medida do
  // conteúdo; a parada da folha é uma fração da maior altura que ela tem
  // (a tela menos a barra de status e a borda de cima, ~24 pt).
  const navigation = useNavigation()
  const { height: screenHeight } = useWindowDimensions()
  const [partyHeight, setPartyHeight] = useState(0)
  useEffect(() => {
    if (!party || !partyHeight) return
    // A folha do iOS 26 flutua acima da barra de início: sem a área segura.
    const sheet = PARTY_TOP + partyHeight + 16
    const max = screenHeight - insets.top - 24
    navigation.setOptions({
      sheetAllowedDetents: [Math.min(0.75, sheet / max)]
    })
  }, [party, partyHeight, navigation, screenHeight, insets.top])
  const fan = useFan()
  // Sem bar (link quebrado, amigo sem jogo), a folha fecha em vez de pedir
  // ao servidor um id vazio (erro do zod).
  const bar = useQuery({
    ...trpc.pubs.getById.queryOptions({ id: barId ?? '' }),
    enabled: !!barId
  })
  const friends = useQuery({
    ...trpc.friends.overview.queryOptions(),
    enabled: fan
  })
  // Aberta direto (link, recarga), não há tela por baixo para voltar: o
  // Explorar entra no lugar ("GO_BACK was not handled").
  const close = () =>
    router.canGoBack() ? router.back() : router.replace('/explore')
  // biome-ignore lint/correctness/useExhaustiveDependencies: uma vez, ao abrir sem bar
  useEffect(() => {
    if (!barId) close()
  }, [barId])
  const data = bar.data
  // Só os jogos em que o botão cabe: o servidor manda `attendance` neles (a
  // lista desligada pelo bar, WEB-437, não vem).
  const open = (data?.events ?? []).filter((game) => game.attendance)
  // O jogo pedido ("Vou também", lembrete) depois do sexto vem na frente:
  // escolhido fora da vista, a pessoa confirmaria sem ver qual é.
  const asked = open.slice(MAX_GAMES).filter((game) => game.id === eventId)
  const games = [...asked, ...open].slice(0, MAX_GAMES)
  const [picked, setPicked] = useState(eventId)
  const [calling, setCalling] = useState<string[]>([])
  const game = games.find((item) => item.id === picked) ?? games[0]
  const w = eventWords(game?.sport?.slug)
  const mine = game?.attendance
  const going = game?.going ? goingSummary(game.going) : null
  const now = Date.now()

  const set = useMutation(
    trpc.attendance.set.mutationOptions({
      onSuccess: async ({ attending }, { eventId: id }) => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: trpc.pubs.getById.queryKey({ id: barId })
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.attendance.mine.queryKey()
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.attendance.sentCalls.queryKey({ eventId: id })
          }),
          queryClient.invalidateQueries({
            queryKey: trpc.recommendations.today.queryKey()
          })
        ])
        // Presença nova: o Jules comemora (WEB-546) e a folha fica até a
        // pessoa escolher: "Ver meu código" no bar Elite, "Pronto" nos
        // outros (dono, TestFlight 14: nada fecha nem troca de tela sozinho).
        // A vibração de sucesso sai no carimbo, não aqui.
        if (attending) {
          setParty(id)
        } else {
          haptic.select()
          close()
        }
      }
    })
  )

  // Sem o bar, ou sem nada para marcar (já começou, saiu da agenda), a folha
  // diz o que houve em vez de ficar em branco.
  if (!data || !game || !mine) {
    return (
      <View
        style={[
          styles.body,
          column(18),
          styles.head,
          { flex: 1, backgroundColor: palette.bg }
        ]}
      >
        <View style={{ flex: 1 }}>
          {data ? (
            <Text
              style={[
                text(15, 'Regular', 1.45),
                // No meio da altura do botão de fechar.
                { color: palette.muted, marginTop: 9 }
              ]}
            >
              Nada para marcar neste bar agora.
            </Text>
          ) : (
            <Waiting
              queries={[bar]}
              title="Não deu para abrir a agenda deste bar."
            />
          )}
        </View>
        <BackButton icon="close" onPress={close} />
      </View>
    )
  }

  // Os amigos da fileira: quem já vai vem depois, marcado "vai", e não se chama;
  // o jogo começado não chama ninguém (a regra do chamado).
  const goingIds = new Set(game.going?.friends.map((f) => f.id) ?? [])
  const started = new Date(game.startsAt).getTime() <= now
  const all = friends.data?.friends ?? []
  const callable =
    !mine.attending && !started
      ? [
          ...all.filter((f) => !goingIds.has(f.id)),
          ...all.filter((f) => goingIds.has(f.id))
        ].slice(0, MAX_FRIENDS)
      : []
  const chosen = calling.filter((id) => !goingIds.has(id))

  const confirm = () =>
    mine.attending && mine.code
      ? router.replace(`/codigo/${game.id}`)
      : set.mutate({
          eventId: game.id,
          attending: true,
          recommendationRunId: runId,
          callFriendIds: chosen.length ? chosen : undefined
        })
  // O botão conta a ação (WEB-460): "Gerando código…", "Esperando a
  // rede…", "Tentando de novo…" (a presença é segura de repetir) e, se as
  // tentativas acabarem, "Tentar de novo" com o motivo acima.
  const phase = actionPhase([set])
  const label = phaseLabel(phase, {
    idle: mine.attending
      ? mine.code
        ? 'Ver código'
        : 'Você vai'
      : chosen.length
        ? `Confirmar e chamar ${chosen.length}`
        : data.issuesCode
          ? 'Confirmar e gerar código'
          : 'Confirmar presença',
    sending: data.issuesCode ? 'Gerando código…' : 'Confirmando…'
  })

  const button = (
    <AcidButton
      label={label}
      // "Tentar de novo" repete o que falhou (marcar ou desmarcar).
      onPress={() =>
        phase === 'failed' && set.variables
          ? set.mutate(set.variables)
          : confirm()
      }
      busy={phaseBusy(phase)}
      disabled={phase === 'idle' && mine.attending && !mine.code}
    />
  )

  // O ScrollView é filho direto da tela: é o único jeito de o
  // react-native-screens o medir pelo tamanho da folha. Dentro de uma View
  // ele cai no caminho antigo (RNSScreen.mm), que copia também a origem da
  // folha, e o conteúdo sai do lugar ou some. Por isso o título rola junto.
  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: palette.bg }}
        contentContainerStyle={[
          styles.body,
          column(18),
          { paddingBottom: insets.bottom + (roomy ? 24 : 96) }
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.head}>
          <View style={{ flex: 1 }}>
            <ObTitle plain="Vou assistir" hot="aqui" size={36} breakLine />
            <Text style={[text(14), { color: palette.muted, marginTop: 8 }]}>
              {[data.name, data.neighborhood].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Fechar"
            hitSlop={8}
            onPress={close}
            style={[styles.close, { backgroundColor: palette.mark }]}
          >
            <Icon name="close" size={20} color={palette.ink} />
          </Pressable>
        </View>

        <View
          accessibilityRole="radiogroup"
          style={[
            styles.list,
            { backgroundColor: palette.card, shadowColor: palette.drop }
          ]}
        >
          {games.map((item) => {
            const live = isLive(item, now)
            return (
              <GameRow
                key={item.id}
                selected={item.id === game.id}
                live={live}
                time={formatTime(item.startsAt)}
                day={live ? 'ao vivo' : shortDay(item.startsAt, now)}
                title={gameTitle(item)}
                detail={
                  item.attendance?.attending
                    ? `${item.championship} · você vai`
                    : item.championship
                }
                tag={item.onBigScreen ? 'Telão' : item.withSound ? 'Som' : null}
                onPress={() => {
                  if (item.id === game.id) return
                  haptic.select()
                  set.reset()
                  setPicked(item.id)
                }}
              />
            )
          })}
        </View>

        {going ? (
          <View style={styles.who}>
            <Faces faces={going.faces} more={going.more} />
            <Text
              style={[
                text(14, 'Regular', 1.35),
                { color: palette.muted, flex: 1 }
              ]}
            >
              <Text style={{ fontFamily: 'Archivo-Bold', color: palette.ink }}>
                {going.lead}
              </Text>
              {going.tail}
            </Text>
          </View>
        ) : null}

        {callable.length ? (
          <View style={{ gap: 8 }}>
            <Text style={[styles.label, { color: palette.muted }]}>
              {`CHAMAR PARA ${w.the} ${w.one}`.toUpperCase()}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 12 }}
            >
              {callable.map((friend) => (
                <FriendPick
                  key={friend.id}
                  id={friend.id}
                  name={friend.name}
                  going={goingIds.has(friend.id)}
                  on={calling.includes(friend.id)}
                  onPress={() => {
                    haptic.select()
                    setCalling((list) =>
                      list.includes(friend.id)
                        ? list.filter((id) => id !== friend.id)
                        : [...list, friend.id]
                    )
                  }}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* No Elite, a oferta deste jogo (WEB-422) antes do botão: é o
            motivo do código. Sem código, o convite ao check-in. */}
        {data.issuesCode ? (
          game.houseOffer ? (
            <Animated.View key={game.houseOffer} entering={SWAP}>
              <Note
                icon="ticket"
                label={`COM O CÓDIGO, ${w.inThis} ${w.one}`.toUpperCase()}
                body={game.houseOffer}
              />
            </Animated.View>
          ) : null
        ) : (
          <Note
            icon="pin"
            label="CHEGANDO LÁ"
            body="Faça o check-in em “Estou aqui” e sua avaliação conta na nota do bar."
          />
        )}

        <ErrorText style={[text(13.5, 'SemiBold'), { color: LIVE }]}>
          {set.error
            ? errorMessage(set.error, 'Não deu para confirmar. Tente de novo.')
            : null}
        </ErrorText>

        {/* No tablet, logo depois do conteúdo: preso embaixo, ficava a meia
            tela dele. */}
        {roomy ? button : null}

        {/* Código validado não volta atrás: o servidor recusa. */}
        {mine.attending && !mine.validated ? (
          <View style={{ alignItems: 'center' }}>
            <TextLink
              label={`Desmarcar ${w.this} ${w.one}`}
              underline
              color={palette.ink}
              onPress={() => set.mutate({ eventId: game.id, attending: false })}
            />
          </View>
        ) : null}
      </ScrollView>

      {/* O resto por cima do ScrollView numa camada só: a folha nativa do
          iOS 26 espera no máximo dois filhos ao lado do ScrollView. */}
      <View
        collapsable={false}
        pointerEvents="box-none"
        style={StyleSheet.absoluteFill}
      >
        {roomy ? null : (
          <View
            style={[
              styles.dock,
              column(18),
              {
                backgroundColor: palette.bg,
                paddingBottom: Math.max(insets.bottom - 6, 16)
              }
            ]}
          >
            {button}
          </View>
        )}
        {/* Montada desde a abertura da folha, invisível: o Jules já está
          carregado quando a presença é confirmada (sem tela vazia). */}
        <Party
          onHeight={setPartyHeight}
          show={Boolean(party)}
          title={gameTitle(game)}
          bar={data.name}
          action={
            data.issuesCode
              ? {
                  label: 'Ver meu código',
                  onPress: () => router.replace(`/codigo/${party}`)
                }
              : { label: 'Pronto', onPress: close }
          }
        />
      </View>
    </>
  )
}

/** Do topo da folha (com o puxador) ao quadro do Jules. */
const PARTY_TOP = 20
/** A taça parada antes de virar ingresso (com 260 ms só se via o achatado). */
const TACA_MS = 520

/**
 * A comemoração do "Vou" (WEB-546). O Jules vira ingresso e leva o carimbo;
 * a folha segue sozinha para o código ou fecha. Fica montada desde a
 * abertura, invisível, para a taça já estar na tela quando a presença sai:
 * a troca é uma fusão curta, sem instante em branco. Com "reduzir
 * movimento", a taça parada e a vibração na hora.
 */
function Party({
  onHeight,
  show,
  title,
  bar,
  action
}: {
  onHeight: (height: number) => void
  show: boolean
  title: string
  bar: string
  /** "Ver meu código" no bar Elite, "Pronto" nos outros. */
  action: { label: string; onPress: () => void }
}) {
  const palette = usePalette()
  const column = useColumn(460)
  const roomy = useRoomy()
  const ai = useAiPalette()
  const reduced = useReducedMotion()
  // A cena do ingresso é uma reação: só toca vindo de outro estado.
  const [state, setState] = useState<'idle' | 'going'>('idle')
  useEffect(() => {
    if (!show) return
    if (reduced) {
      haptic.success()
      return
    }
    const timer = setTimeout(() => setState('going'), TACA_MS)
    return () => clearTimeout(timer)
  }, [show, reduced])
  return (
    <Animated.View
      pointerEvents={show ? 'auto' : 'none'}
      accessibilityElementsHidden={!show}
      importantForAccessibility={show ? 'auto' : 'no-hide-descendants'}
      accessibilityLiveRegion="polite"
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: show ? 1 : 0,
          transitionProperty: 'opacity',
          transitionDuration: 160,
          backgroundColor: palette.bg,
          paddingTop: PARTY_TOP
        },
        // A folha do tablet não encolhe: a comemoração fica no meio dela.
        roomy && { justifyContent: 'center' }
      ]}
    >
      <View
        style={[column(24), { gap: 8 }]}
        onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      >
        {reduced ? (
          <View style={styles.partyStill}>
            <View
              style={[
                styles.partyTile,
                !palette.dark && { backgroundColor: palette.mark }
              ]}
            >
              <MascotStill size={110} ink={!palette.dark} />
            </View>
          </View>
        ) : (
          <Mascot
            state={state}
            palette={ai}
            // O corpo do Jules é o menor de 60% da altura e 40% da largura do
            // quadro: no celular a largura manda (~134 pt), e 300 pt de altura
            // só deixavam vazio em cima e embaixo dele.
            // As margens negativas tiram o resto do quadro em volta do corpo.
            style={{ height: 230, marginTop: -44, marginBottom: -20 }}
            onStamp={haptic.success}
          />
        )}
        <ObTitle plain="Presença" hot="confirmada" size={36} breakLine />
        <Text style={[text(15, 'SemiBold', 1.3), { color: palette.ink }]}>
          {title}
        </Text>
        <Text style={[text(14, 'Regular', 1.4), { color: palette.muted }]}>
          {bar} · está na Minha agenda.
        </Text>
        <View style={{ marginTop: 12 }}>
          <AcidButton label={action.label} onPress={action.onPress} />
        </View>
      </View>
    </Animated.View>
  )
}

/** "hoje", "qua 11": o dia embaixo da hora, no fuso de Brasília. */
function shortDay(startsAt: string, now: number) {
  if (dayLabel(startsAt, now) === 'Hoje') return 'hoje'
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Date(startsAt).toLocaleDateString('pt-BR', {
      ...options,
      timeZone: 'America/Sao_Paulo'
    })
  return `${part({ weekday: 'short' }).replace('.', '')} ${part({ day: 'numeric' })}`
}

/** Uma linha de placar (`.gr`): hora e dia, o jogo, telão ou som. */
function GameRow({
  selected,
  live,
  time,
  day,
  title,
  detail,
  tag,
  onPress
}: {
  selected: boolean
  live: boolean
  time: string
  day: string
  title: string
  detail: string
  tag: string | null
  onPress: () => void
}) {
  const palette = usePalette()
  const fg = selected ? palette.bg : palette.ink
  const soft = selected
    ? { color: palette.bg, opacity: 0.7 }
    : { color: palette.muted }
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}, ${day} ${time}, ${detail}`}
      onPress={onPress}
      // Dezenas de toques: só o estado, sem deslizar.
      style={[styles.row, selected && { backgroundColor: palette.ink }]}
    >
      <View style={{ width: 62 }}>
        {/* A coluna tem 62 pt: a hora encolhe para caber em vez de quebrar em
            "21:" e "30" com a letra grande. */}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            styles.time,
            { color: live ? (selected ? '#f3421d' : palette.live) : fg }
          ]}
        >
          {time}
        </Text>
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.day, soft]}>
          {day.toLocaleUpperCase('pt-BR')}
        </Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={2}
          style={[text(15.5, 'Bold', 1.2), { color: fg }]}
        >
          {title}
        </Text>
        <Text numberOfLines={1} style={[text(12.5, 'Regular', 1.3), soft]}>
          {detail}
        </Text>
      </View>
      {tag ? (
        <View
          style={[
            styles.tag,
            {
              backgroundColor: selected ? 'rgba(127,127,120,.3)' : palette.mark
            }
          ]}
        >
          <Text style={[styles.tagText, { color: fg }]}>
            {tag.toLocaleUpperCase('pt-BR')}
          </Text>
        </View>
      ) : null}
    </Pressable>
  )
}

/** "M R +32" (`.av`): as letras (amigos primeiro) e o resto num círculo. */
function Faces({ faces, more }: { faces: string[]; more: number }) {
  const palette = usePalette()
  const shown = [
    ...faces.map((label, index) => ({
      key: `face${index}`,
      label,
      bg: index ? palette.ink : ACID,
      fg: index ? palette.bg : INK
    })),
    ...(more > 0
      ? [
          {
            key: 'more',
            label: `+${more.toLocaleString('pt-BR')}`,
            bg: palette.ink,
            fg: palette.bg
          }
        ]
      : [])
  ]
  return (
    <View style={{ flexDirection: 'row' }}>
      {shown.map(({ key, label, bg, fg }, index) => (
        <View
          key={key}
          style={[
            styles.face,
            {
              marginLeft: index ? -6 : 0,
              backgroundColor: bg,
              borderColor: palette.bg
            }
          ]}
        >
          <Text
            style={[
              text(label.length > 2 ? 10 : 12, 'Bold', 1.2),
              { color: fg }
            ]}
            maxFontSizeMultiplier={1}
          >
            {label}
          </Text>
        </View>
      ))}
    </View>
  )
}

/** Um amigo na fileira "Chamar para o jogo" (`.fr`): anel acid e marca. */
// As cores dos quadrinhos (`.fr .a`): algumas em acid, algumas em tinta, a
// maioria em pedra. Sempre a mesma para a mesma pessoa; escolher só põe o
// anel e a marca.
const TONES = ['acid', 'ink', 'stone', 'stone', 'stone'] as const
const toneOf = (id: string) =>
  TONES[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TONES.length]

function FriendPick({
  id,
  name,
  going,
  on,
  onPress
}: {
  id: string
  name: string
  going: boolean
  on: boolean
  onPress: () => void
}) {
  const palette = usePalette()
  const first = name.trim().split(/\s+/)[0] ?? name
  const tone = going ? 'stone' : toneOf(id)
  const bg =
    tone === 'acid' ? ACID : tone === 'ink' ? palette.ink : palette.mark
  const fg = tone === 'acid' ? INK : tone === 'ink' ? palette.bg : palette.ink
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled: going }}
      accessibilityLabel={going ? `${first}, já vai` : `Chamar ${first}`}
      disabled={going}
      onPress={onPress}
      style={styles.friend}
    >
      <View
        style={[
          styles.ring,
          { borderColor: on ? ACID : 'transparent' },
          going && { opacity: 0.55 }
        ]}
      >
        <View style={[styles.avatar, { backgroundColor: bg }]}>
          <Text style={[text(18, 'Bold', 1.2), { color: fg }]}>
            {(Array.from(first)[0] ?? '').toLocaleUpperCase('pt-BR')}
          </Text>
        </View>
        {on ? (
          <View style={[styles.check, { borderColor: palette.bg }]}>
            <Icon name="check" size={12} color={INK} />
          </View>
        ) : null}
      </View>
      <Text
        numberOfLines={1}
        style={[text(12, 'SemiBold', 1.2), { color: palette.ink }]}
      >
        {first}
      </Text>
      {going ? (
        <Text style={[styles.goes, { color: palette.muted }]}>VAI</Text>
      ) : null}
    </Pressable>
  )
}

/** A faixa de baixo (`.offr`): a oferta do código ou o convite ao check-in. */
function Note({
  icon,
  label,
  body
}: {
  icon: 'ticket' | 'pin'
  label: string
  body: string
}) {
  const palette = usePalette()
  return (
    <View style={[styles.note, { backgroundColor: palette.mark }]}>
      <Icon name={icon} size={22} color={palette.ink} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.label, { color: palette.muted, marginBottom: 4 }]}>
          {label}
        </Text>
        <Text style={[text(14, 'Regular', 1.35), { color: palette.ink }]}>
          {body}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  partyStill: { height: 300, alignItems: 'center', justifyContent: 'center' },
  partyTile: {
    width: 150,
    height: 150,
    borderRadius: 36,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center'
  },
  // `.fs`: 18 dos lados, 12 entre as peças.
  body: { gap: 12 },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingTop: 26
  },
  close: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  // `.gl`: raio 22, 4 de respiro e a sombra dura de 3.
  list: {
    borderRadius: 22,
    padding: 4,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 18
  },
  // A Geist Mono tem 1,3em de altura natural: margem negativa no lugar do 1em.
  time: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 20,
    fontVariant: ['tabular-nums'],
    marginVertical: -3
  },
  day: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.6,
    marginTop: 4
  },
  tag: { paddingVertical: 5, paddingHorizontal: 7, borderRadius: 6 },
  tagText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.5
  },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  face: {
    minWidth: 28,
    height: 28,
    paddingHorizontal: 2,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  },
  label: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.84
  },
  friend: { width: 56, alignItems: 'center', gap: 5 },
  ring: { padding: 3, borderRadius: 31, borderWidth: 2.5 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center'
  },
  check: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center'
  },
  goes: { fontFamily: 'GeistMono-SemiBold', fontSize: 11, letterSpacing: 0.4 },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18
  },
  dock: {
    position: 'absolute',
    bottom: 0,
    paddingTop: 10
  }
})
