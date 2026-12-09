import { eventTotal, eventWords } from '@findsports_oficial/db/event-noun'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated'
import Svg, { Circle, Defs, G, Path, Pattern, Rect } from 'react-native-svg'
import { scheduleOnRN } from 'react-native-worklets'
import { AiIcon } from '@/components/ai/icons'
import { MascotStill } from '@/components/ai/mascot'
import { HardShadow, Photo, Tag } from '@/components/explore'
import { EASE, haptic, usePressScale } from '@/components/motion'
import { PillMenu, usePillMenu } from '@/components/pill-menu'
import { usePalette } from '@/components/theme'
import {
  ACID,
  Icon,
  INK,
  LIVE,
  PAPER,
  PillButton,
  Text,
  text
} from '@/components/ui'
import { formatTime } from '@/lib/explore'
import {
  type BoardBar,
  distance,
  type QuietBar,
  type RowGame,
  walkLabel
} from '@/lib/explore-board'

/*
 * As peças do Explorar novo (rodada 1 do redesign, telas 3, 3b e 3c): a
 * fileira de dias, a de jogos, o título do jogo na folha, o cartão compacto
 * do bar, os sem jogo, o "Ampliar", o cartão do jogo ao vivo e a faixa da
 * conta. Fora do mapa nada é vidro (decisão 1 da rodada): peças sólidas.
 */

const MONO = 'GeistMono-SemiBold'

/**
 * O dia dentro da busca (TestFlight 13, opção A): "Hoje ▾" à direita do
 * campo; o toque abre a semana logo abaixo, com quantos jogos tem cada dia.
 * Outro dia que não hoje fica em tinta, como filtro ligado.
 */
export function DayPill({
  days,
  counts,
  value,
  onChange
}: {
  days: { day: string; label: string }[]
  /** O que passa por dia (`pubs.gameDays`); sem resposta, a lista sai sem número. */
  counts?: { day: string; games: number; sports?: string[] }[]
  value: string
  onChange: (day: string) => void
}) {
  const palette = usePalette()
  const anchor = useRef<View>(null)
  const menu = usePillMenu(anchor)
  const selected = Math.max(
    0,
    days.findIndex((d) => d.day === value)
  )
  const label = days[selected]?.label ?? 'Hoje'
  const on = selected > 0
  const options = days.map((d) => {
    const count = counts?.find((c) => c.day === d.day)
    return {
      label: d.label,
      detail: !count
        ? undefined
        : count.games
          ? eventTotal(count.games, count.sports ?? [])
          : 'nada'
    }
  })
  return (
    <>
      <Pressable
        ref={anchor}
        accessibilityRole="button"
        accessibilityLabel={`Dia: ${label}`}
        accessibilityHint="Abre os dias da semana"
        accessibilityState={{ expanded: !!menu.at }}
        hitSlop={{ top: 6, bottom: 6, right: 6 }}
        onPress={menu.open}
        style={[
          styles.dayChoice,
          { backgroundColor: on ? palette.ink : palette.mark }
        ]}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.1}
          style={[
            text(13.5, 'Bold', 1.2),
            { color: on ? palette.bg : palette.ink }
          ]}
        >
          {label}
        </Text>
        <AiIcon
          name="chevron"
          size={11}
          color={on ? palette.bg : palette.muted}
        />
      </Pressable>
      <PillMenu
        at={menu.at}
        title="Dia"
        options={options}
        selected={selected}
        palette={palette}
        onSelect={(i) => onChange(days[i].day)}
        onClose={menu.close}
      />
    </>
  )
}

/** A pílula da fileira de dias: o indicador anda sob o rótulo (200 ms). */
export function DayRow({
  days,
  value,
  onChange,
  stretch
}: {
  days: { day: string; label: string }[]
  value: string
  onChange: (day: string) => void
  /** O seletor do desenho (`.seg`): a largura toda, opções iguais, em mono. */
  stretch?: boolean
}) {
  const palette = usePalette()
  const widths = useRef<{ x: number; width: number }[]>([])
  const x = useSharedValue(0)
  const w = useSharedValue(0)
  const index = Math.max(
    0,
    days.findIndex((d) => d.day === value)
  )
  const place = (animate: boolean) => {
    const box = widths.current[index]
    if (!box) return
    const to = (v: number) =>
      animate ? withTiming(v, { duration: 200, easing: EASE }) : v
    x.set(to(box.x))
    w.set(to(box.width))
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: segue o dia escolhido
  useEffect(() => place(true), [index])
  const pill = useAnimatedStyle(() => ({
    width: w.get(),
    transform: [{ translateX: x.get() }]
  }))
  return (
    <View
      style={[
        styles.days,
        { backgroundColor: stretch ? palette.mark : palette.card },
        stretch && styles.daysStretch
      ]}
    >
      <Animated.View
        style={[
          styles.dayPill,
          { backgroundColor: palette.ink },
          stretch && { top: 4, bottom: 4, borderRadius: 999 },
          pill
        ]}
      />
      {days.map((d, i) => {
        const on = i === index
        return (
          <Pressable
            key={d.day}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onLayout={(e) => {
              widths.current[i] = e.nativeEvent.layout
              if (i === index) place(false)
            }}
            onPress={() => {
              if (on) return
              haptic.select()
              onChange(d.day)
            }}
            style={[styles.day, stretch && styles.dayStretch]}
          >
            <Text
              style={[
                stretch
                  ? { fontFamily: MONO, fontSize: 13.5 }
                  : text(13.5, 'Bold', 1.2),
                { color: on ? palette.bg : palette.ink }
              ]}
            >
              {d.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/** A fileira dos jogos do dia: o escolhido em tinta, o ao vivo em vermelho. */
export function GameRow({
  games,
  chosen,
  onChoose
}: {
  games: RowGame[]
  chosen: string | undefined
  onChoose: (key: string) => void
}) {
  const palette = usePalette()
  // O escolhido fora da tela (vindo de "O jogo de hoje", de outro dia) fica
  // à vista: a fileira rola até ele.
  const scroller = useRef<ScrollView>(null)
  const at = games.findIndex((game) => game.key === chosen)
  useEffect(() => {
    if (at > 0)
      scroller.current?.scrollTo({ x: at * GAME_STEP, animated: true })
  }, [at])
  if (!games.length) return null
  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      // A sombra dura (4 pt) passava da caixa e a rolagem a cortava: folga
      // embaixo, devolvida na margem para o espaço em volta não mudar.
      style={{ flexGrow: 0, marginBottom: -SHADOW_ROOM }}
      contentContainerStyle={styles.gameRow}
    >
      {games.map((game) => {
        const on = game.key === chosen
        const fg = on ? palette.bg : palette.ink
        return (
          <Pressable
            key={game.key}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${game.title}, ${game.live ? 'ao vivo' : formatTime(game.startsAt)}, ${game.bars.length} ${game.bars.length === 1 ? 'bar' : 'bares'}`}
            onPress={() => {
              if (on) return
              haptic.select()
              onChoose(game.key)
            }}
          >
            {/* Dezenas de trocas por dia: só o estado, sem deslizar. */}
            <View
              style={[
                styles.game,
                on
                  ? {
                      backgroundColor: palette.ink,
                      shadowColor: '#000',
                      shadowOffset: { width: 0, height: 4 }
                    }
                  : { backgroundColor: palette.card, shadowColor: palette.drop }
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.gameKicker,
                  on ? { color: fg, opacity: 0.7 } : { color: palette.muted }
                ]}
              >
                {game.live ? (
                  <Text style={{ color: palette.live }}>● ao vivo</Text>
                ) : (
                  formatTime(game.startsAt)
                )}
                {` · ${game.championship}`}
              </Text>
              <View style={styles.gameLine}>
                <Text
                  numberOfLines={1}
                  style={[text(15, 'Bold', 1.15), { color: fg, flex: 1 }]}
                >
                  {game.title}
                </Text>
                <Text style={[styles.gameCount, { color: fg }]}>
                  {game.bars.length}
                </Text>
              </View>
            </View>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

/** Largura de um jogo na fileira mais o espaço entre eles. */
const GAME_STEP = 216

/** "FLAMENGO × PALMEIRAS": o × em vermelho (acid no escuro). */
export function GameTitle({
  title,
  size = 34,
  color,
  accent,
  cross = 0.75
}: {
  title: string
  size?: number
  color: string
  accent: string
  /** O tamanho do ×, em em (o placar ao vivo usa um menor, cinza). */
  cross?: number
}) {
  const sides = title.split(' × ')
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      style={[styles.anton, { fontSize: size, color }]}
    >
      {sides.length === 2 ? (
        <>
          {sides[0]}
          {/* O × menor, na cor de destaque. */}
          <Text style={{ color: accent, fontSize: size * cross }}> × </Text>
          {sides[1]}
        </>
      ) : (
        title
      )}
    </Text>
  )
}

/** Chip sólido da folha (raio, telão, som, atalhos); ligado, em tinta. */
export function SheetChip({
  label,
  icon,
  on,
  live,
  onPress,
  onLongPress
}: {
  label: string
  icon?: Parameters<typeof Icon>[0]['name']
  on: boolean
  live?: boolean
  onPress: () => void
  /** Segurar o atalho abre a tela de atalhos (2b da rodada 5). */
  onLongPress?: () => void
}) {
  const palette = usePalette()
  const bg = live && on ? LIVE : on ? palette.ink : palette.card
  const fg = live && on ? PAPER : on ? palette.bg : palette.ink
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={() => {
        haptic.select()
        onPress()
      }}
      onLongPress={
        onLongPress &&
        (() => {
          haptic.pick()
          onLongPress()
        })
      }
      style={[
        styles.chip,
        { backgroundColor: bg },
        !on && { borderColor: palette.line, borderWidth: 1 }
      ]}
    >
      {live && !on ? <View style={styles.liveDot} /> : null}
      {icon ? (
        <Icon name={icon} size={16} color={fg} accent={palette.accent} />
      ) : null}
      <Text style={[text(13.5, on ? 'Bold' : 'SemiBold', 1.2), { color: fg }]}>
        {label}
      </Text>
    </Pressable>
  )
}

/** Telão e som, os do jogo neste bar, em mono. */
/** O coração do cartão: estala de 0,9 para 1 ao trocar. */
function Heart({ on, onPress }: { on: boolean; onPress: () => void }) {
  const palette = usePalette()
  const scale = useSharedValue(1)
  const first = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: estala quando `on` muda
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    scale.set(0.9)
    scale.set(withSpring(1, { duration: 300, dampingRatio: 0.7 }))
  }, [on])
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }]
  }))
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={on ? 'Tirar dos salvos' : 'Salvar bar'}
      accessibilityState={{ selected: on }}
      hitSlop={10}
      onPress={() => {
        haptic.select()
        onPress()
      }}
    >
      <Animated.View style={style}>
        <Icon
          name="fan"
          size={22}
          color={on ? palette.live : palette.muted}
          accent={on ? palette.live : palette.accent}
        />
      </Animated.View>
    </Pressable>
  )
}

/** "34 / VÃO" à direita do cartão, em mono. */
function GoingCount({ count, color }: { count: number; color: string }) {
  const palette = usePalette()
  return (
    <View style={{ alignItems: 'flex-end', gap: 4 }}>
      <Text style={[styles.goingNumber, { color }]}>
        {count.toLocaleString('pt-BR')}
      </Text>
      <Text style={[styles.goingLabel, { color: palette.muted }]}>
        {count === 1 ? 'VAI' : 'VÃO'}
      </Text>
    </View>
  )
}

// Os selos do card (TestFlight 14): desenhos no jeito da coroa do plano,
// cor com contorno de tinta, sombra dura deslocada e um brilho de papel.
const SELO_INK = '#121210'
const SELO_PAPER = '#F2F0E7'
const CROWN =
  'M24 78L88 127L128 26L170 124L236 66L207 169L207 213Q127 242 47 218L47 175Z'
const WAVES =
  'M76 76a74 74 0 0 0 0 104M180 76a74 74 0 0 1 0 104M44 44a120 120 0 0 0 0 168M212 44a120 120 0 0 1 0 168'

/** A coroa oficial do Elite (`apps/web/public/coroa.svg`), inteira. */
function CrownMark({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256">
      <Path
        d={CROWN}
        transform="translate(1 6)"
        fill={SELO_INK}
        stroke={SELO_INK}
        strokeWidth={10}
        strokeLinejoin="round"
      />
      <Path
        d={CROWN}
        fill="#C8F52A"
        stroke={SELO_INK}
        strokeWidth={8}
        strokeLinejoin="round"
      />
      <Path
        d="M47 175Q125 148 207 169M47 200Q125 174 207 192"
        fill="none"
        stroke={SELO_INK}
        strokeWidth={7}
        strokeLinecap="round"
      />
      <Path fill={SELO_PAPER} d="M128 47L117 108L98 128Z" />
      <Path fill={SELO_PAPER} d="M37 95L70 128L61 151Z" />
      <Path fill={SELO_PAPER} d="M219 89L207 121L188 126Z" />
      <Path fill={SELO_PAPER} d="M59 179Q106 164 155 169Q105 171 60 189Z" />
      <Path
        d="M64 215Q129 232 194 211"
        fill="none"
        stroke={SELO_INK}
        strokeWidth={6}
        strokeLinecap="round"
      />
    </Svg>
  )
}

/** O sinal no ar do ao vivo: o ponto e as ondas, parados. */
function SignalMark({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256">
      <G transform="translate(1 6)">
        <Circle cx={128} cy={128} r={30} fill={SELO_INK} />
        <Path
          d={WAVES}
          fill="none"
          stroke={SELO_INK}
          strokeWidth={28}
          strokeLinecap="round"
        />
      </G>
      <Path
        d={WAVES}
        fill="none"
        stroke={SELO_INK}
        strokeWidth={28}
        strokeLinecap="round"
      />
      <Path
        d={WAVES}
        fill="none"
        stroke={LIVE_SELO}
        strokeWidth={16}
        strokeLinecap="round"
      />
      <Circle
        cx={128}
        cy={128}
        r={30}
        fill={LIVE_SELO}
        stroke={SELO_INK}
        strokeWidth={8}
      />
      <Path fill={SELO_PAPER} d="M114 110Q122 102 134 104Q120 108 116 122Z" />
    </Svg>
  )
}
const LIVE_SELO = '#F3421D'

/** Andando, no jeito dos ícones do app: uma parte apagada, outra cheia. */
function WalkMark({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24">
      <Path
        d="M9.5 21l1.8-6.2 2.7 2.4V21"
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.45}
      />
      <Path
        d="M8 11.5l2.2-3.6h3.6l2.2 3.6 2.5.9M11.3 14.8l-.9-6.9M10.2 7.9l-2.9 2.6"
        fill="none"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={13.2} cy={4.2} r={2.2} fill={color} />
    </Svg>
  )
}

/**
 * Uma tarja inclinada, como a da TV no jogo: fundo fraco da cor e a palavra
 * na cor, em Anton. O conteúdo volta a ficar reto dentro dela.
 */
function Tarja({
  bg,
  color,
  icon,
  label
}: {
  bg: string
  color: string
  icon: ReactNode
  label: string
}) {
  return (
    <View style={[styles.tarja, { backgroundColor: bg }]}>
      <View style={styles.tarjaInside}>
        {icon}
        <Text style={[styles.tarjaText, { color }]} maxFontSizeMultiplier={1.2}>
          {label}
        </Text>
      </View>
    </View>
  )
}

/** Os selos do card: ao vivo e Elite, numa barra inclinada só. */
function Selos({ live, elite }: { live: boolean; elite: boolean }) {
  const palette = usePalette()
  if (!live && !elite) return null
  return (
    <View style={styles.selos}>
      {live ? (
        <Tarja
          bg={palette.liveTagBg}
          color={palette.liveTagFg}
          icon={<SignalMark size={15} />}
          label="AO VIVO"
        />
      ) : null}
      {elite ? (
        <Tarja
          bg={palette.eliteTagBg}
          color={palette.eliteTagFg}
          icon={<CrownMark size={15} />}
          label="ELITE"
        />
      ) : null}
    </View>
  )
}

/** Quem vai: as iniciais uma sobre a outra, a primeira na frente, e o resto. */
function GoingPile({ count, initials }: { count: number; initials: string[] }) {
  const palette = usePalette()
  const rest = count - initials.length
  return (
    <View style={styles.pile}>
      {initials.map((letter, index) => {
        const [bg, fg] = PILE_COLORS[index % PILE_COLORS.length]
        return (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: posição fixa
            key={index}
            style={[
              styles.pileFace,
              {
                zIndex: 9 - index,
                marginLeft: index ? -6 : 0,
                backgroundColor: bg === 'ink' ? palette.ink : bg,
                borderColor: palette.card
              }
            ]}
          >
            <Text
              style={[
                text(11, 'Bold', 1.2),
                { color: fg === 'card' ? palette.card : fg }
              ]}
              maxFontSizeMultiplier={1}
            >
              {letter}
            </Text>
          </View>
        )
      })}
      {rest > 0 ? (
        <View
          style={[
            styles.pileRest,
            {
              marginLeft: initials.length ? -8 : 0,
              paddingLeft: initials.length ? 12 : 7,
              backgroundColor: palette.mark,
              borderColor: palette.card
            }
          ]}
        >
          <Text
            style={[styles.mono10, { color: palette.ink }]}
            maxFontSizeMultiplier={1}
          >
            +{rest.toLocaleString('pt-BR')}
          </Text>
        </View>
      ) : null}
    </View>
  )
}
const PILE_COLORS = [
  [ACID, INK],
  ['ink', 'card'],
  [LIVE, PAPER]
] as const

/** Uma coluna do rodapé do card: o número em Anton e a legenda em mono. */
function Fact({
  first,
  inline,
  lead,
  top,
  label
}: {
  first: boolean
  /** Na linha, a legenda vem antes do número ("ABERTO ATÉ 00:00"). */
  lead?: boolean
  /** Com menos de três números, cada um numa linha só, sem coluna vazia. */
  inline: boolean
  top: ReactNode
  label: string
}) {
  const palette = usePalette()
  return (
    <View
      style={[
        inline ? styles.factInline : styles.fact,
        !first && {
          borderLeftWidth: 1,
          borderColor: palette.line,
          paddingLeft: inline ? 12 : 10,
          marginLeft: inline ? 12 : 0
        }
      ]}
    >
      {inline && lead ? null : top}
      <Text
        numberOfLines={1}
        style={[styles.factLabel, { color: palette.muted }]}
      >
        {label}
      </Text>
      {inline && lead ? top : null}
    </View>
  )
}

/**
 * O cartão do bar (TestFlight 14, Ficha): foto, os selos ao vivo e Elite,
 * nome, bairro e o caminho a pé; embaixo, quem vai, a nota e até que horas
 * fica aberto, e a oferta da casa numa linha. O que o servidor não manda
 * (nota abaixo do piso, sem horário, fora do Elite) some.
 */
export function BoardCard({
  bar,
  live,
  favorite,
  chosen,
  near,
  onFavorite,
  onPress
}: {
  bar: BoardBar
  live: boolean
  favorite: boolean
  /** A distância é do aparelho: vira minutos a pé. Da cidade, só km. */
  near: boolean
  /** O bar escolhido no tablet, ou aberto ao lado no dobrável: contorno acid. */
  chosen?: boolean
  onFavorite: () => void
  onPress: () => void
}) {
  const palette = usePalette()
  const press = usePressScale(0.985)
  const way = near
    ? walkLabel(bar.distanceKm)
    : { walk: false, label: distance(bar.distanceKm) }
  const stars = bar.rating?.stars ?? null
  const facts = [
    bar.going
      ? {
          key: 'going',
          top: (
            <View style={styles.factRow}>
              <GoingPile
                count={bar.going.count}
                initials={bar.going.initials}
              />
              {bar.going.initials.length ? null : (
                <Text style={[styles.factNumber, { color: palette.ink }]}>
                  {bar.going.count.toLocaleString('pt-BR')}
                </Text>
              )}
            </View>
          ),
          label: `${bar.going.count.toLocaleString('pt-BR')} ${bar.going.count === 1 ? 'VAI' : 'VÃO'}`
        }
      : null,
    bar.rating && stars !== null
      ? {
          key: 'rating',
          top: (
            <Text style={[styles.factNumber, { color: palette.ink }]}>
              {stars.toFixed(1).replace('.', ',')}{' '}
              <Text style={{ color: palette.dark ? ACID : INK }}>★</Text>
            </Text>
          ),
          label: `${bar.rating.total} ${bar.rating.total === 1 ? 'AVALIAÇÃO' : 'AVALIAÇÕES'}`
        }
      : null,
    bar.closes
      ? {
          key: 'closes',
          top: (
            <Text style={[styles.factNumber, { color: palette.ink }]}>
              {bar.closes}
            </Text>
          ),
          label: 'ABERTO ATÉ',
          lead: true
        }
      : null
  ].filter((fact) => fact !== null)
  const lone = facts.length === 1 ? facts[0] : null
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        bar.name,
        live ? 'ao vivo' : null,
        bar.elite ? 'Elite' : null,
        bar.neighborhood,
        way.label
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
    >
      <Animated.View style={press.style}>
        <HardShadow color={palette.drop} offset={3} radius={20} />
        <View style={[styles.ficha, { backgroundColor: palette.card }]}>
          {chosen ? <View pointerEvents="none" style={styles.chosen} /> : null}
          <View style={styles.fichaTop}>
            <Photo
              uri={bar.photoUrl}
              name={bar.name}
              style={styles.fichaPhoto}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Selos live={live} elite={bar.elite} />
              <Text
                numberOfLines={2}
                style={[text(17, 'Bold', 1.2), { color: palette.ink }]}
              >
                {bar.name}
              </Text>
              <View style={styles.way}>
                <Text
                  numberOfLines={1}
                  style={[
                    text(13.5, 'Regular', 1.3),
                    { color: palette.muted, flexShrink: 1 }
                  ]}
                >
                  {bar.neighborhood} ·
                </Text>
                {way.walk ? <WalkMark color={palette.muted} /> : null}
                <Text
                  numberOfLines={1}
                  style={[text(13.5, 'Regular', 1.3), { color: palette.muted }]}
                >
                  {way.label}
                </Text>
              </View>
              {/* Um número só não ganha faixa própria: fica junto do nome,
                  sem a linha larga e vazia embaixo. */}
              {lone ? (
                <View style={styles.lone}>
                  <Fact
                    first
                    inline
                    lead={'lead' in lone}
                    top={lone.top}
                    label={lone.label}
                  />
                </View>
              ) : null}
            </View>
            <Heart on={favorite} onPress={onFavorite} />
          </View>
          {facts.length > 1 ? (
            <View style={[styles.facts, { borderColor: palette.line }]}>
              {facts.map((fact, index) => (
                <Fact
                  key={fact.key}
                  first={index === 0}
                  inline={facts.length < 3}
                  lead={'lead' in fact}
                  top={fact.top}
                  label={fact.label}
                />
              ))}
            </View>
          ) : null}
          {bar.offer ? (
            <View
              style={[styles.offerRow, { backgroundColor: palette.offerBg }]}
            >
              <Icon
                name="ticket"
                size={16}
                color={palette.dark ? ACID : INK}
                accent={palette.dark ? ACID : INK}
              />
              <Text
                numberOfLines={1}
                style={[
                  text(13, 'Regular', 1.3),
                  { color: palette.ink, flex: 1 }
                ]}
              >
                <Text
                  style={[
                    text(13, 'Bold', 1.3),
                    { color: palette.dark ? ACID : INK }
                  ]}
                >
                  Oferta
                </Text>{' '}
                · {bar.offer}
              </Text>
            </View>
          ) : null}
        </View>
      </Animated.View>
    </Pressable>
  )
}

/** O corte tracejado antes dos sem jogo: "SEM JOGO MARCADO". */
export function QuietDivider({ alone }: { alone: boolean }) {
  const palette = usePalette()
  return (
    <View style={styles.divider}>
      <View style={[styles.dash, { borderColor: palette.dash }]} />
      <Text style={[styles.mono10, { color: palette.muted }]}>
        {alone ? 'PERTO DE VOCÊ, SEM NADA MARCADO' : 'SEM NADA MARCADO'}
      </Text>
      <View style={[styles.dash, { borderColor: palette.dash }]} />
    </View>
  )
}

/** Bar perto sem jogo no dia: cinza, só com o coração. */
export function QuietCard({
  bar,
  favorite,
  onFavorite,
  onPress,
  chosen
}: {
  bar: QuietBar
  favorite: boolean
  onFavorite: () => void
  onPress: () => void
  chosen?: boolean
}) {
  const palette = usePalette()
  const open = bar.opening?.open ? 'aberto' : bar.opening ? 'fechado' : null
  const tv = bar.amenities.includes(1) ? 'telão' : null
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${bar.name}, sem nada marcado`}
      onPress={onPress}
      style={[
        styles.quiet,
        { backgroundColor: palette.card, borderColor: palette.line }
      ]}
    >
      {chosen ? (
        <View
          pointerEvents="none"
          style={[styles.chosen, { borderRadius: 14, margin: -1 }]}
        />
      ) : null}
      <Photo uri={bar.photoUrl} name={bar.name} style={styles.quietPhoto} />
      <View style={{ flex: 1, minWidth: 0, opacity: 0.75 }}>
        <Text
          numberOfLines={1}
          style={[text(14.5, 'Bold', 1.2), { color: palette.ink }]}
        >
          {bar.name}
        </Text>
        <Text
          numberOfLines={1}
          style={[text(12.5, 'Regular', 1.3), { color: palette.muted }]}
        >
          {[bar.neighborhood, distance(bar.distanceKm), tv, open]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <Heart on={favorite} onPress={onFavorite} />
    </Pressable>
  )
}

/**
 * A régua de distância (TestFlight 14, 6B): o chip "Até 3 km" a abre sobre o
 * mapa, sem a folha de filtros. Cada parada diz quantos bares passam o jogo
 * ali; tocar ou arrastar troca o raio na hora, e o mapa acompanha.
 */
export function RadiusRuler({
  radii,
  counts,
  value,
  onChange
}: {
  radii: readonly number[]
  /** Bares em cada parada; `null` enquanto conta. */
  counts: number[] | null
  value: number
  onChange: (km: number) => void
}) {
  const palette = usePalette()
  const [width, setWidth] = useState(0)
  const last = radii.length - 1
  const at = Math.max(0, radii.indexOf(value))
  const step = last ? width / last : 0
  const pick = (index: number) => {
    const km = radii[index]
    if (km === undefined || km === value) return
    haptic.select()
    onChange(km)
  }
  // Tocar ou arrastar: a parada mais perto do dedo. Só cruza para o JS (e
  // vibra) quando a parada muda, não a cada quadro do arraste.
  const lastStop = useSharedValue(-1)
  const choose = (x: number) => {
    'worklet'
    if (!step) return
    const index = Math.min(last, Math.max(0, Math.round(x / step)))
    if (index === lastStop.get()) return
    lastStop.set(index)
    scheduleOnRN(pick, index)
  }
  const pan = Gesture.Pan()
    .minDistance(0)
    .onBegin((e) => choose(e.x))
    .onUpdate((e) => choose(e.x))
    .onFinalize(() => {
      lastStop.set(-1)
    })
  return (
    // Um card da folha, como os dos bares.
    <View
      style={[
        styles.ruler,
        { backgroundColor: palette.card, borderColor: palette.line }
      ]}
    >
      <Text style={[styles.rulerHead, { color: palette.muted }]}>
        DISTÂNCIA
      </Text>
      <GestureDetector gesture={pan}>
        <View
          accessibilityRole="adjustable"
          accessibilityLabel="Distância"
          accessibilityValue={{ text: `até ${value} km` }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) =>
            pick(at + (e.nativeEvent.actionName === 'increment' ? 1 : -1))
          }
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          style={styles.rulerTrack}
        >
          <View style={[styles.rulerLine, { backgroundColor: palette.line }]} />
          <View
            style={[
              styles.rulerFill,
              { width: at * step, backgroundColor: palette.hot }
            ]}
          />
          {radii.map((km, i) => (
            <View
              key={km}
              style={[
                styles.rulerStop,
                { left: i * step - 9 },
                { backgroundColor: i <= at ? palette.hot : palette.mark },
                i === at && styles.rulerOn
              ]}
            />
          ))}
        </View>
      </GestureDetector>
      <View style={styles.rulerLabels}>
        {radii.map((km, i) => {
          const n = counts?.[i]
          return (
            <View key={km} style={[styles.rulerLabel, { left: i * step - 34 }]}>
              <Text
                style={[
                  text(13.5, i === at ? 'Bold' : 'SemiBold', 1.2),
                  { color: palette.ink }
                ]}
              >
                {km} km
              </Text>
              <Text
                style={[
                  styles.rulerCount,
                  { color: n ? palette.hot : palette.muted }
                ]}
              >
                {n === undefined ? '…' : `${n} ${n === 1 ? 'bar' : 'bares'}`}
              </Text>
            </View>
          )
        })}
      </View>
    </View>
  )
}

/**
 * O fim da lista (TestFlight 14): diz que acabou, quantos bares e até onde, e
 * oferece o raio maior. Fica logo depois do último card, sem sobra embaixo.
 */
export function ListEnd({
  count,
  km,
  wider,
  onWiden
}: {
  count: number
  km: number
  /** O raio do "Ampliar"; `null` quando já está no máximo. */
  wider: number | null
  onWiden: () => void
}) {
  const palette = usePalette()
  return (
    <View style={styles.listEnd}>
      <MascotStill size={30} ink={!palette.dark} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[text(14, 'Bold', 1.3), { color: palette.ink }]}>
          {count === 1 ? 'Esse é o único bar' : `Esses são os ${count} bares`}{' '}
          até {km.toLocaleString('pt-BR')} km
        </Text>
        {wider ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => {
              haptic.select()
              onWiden()
            }}
          >
            <Text
              style={[
                text(13.5, 'SemiBold', 1.3),
                styles.listEndLink,
                { color: palette.hot }
              ]}
            >
              Ampliar para {wider.toLocaleString('pt-BR')} km
            </Text>
          </Pressable>
        ) : (
          <Text style={[text(13.5, 'Regular', 1.3), { color: palette.muted }]}>
            É o raio máximo da busca.
          </Text>
        )}
      </View>
    </View>
  )
}

/** "Ampliar para 3 km": o ganho em número, num bloco escuro. */
export function WidenBlock({
  km,
  gain,
  sport,
  onWiden
}: {
  km: number
  /** Quantos bares a mais passam o jogo no raio maior; `null` sem saber. */
  gain: number | null
  /** O esporte do jogo escolhido: "com a corrida", "com o jogo". */
  sport?: string | null
  onWiden: () => void
}) {
  return (
    <View style={styles.widen}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.anton, { fontSize: 22, color: PAPER }]}
        >
          AMPLIAR PARA {km.toLocaleString('pt-BR')} KM
        </Text>
        <Text style={[text(12.5, 'Regular', 1.3), { color: '#aaa9a4' }]}>
          {gain
            ? `mais ${gain} ${gain === 1 ? 'bar' : 'bares'} com ${eventWords(sport).the} ${eventWords(sport).one} · vale só agora`
            : 'vale só agora'}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Ampliar para ${km} km`}
        onPress={() => {
          haptic.select()
          onWiden()
        }}
        style={styles.widenButton}
      >
        <Text style={[text(13.5, 'Bold', 1.2), { color: INK }]}>Ampliar</Text>
      </Pressable>
    </View>
  )
}

/**
 * Nenhum jogo no raio (TestFlight 12, opção 4A): o Jules conta que procurou
 * e não achou, e as três saídas: ampliar, outro dia com jogo e os filtros.
 */
export function NoGamesBlock({
  km,
  wider,
  gain,
  dayText,
  nextDay,
  onWiden,
  onDay,
  onFilters,
  onLayout
}: {
  km: number
  /** O raio do "Ampliar"; `null` quando já está no máximo. */
  wider: number | null
  /** Bares com jogo no raio maior; `null` sem saber. */
  gain: number | null
  /** "hoje" ou "neste dia". */
  dayText: string
  /** O próximo dia com jogo no raio ("qui, 10"); `null` sem nenhum. */
  nextDay: string | null
  onWiden: () => void
  onDay: () => void
  onFilters: () => void
  onLayout?: (height: number) => void
}) {
  const palette = usePalette()
  // Sem jogo nem no raio maior, o "Ampliar" fica, sem o número: sumir com
  // ele deixava a pessoa sem como aumentar o raio (TestFlight 12).
  const widen = wider !== null
  return (
    <View
      onLayout={(e) => onLayout?.(e.nativeEvent.layout.height)}
      style={{ gap: 14, paddingTop: 4 }}
    >
      {/* O Jules procurou e não achou (opção 1 do desenho, 08/12/2026). */}
      <View style={styles.noGames}>
        <View style={styles.jules} accessibilityLabel="Jules">
          <MascotStill size={84} />
        </View>
        <View style={[styles.bubble, { backgroundColor: palette.card }]}>
          <Text style={[text(14.5, 'SemiBold', 1.35), { color: palette.ink }]}>
            {`Procurei até ${km.toLocaleString('pt-BR')} km e ninguém marcou nada ${dayText}.`}
          </Text>
        </View>
      </View>
      {widen ? (
        <PillButton
          height={52}
          label={
            gain
              ? `Ampliar para ${wider.toLocaleString('pt-BR')} km · ${gain} ${gain === 1 ? 'bar' : 'bares'} com algo marcado`
              : `Ampliar para ${wider.toLocaleString('pt-BR')} km`
          }
          onPress={() => {
            haptic.select()
            onWiden()
          }}
        />
      ) : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {nextDay ? (
          <OutlinePill label={`Ver ${nextDay}`} onPress={onDay} />
        ) : null}
        <OutlinePill label="Mudar filtros" icon="sliders" onPress={onFilters} />
      </View>
    </View>
  )
}

function OutlinePill({
  label,
  icon,
  onPress
}: {
  label: string
  icon?: 'sliders'
  onPress: () => void
}) {
  const palette = usePalette()
  const press = usePressScale()
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        haptic.select()
        onPress()
      }}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={{ flex: 1 }}
    >
      <Animated.View
        style={[styles.outlinePill, { borderColor: palette.dash }, press.style]}
      >
        {icon ? <Icon name={icon} size={16} color={palette.ink} /> : null}
        <Text
          numberOfLines={1}
          style={[text(14.5, 'Bold', 1.2), { color: palette.ink }]}
        >
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  )
}

/**
 * Um jogo ao vivo (tela 3c, atalho "Ao vivo"): cartão escuro nos dois temas,
 * a faixa "AO VIVO" com o início (a Onside não tem o minuto), os times em
 * Anton e os bares que passam, cada um com quantos vão.
 */
export function LiveGameCard({
  game,
  bars,
  onOpen
}: {
  game: RowGame
  bars: BoardBar[]
  onOpen: (bar: BoardBar) => void
}) {
  return (
    <View style={styles.liveCard}>
      {/* A trama de pontos do placar (`.qlv`). */}
      <Svg style={styles.liveDots} pointerEvents="none">
        <Defs>
          <Pattern
            id="placar"
            width={7}
            height={7}
            patternUnits="userSpaceOnUse"
          >
            <Circle cx={3.5} cy={3.5} r={1.2} fill="rgba(241,238,230,.07)" />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#placar)" />
      </Svg>
      <View style={styles.liveHead}>
        <View style={[styles.boardTag, { backgroundColor: '#f3421d' }]}>
          <View style={styles.boardTagDot} />
          <Text style={[styles.boardTagText, { color: INK }]}>AO VIVO</Text>
        </View>
        <Text style={[styles.mono11, { color: '#aaa9a4', flex: 1 }]}>
          começou {formatTime(game.startsAt)}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.mono10, { color: '#aaa9a4', maxWidth: 120 }]}
        >
          {game.championship.toUpperCase()}
        </Text>
      </View>
      <GameTitle
        title={game.title}
        size={32}
        color={PAPER}
        accent="#6a6a63"
        cross={0.625}
      />
      {bars.map((bar) => (
        <Pressable
          key={bar.barId}
          accessibilityRole="button"
          accessibilityLabel={bar.name}
          onPress={() => onOpen(bar)}
          style={styles.liveBar}
        >
          <Photo uri={bar.photoUrl} name={bar.name} style={styles.quietPhoto} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={[text(14, 'Bold', 1.25), { color: PAPER }]}
            >
              {bar.name}
            </Text>
            <Text
              numberOfLines={1}
              style={[text(12, 'Regular', 1.3), { color: '#aaa9a4' }]}
            >
              {[
                bar.neighborhood,
                distance(bar.distanceKm),
                bar.onBigScreen && bar.withSound
                  ? 'telão e som'
                  : bar.onBigScreen
                    ? 'telão'
                    : bar.withSound
                      ? 'som'
                      : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          {bar.going ? (
            // `.qn`: o número em Anton acid e o rótulo em duas linhas.
            <View style={styles.liveCount}>
              <Text style={styles.liveNumber}>
                {bar.going.count.toLocaleString('pt-BR')}
              </Text>
              <Text style={styles.liveLabel}>
                {bar.going.count === 1 ? 'VAI' : 'VÃO'}
              </Text>
            </View>
          ) : null}
        </Pressable>
      ))}
    </View>
  )
}

/** No fim da lista, para quem não tem conta: o que a conta dá. */
export function AccountNudge({ onPress }: { onPress: () => void }) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.nudge, { borderColor: palette.dash }]}
    >
      <Icon name="ticket" size={18} color={palette.ink} />
      <Text
        style={[text(13.5, 'Regular', 1.35), { color: palette.ink, flex: 1 }]}
      >
        <Text style={text(13.5, 'Bold', 1.35)}>Crie a conta</Text> para salvar
        bares e marcar presença.
      </Text>
      <Icon name="next" size={16} color={palette.muted} />
    </Pressable>
  )
}

/**
 * O bar tocado no mapa (tela 3b): no lugar da folha, um cartão flutuante com
 * a foto, aberto ou fechado, a nota, o jogo com a oferta e quem vai, e as
 * duas ações. Sobe de onde a folha estava (24 pt e opacidade, 240 ms).
 */
export function BarFloat({
  bar,
  game,
  favorite,
  onFavorite,
  onClose,
  onOpen,
  onGo
}: {
  bar: BoardBar | QuietBar
  game: RowGame | undefined
  favorite: boolean
  onFavorite: () => void
  onClose: () => void
  onOpen: () => void
  onGo: () => void
}) {
  const palette = usePalette()
  const shown = useSharedValue(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: entra uma vez por bar
  useEffect(() => {
    shown.set(withTiming(1, { duration: 240, easing: EASE }))
  }, [])
  const enter = useAnimatedStyle(() => ({
    opacity: shown.get(),
    transform: [{ translateY: (1 - shown.get()) * 24 }]
  }))
  const withGame = 'eventId' in bar ? bar : null
  const closes = withGame?.closes
  const open = 'opening' in bar ? bar.opening : null
  const status = closes
    ? `ABERTO · FECHA ${closes}`
    : open
      ? open.open
        ? open.closes
          ? `ABERTO · FECHA ${open.closes}`
          : 'ABERTO'
        : 'FECHADO'
      : null
  const rating = withGame?.rating
  const extras = withGame
    ? [
        withGame.onBigScreen ? 'Telão' : null,
        withGame.withSound ? 'Som' : null,
        withGame.offer
      ].filter(Boolean)
    : []
  return (
    <Animated.View
      style={[
        styles.float,
        { backgroundColor: palette.card, shadowColor: '#000' },
        enter
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Abrir ${bar.name}`}
        onPress={onOpen}
      >
        <View style={styles.floatPhoto}>
          <Photo
            uri={bar.photoUrl}
            name={bar.name}
            style={StyleSheet.absoluteFill}
            big
          />
          <View style={styles.floatTags}>
            {withGame?.elite ? <Tag>ELITE</Tag> : null}
            {status ? (
              <View style={styles.darkTag}>
                <Text style={[styles.mono10, { color: PAPER }]}>{status}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fechar"
        hitSlop={10}
        onPress={onClose}
        style={styles.floatClose}
      >
        <Icon name="close" size={16} color={PAPER} />
      </Pressable>
      <View style={styles.floatBody}>
        <View style={styles.floatName}>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              styles.anton,
              { fontSize: 30, color: palette.ink, flex: 1 }
            ]}
          >
            {bar.name}
          </Text>
          <Heart on={favorite} onPress={onFavorite} />
        </View>
        <Text style={[text(13, 'Regular', 1.3), { color: palette.muted }]}>
          {bar.neighborhood} · {distance(bar.distanceKm)}
          {rating?.stars
            ? ` · ★ ${rating.stars.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} (${rating.total})`
            : ''}
        </Text>
        {withGame && game ? (
          // `.gm9`: o dia em mono e a hora em Anton.
          <View style={[styles.floatGame, { backgroundColor: palette.mark }]}>
            <View style={{ alignItems: 'center', minWidth: 52 }}>
              <Text
                style={[
                  styles.floatDay,
                  { color: game.live ? palette.live : palette.ink }
                ]}
              >
                {game.live ? 'AO VIVO' : 'HOJE'}
              </Text>
              <Text style={[styles.floatTime, { color: palette.ink }]}>
                {formatTime(game.startsAt)}
              </Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={[text(14, 'Bold', 1.25), { color: palette.ink }]}
              >
                {game.title}
              </Text>
              {extras.length ? (
                <Text
                  numberOfLines={2}
                  style={[text(12, 'Regular', 1.3), { color: palette.muted }]}
                >
                  {extras.join(' · ')}
                </Text>
              ) : null}
            </View>
            {withGame.going ? (
              <GoingCount count={withGame.going.count} color={palette.ink} />
            ) : null}
          </View>
        ) : (
          <Text style={[text(13, 'Regular', 1.3), { color: palette.muted }]}>
            Nada marcado neste dia.
          </Text>
        )}
        <View style={styles.floatActions}>
          <Pressable
            accessibilityRole="button"
            onPress={onOpen}
            // `.b-ghost`: borda da cor do texto a 22%.
            style={[
              styles.floatButton,
              {
                borderColor: palette.dark
                  ? 'rgba(241,238,230,.22)'
                  : 'rgba(18,18,15,.22)'
              }
            ]}
          >
            <Text style={[text(14.5, 'Bold', 1.2), { color: palette.ink }]}>
              Ver o bar
            </Text>
          </Pressable>
          {withGame?.attendanceEnabled ? (
            <Pressable
              accessibilityRole="button"
              onPress={onGo}
              style={[styles.floatButton, styles.floatGo]}
            >
              <Text style={[text(14.5, 'Bold', 1.2), { color: INK }]}>
                Vou assistir aqui
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Animated.View>
  )
}

/** O jogo na linha da folha: "21:30 · 9 bares até 1,5 km". */
export function sheetLine(
  game: RowGame,
  count: number,
  radiusKm: number
): string {
  const when = game.live
    ? `ao vivo · começou ${formatTime(game.startsAt)}`
    : formatTime(game.startsAt)
  const few = count > 0 && count < 3 ? 'só ' : ''
  return `${when} · ${few}${count} ${count === 1 ? 'bar' : 'bares'} até ${radiusKm.toLocaleString('pt-BR')} km`
}

const SHADOW_ROOM = 6

const styles = StyleSheet.create({
  dayChoice: {
    height: 34,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 17,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5
  },
  float: {
    borderRadius: 26,
    overflow: 'hidden',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 12
  },
  floatPhoto: { height: 118 },
  floatDay: { fontFamily: MONO, fontSize: 13, marginBottom: -2 },
  floatTime: { fontFamily: 'Anton', fontSize: 22, marginVertical: -5.3 },
  floatTags: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    gap: 6
  },
  darkTag: {
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(18,18,15,.78)'
  },
  floatClose: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(18,18,15,.6)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  floatBody: { padding: 14, gap: 8 },
  floatName: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  floatGame: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16
  },
  floatActions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  // `.rw9`: 1fr e 1,3fr, 8 entre eles; `.b-sm` de 40.
  floatButton: {
    flex: 1,
    height: 40,
    borderRadius: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center'
  },
  floatGo: {
    flex: 1.3,
    backgroundColor: ACID,
    borderColor: ACID,
    shadowColor: '#7f9a12',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  days: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    borderRadius: 20,
    padding: 3
  },
  dayPill: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 0,
    borderRadius: 17
  },
  day: { height: 34, paddingHorizontal: 13, justifyContent: 'center' },
  daysStretch: { alignSelf: 'stretch', padding: 4, borderRadius: 999 },
  dayStretch: { flex: 1, alignItems: 'center' },
  gameRow: { gap: 8, paddingHorizontal: 16, paddingBottom: SHADOW_ROOM },
  game: {
    width: 208,
    height: 64,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 18,
    justifyContent: 'space-between',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  gameKicker: { fontFamily: MONO, fontSize: 11.5, marginVertical: -1.7 },
  gameLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  gameCount: { fontFamily: MONO, fontSize: 12 },
  anton: {
    fontFamily: 'Anton',
    textTransform: 'uppercase',
    letterSpacing: -0.3,
    marginVertical: -8
  },
  chip: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: LIVE },
  screens: { flexDirection: 'row', gap: 6, marginTop: 7 },
  screen: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  mono11: { fontFamily: MONO, fontSize: 11 },
  mono10: { fontFamily: MONO, fontSize: 11, letterSpacing: 0.5 },
  goingNumber: {
    fontFamily: MONO,
    fontSize: 14,
    fontVariant: ['tabular-nums'],
    marginVertical: -2
  },
  goingLabel: {
    fontFamily: MONO,
    fontSize: 11,
    letterSpacing: 0.63,
    marginVertical: -1.6
  },
  // Contorno do bar escolhido (rodada 9): troca seco, por cima da borda.
  chosen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: ACID,
    zIndex: 1
  },
  card: {
    flexDirection: 'row',
    gap: 12,
    padding: 12,
    borderRadius: 20,
    alignItems: 'center'
  },
  photo: { width: 84, height: 84, borderRadius: 14 },
  // A Ficha (TestFlight 14): topo com a foto, rodapé de fatos e a oferta.
  ficha: { padding: 12, borderRadius: 20, gap: 10 },
  fichaTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  fichaPhoto: { width: 64, height: 64, borderRadius: 12 },
  way: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  selos: {
    flexDirection: 'row',
    gap: 3,
    marginBottom: 6,
    marginLeft: 3,
    transform: [{ skewX: '-14deg' }]
  },
  tarja: { height: 22, paddingHorizontal: 8, justifyContent: 'center' },
  tarjaInside: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    transform: [{ skewX: '14deg' }]
  },
  tarjaText: { fontFamily: 'Anton', fontSize: 12.5, letterSpacing: 0.75 },
  facts: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 9
  },
  fact: { flex: 1, minWidth: 0, gap: 3 },
  lone: { marginTop: 7, flexDirection: 'row' },
  factInline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    gap: 7
  },
  factRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  factNumber: {
    fontFamily: 'Anton',
    fontSize: 18,
    // Anton pede a altura natural (1,505 em), senão o iOS corta o topo.
    lineHeight: 27,
    marginVertical: -5
  },
  factLabel: { fontFamily: MONO, fontSize: 11, letterSpacing: 0.2 },
  pile: { flexDirection: 'row', alignItems: 'center' },
  pileFace: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  },
  pileRest: {
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    paddingRight: 6,
    justifyContent: 'center',
    zIndex: 0
  },
  offerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7
  },
  tags: { flexDirection: 'row', gap: 6 },
  // `.tag` do redesign: 24 de altura, mono 11 em caixa alta.
  boardTag: {
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6
  },
  boardTagDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: INK },
  boardTagText: { fontFamily: MONO, fontSize: 11, letterSpacing: 0.77 },
  liveTag: {
    alignSelf: 'flex-start',
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRadius: 3
  },
  cardSide: {
    alignSelf: 'stretch',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingVertical: 2
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6
  },
  dash: { flex: 1, borderTopWidth: 1, borderStyle: 'dashed' },
  quiet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1
  },
  quietPhoto: { width: 46, height: 46, borderRadius: 10 },
  listEnd: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 8,
    paddingHorizontal: 4
  },
  listEndLink: { textDecorationLine: 'underline' },
  ruler: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
    paddingBottom: 14,
    paddingHorizontal: 34
  },
  rulerHead: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    marginHorizontal: -18,
    marginBottom: 6
  },
  // A faixa de toque é alta; a linha, fina no meio dela.
  rulerTrack: { height: 32, justifyContent: 'center' },
  rulerLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 4,
    borderRadius: 2
  },
  rulerFill: { position: 'absolute', left: 0, height: 4, borderRadius: 2 },
  rulerStop: {
    position: 'absolute',
    top: 7,
    width: 18,
    height: 18,
    borderRadius: 9
  },
  rulerOn: {
    transform: [{ scale: 1.3 }],
    boxShadow: '0 0 0 4px rgba(201,241,53,.25)'
  },
  rulerLabels: { height: 36 },
  rulerLabel: { position: 'absolute', width: 68, alignItems: 'center' },
  rulerCount: { fontFamily: 'GeistMono-SemiBold', fontSize: 11, marginTop: 2 },
  widen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 16,
    backgroundColor: INK
  },
  noGames: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 8
  },
  jules: { transform: [{ rotate: '-8deg' }] },
  // O balão da fala: a ponta embaixo, do lado do Jules.
  bubble: {
    flexShrink: 1,
    maxWidth: 220,
    marginBottom: 30,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderBottomRightRadius: 18,
    borderBottomLeftRadius: 4
  },
  outlinePill: {
    height: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14
  },
  widenButton: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: ACID,
    justifyContent: 'center'
  },
  liveCard: {
    backgroundColor: '#1c1c18',
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: 'rgba(243,66,29,.5)',
    padding: 14,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  // A trama dentro da borda arredondada (o card fica sem `overflow`, pela sombra).
  liveDots: {
    ...StyleSheet.absoluteFill,
    borderRadius: 22.5,
    overflow: 'hidden'
  },
  liveHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  liveBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(241,238,230,.1)'
  },
  liveCount: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveNumber: {
    fontFamily: 'Anton',
    fontSize: 32,
    color: ACID,
    marginVertical: -7.8
  },
  liveLabel: {
    fontFamily: MONO,
    fontSize: 11,
    letterSpacing: 0.57,
    color: '#aaa9a4'
  },
  nudge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed'
  }
})
