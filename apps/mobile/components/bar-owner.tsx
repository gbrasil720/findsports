import { useMutation, useQuery } from '@tanstack/react-query'
import { useRouter, useSegments } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import { type ReactNode, useEffect, useState } from 'react'
import { Alert, Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { HardShadow } from '@/components/explore'
import { DotField } from '@/components/fan-card'
import { useColumnInsets } from '@/components/layout'
import { EASE, haptic, usePressScale } from '@/components/motion'
import { PlanMedal } from '@/components/plan-medal'
import { Waiting } from '@/components/states'
import { usePalette } from '@/components/theme'
import {
  ACID,
  BackButton,
  DISPLAY_FONT_SCALE,
  errorMessage,
  Icon,
  INK,
  PAPER,
  PillButton,
  Text,
  text
} from '@/components/ui'
import { useSafeAreaInsets } from '@/lib/insets'
import { useOwnerBar } from '@/lib/owner'
import { queryClient, trpc } from '@/lib/trpc'

/*
 * Peças do app do dono do bar (rodada 10): o rótulo em mono das seções, o
 * card claro com a sombra dura, o placar do dia em tinta e as etiquetas de
 * estado do jogo. As telas (Hoje na casa, Jogos, Quem vai) montam com elas.
 */

/**
 * O `onError` das mudanças do dono: nenhuma falha passa calada (regra do
 * WEB-460). Vibra o erro e mostra a frase do servidor, ou a de reserva.
 */
export const alertFailure = (title: string) => (error: unknown) => {
  haptic.error()
  Alert.alert(title, errorMessage(error, 'Confira a conexão e tente de novo.'))
}

type OwnerBar = ReturnType<typeof useOwnerBar>

/**
 * No lugar do conteúdo enquanto o bar não veio. Sem ele não se sabe o plano, o
 * horário nem a oferta, e a tela diria "sem horário informado" ou ofereceria o
 * Elite a quem já o tem.
 */
export function BarState({ owner }: { owner: OwnerBar }) {
  const { error, refetch } = owner
  return (
    <Waiting
      title="Não deu para abrir o seu bar."
      queries={[{ isLoadingError: Boolean(error), error, refetch }]}
      count={3}
    />
  )
}

/** A tela inteira à espera do bar, com a barra de abas à vista. */
export function BarPending({
  owner,
  back
}: {
  owner: OwnerBar
  /** As telas do menu do Bar têm o botão de voltar. */
  back?: boolean
}) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const nav = useColumnInsets()
  return (
    <View
      style={{
        flex: 1,
        gap: 14,
        backgroundColor: palette.bg,
        paddingTop: insets.top + 10,
        paddingBottom: nav.bottom,
        paddingLeft: 16 + nav.left,
        paddingRight: 16 + nav.right
      }}
    >
      {back ? <BackButton /> : null}
      <BarState owner={owner} />
    </View>
  )
}

/** "CHEGARAM AGORA · 14 CÓDIGOS VALIDADOS". */
export function OwnerLabel({ children }: { children: string }) {
  const palette = usePalette()
  return (
    <Text
      accessibilityRole="header"
      style={[styles.label, { color: palette.muted }]}
    >
      {children.toLocaleUpperCase('pt-BR')}
    </Text>
  )
}

/** O card claro (`.board`, `.list`): raio 24 e a sombra dura de 4. */
export function OwnerCard({
  children,
  radius = 24,
  pad = 16
}: {
  children: ReactNode
  radius?: number
  pad?: number
}) {
  const palette = usePalette()
  return (
    <View>
      <HardShadow color={palette.drop} offset={4} radius={radius} />
      <View
        style={{
          backgroundColor: palette.card,
          borderRadius: radius,
          paddingHorizontal: pad
        }}
      >
        {children}
      </View>
    </View>
  )
}

/** Linha de card com o fio entre elas. */
export function OwnerRow({
  children,
  first
}: {
  children: ReactNode
  first?: boolean
}) {
  const palette = usePalette()
  return (
    <View
      style={[
        styles.row,
        !first && {
          borderTopWidth: StyleSheet.hairlineWidth * 2,
          borderTopColor: palette.line
        }
      ]}
    >
      {children}
    </View>
  )
}

/** O placar do dia em tinta, com a trama de pontos (nos dois temas). */
export function DayBoard({
  kicker,
  live,
  aside,
  hot,
  children
}: {
  kicker: string
  /** "1 AO VIVO", à direita, em vermelho com o ponto. */
  live?: string
  /** O canto direito em cinza ("BRASILEIRÃO"). */
  aside?: string
  /** O próprio rótulo em vermelho com o ponto ("21:30 · AO VIVO"). */
  hot?: boolean
  children: ReactNode
}) {
  const palette = usePalette()
  return (
    <View>
      <HardShadow color="#000" offset={5} radius={28} />
      <View
        style={[
          styles.board,
          palette.dark && { borderWidth: 1, borderColor: palette.line }
        ]}
      >
        <DotField id="dia" radius={28} />
        <View style={styles.boardHead}>
          {hot ? (
            <View style={styles.liveRow}>
              <View style={[styles.dot, { backgroundColor: '#f3421d' }]} />
              <Text style={[styles.mono, { color: '#f3421d' }]}>{kicker}</Text>
            </View>
          ) : (
            <Text style={[styles.mono, { color: '#aaa9a4' }]}>{kicker}</Text>
          )}
          {aside ? (
            <Text
              numberOfLines={1}
              style={[
                styles.mono,
                { color: '#aaa9a4', flexShrink: 1, textAlign: 'right' }
              ]}
            >
              {aside}
            </Text>
          ) : null}
          {live ? (
            <View style={styles.liveRow}>
              <View style={[styles.dot, { backgroundColor: '#f3421d' }]} />
              <Text style={[styles.mono, { color: '#f3421d' }]}>{live}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.cells}>{children}</View>
      </View>
    </View>
  )
}

/**
 * O cartão escuro do vazio (WEB-467; o "Nenhum jogo na grade" do painel
 * web): o rótulo em acid, o título em Anton com a parte acesa e, se houver,
 * o botão acid. Escuro nos dois temas, como o placar.
 */
export function InkCallout({
  kicker,
  title,
  hot,
  body,
  action,
  children
}: {
  kicker: string
  title: string
  /** O fim do título, em acid. */
  hot?: string
  body?: string
  action?: { label: string; onPress: () => void }
  children?: ReactNode
}) {
  const palette = usePalette()
  return (
    <View>
      <HardShadow color="#000" offset={5} radius={26} />
      <View
        style={[
          styles.callout,
          palette.dark && { borderWidth: 1, borderColor: palette.line }
        ]}
      >
        <Text maxFontSizeMultiplier={1.2} style={styles.calloutKicker}>
          {kicker.toLocaleUpperCase('pt-BR')}
        </Text>
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
          style={styles.calloutTitle}
        >
          {title}
          {hot ? <Text style={{ color: ACID }}>{` ${hot}`}</Text> : null}
        </Text>
        {body ? <Text style={styles.calloutBody}>{body}</Text> : null}
        {children}
        {action ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptic.select()
              action.onPress()
            }}
            style={styles.calloutAction}
          >
            <View style={styles.calloutDrop} />
            <View style={styles.calloutPill}>
              <Icon name="plus" size={18} color={INK} />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
                style={styles.calloutLabel}
              >
                {action.label}
              </Text>
            </View>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

/** Uma célula do placar: o número em Anton e a legenda em mono. */
export function BoardCell({
  value,
  label,
  hot,
  grow,
  locked
}: {
  value: string
  label: string
  /** O número em acid (o interesse acima do normal). */
  hot?: boolean
  grow?: number
  /** O número é de outro plano: o cadeado no lugar dele. */
  locked?: boolean
}) {
  return (
    <View
      accessible
      accessibilityLabel={
        locked ? `${label}, de outro plano` : `${value} ${label}`
      }
      style={[styles.cell, { flex: grow ?? 1 }]}
    >
      {locked ? (
        <View style={styles.cellLock}>
          <Icon name="lock" size={28} color="#8a8984" accent="#5f5e58" />
        </View>
      ) : (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.cellValue, { color: hot ? ACID : PAPER }]}
        >
          {value}
        </Text>
      )}
      {/* Célula estreita: acima de 1,15× "assistir" quebrava no meio da palavra. */}
      <Text maxFontSizeMultiplier={1.15} style={[styles.cellLabel]}>
        {label}
      </Text>
    </View>
  )
}

/** Etiqueta do jogo: AO VIVO (vermelho), PUBLICADO, RASCUNHO, ENCERRADO. */
export function StateTag({
  state
}: {
  state: 'live' | 'upcoming' | 'ended' | 'draft'
}) {
  const palette = usePalette()
  const live = state === 'live'
  const label = live
    ? 'AO VIVO'
    : state === 'draft'
      ? 'RASCUNHO'
      : state === 'ended'
        ? 'ENCERRADO'
        : 'PUBLICADO'
  return (
    <View
      style={[
        styles.tag,
        { backgroundColor: live ? palette.live : palette.mark }
      ]}
    >
      <Text style={[styles.tagText, { color: live ? INK : palette.ink }]}>
        {label}
      </Text>
    </View>
  )
}

/** "Oferta liberada" / "Validou": pílula acid em mono. */
export function OkPill({ children }: { children: string }) {
  return (
    <View style={styles.ok}>
      <Text style={[styles.okText]}>{children}</Text>
    </View>
  )
}

export const ownerText = {
  name: text(17, 'Bold', 1.25),
  line: text(14.5, 'Regular', 1.35)
}

const styles = StyleSheet.create({
  label: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    letterSpacing: 1.1
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13
  },
  callout: {
    backgroundColor: INK,
    borderRadius: 26,
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 8
  },
  calloutKicker: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 1.1,
    color: ACID
  },
  // Anton abaixo de 1,505 em corta o acento no iOS (AGENTS.md, "Fontes").
  calloutTitle: {
    fontFamily: 'Anton',
    fontSize: 30,
    lineHeight: 45,
    marginVertical: -6,
    textTransform: 'uppercase',
    color: PAPER
  },
  calloutBody: { ...text(14.5, 'Regular', 1.45), color: '#c9c7c0' },
  calloutAction: { alignSelf: 'flex-start', marginTop: 6, marginBottom: 4 },
  calloutDrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 4,
    height: 42,
    borderRadius: 999,
    backgroundColor: '#7f9a12'
  },
  calloutPill: {
    height: 42,
    borderRadius: 999,
    backgroundColor: ACID,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18
  },
  calloutLabel: { ...text(14.5, 'Bold', 1.2), color: INK },
  board: {
    backgroundColor: INK,
    borderRadius: 28,
    padding: 14,
    paddingTop: 16,
    gap: 12,
    overflow: 'hidden'
  },
  boardHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4
  },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  mono: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12,
    letterSpacing: 1.2
  },
  cells: { flexDirection: 'row', gap: 8 },
  cell: {
    backgroundColor: 'rgba(241,238,230,.06)',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 12,
    gap: 4,
    minWidth: 0
  },
  cellValue: {
    fontFamily: 'Anton',
    fontSize: 40,
    marginVertical: -9.7,
    fontVariant: ['tabular-nums']
  },
  // A altura do número em Anton (60,2 pt menos as margens negativas).
  cellLock: { height: 40.8, justifyContent: 'center' },
  cellLabel: {
    marginTop: 10,
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    lineHeight: 14,
    color: '#aaa9a4'
  },
  tag: {
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 6,
    justifyContent: 'center'
  },
  tagText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11,
    letterSpacing: 0.77
  },
  ok: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 999,
    justifyContent: 'center',
    backgroundColor: ACID
  },
  okText: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 11.5,
    color: INK
  }
})

/**
 * Abas em pílula (Jogos, Quem vai): uma pílula só, que desliza para a aba
 * escolhida em 200 ms (EASE); o conteúdo troca seco. Movimento reduzido:
 * a pílula pula. Tocar na aba já marcada não faz nada (nem vibra).
 */
export function PillTabs<K extends string>({
  items,
  value,
  onChange,
  pill,
  track,
  on,
  off
}: {
  items: readonly (readonly [K, string])[]
  value: K
  onChange: (key: K) => void
  pill: string
  track: string
  on: string
  off: string
}) {
  const reduced = useReducedMotion()
  const [width, setWidth] = useState(0)
  const index = Math.max(
    0,
    items.findIndex(([key]) => key === value)
  )
  const cell = width ? (width - 8) / items.length : 0
  const x = useSharedValue(0)
  useEffect(() => {
    x.set(
      withTiming(index * cell, { duration: reduced ? 0 : 200, easing: EASE })
    )
  }, [index, cell, reduced, x])
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }]
  }))
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[pillStyles.pillTrack, { backgroundColor: track }]}
    >
      {cell ? (
        <Animated.View
          pointerEvents="none"
          style={[
            pillStyles.pill,
            { width: cell, backgroundColor: pill },
            style
          ]}
        />
      ) : null}
      {items.map(([key, label]) => {
        const selected = key === value
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              if (selected) return
              haptic.select()
              onChange(key)
            }}
            style={pillStyles.pillItem}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[
                text(15, selected ? 'Bold' : 'SemiBold', 1.2),
                { color: selected ? on : off }
              ]}
            >
              {label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const pillStyles = StyleSheet.create({
  pillTrack: { flexDirection: 'row', padding: 4, borderRadius: 999 },
  pill: { position: 'absolute', top: 4, bottom: 4, left: 4, borderRadius: 999 },
  pillItem: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6
  }
})

const DISMISS_DAYS = 3
const dismissKey = (key: string) => `onside.convite.${key}`

/**
 * O X do convite (`dismiss`): some por 3 dias neste aparelho, como o "Agora
 * não" do alerta do perfil. `undefined` enquanto lê; Hoje só pede o alerta do
 * perfil depois de saber (um aviso por vez, o convite primeiro: dono, 17/12).
 */
export function useNudgeDismissed(key: string | undefined) {
  // No cache, para o X do convite e a tela que espera por ele lerem o mesmo.
  const queryKey = ['nudge-dismissed', key]
  const { data: until } = useQuery({
    queryKey,
    enabled: Boolean(key),
    networkMode: 'always',
    queryFn: async () =>
      Number(
        await SecureStore.getItemAsync(dismissKey(key ?? '')).catch(() => null)
      )
  })
  const dismissed = !key
    ? false
    : until === undefined
      ? undefined
      : until > Date.now()
  const dismiss = () => {
    if (!key) return
    const next = Date.now() + DISMISS_DAYS * 86_400_000
    queryClient.setQueryData(queryKey, next)
    SecureStore.setItemAsync(dismissKey(key), String(next)).catch(() => {})
  }
  return { dismissed, dismiss }
}

/**
 * A ação dos convites de plano: quem testa outro plano testa este com um
 * toque, sem cartão (`pub.changeTrialPlan`, WEB-358; o fim do teste não muda).
 * Fora do teste, leva ao Plano.
 */
function usePlanTrial(to: 'pro' | 'elite') {
  const router = useRouter()
  const inTabs = useSegments()[0] === '(bar)'
  const owner = useOwnerBar()
  const [done, setDone] = useState(false)
  const change = useMutation(
    trpc.pub.changeTrialPlan.mutationOptions({
      onSuccess: () => {
        haptic.success()
        setDone(true)
        queryClient.invalidateQueries()
      },
      onError: alertFailure('Não deu para trocar o plano do teste')
    })
  )
  const end = owner.bar?.subscription?.currentPeriodEnd
  return {
    name: to === 'elite' ? 'Elite' : 'Pro',
    trial: owner.trial,
    end: owner.trial && end ? new Date(end) : null,
    pending: change.isPending,
    done,
    act: () => {
      haptic.light()
      if (owner.trial) change.mutate({ plan: to })
      else if (inTabs) router.push('/plano')
      // De fora das abas (Validar, Novo jogo): fecha a tela e abre a
      // aba Bar que já existe, em vez de empilhar outra barra.
      else router.dismissTo('/plano')
    }
  }
}

/** O botão cheio do convite, nas telas que só existem no plano de cima. */
export function PlanCta({
  to,
  note = (end) => `Sem cartão até ${end}`
}: {
  to: 'pro' | 'elite'
  /** A linha de baixo, só no teste, com o fim dele por extenso. */
  note?: (end: string) => string
}) {
  const palette = usePalette()
  const plan = usePlanTrial(to)
  return (
    <View style={{ gap: 12 }}>
      <PillButton
        label={
          !plan.trial
            ? 'Ver planos'
            : plan.pending
              ? 'Trocando…'
              : `Testar o ${plan.name} grátis`
        }
        busy={plan.pending || plan.done}
        onPress={plan.act}
      />
      {plan.end ? (
        <Text
          style={[
            text(13, 'Regular', 1.4),
            { color: palette.muted, textAlign: 'center' }
          ]}
        >
          {note(
            plan.end.toLocaleDateString('pt-BR', {
              day: 'numeric',
              month: 'long',
              timeZone: 'America/Sao_Paulo'
            })
          )}
        </Text>
      ) : null}
    </View>
  )
}

/**
 * O convite no ponto do bloqueio (decisão do dono, 11/11/2026; desenho de
 * 17/12, o do paywall): a medalha do plano, uma frase e a ficha. Nunca
 * bloqueia: o dono testa o plano que quiser. Com `dismiss`, o X guarda o
 * convite por 3 dias (só onde a tela funciona sem ele). Com `bare`, vai dentro
 * de um card que já existe.
 */
export function PlanNudge({
  to,
  title,
  body,
  dismiss,
  bare
}: {
  to: 'pro' | 'elite'
  title: string
  body: string
  bare?: boolean
  /** Chave do X; sem ela, o convite não tem X. */
  dismiss?: string
}) {
  const palette = usePalette()
  const hidden = useNudgeDismissed(dismiss)
  const press = usePressScale(0.96)
  const { name, trial, pending, done, act } = usePlanTrial(to)
  if (dismiss && hidden.dismissed !== false) return null
  const label = trial ? (pending ? 'Trocando…' : 'Testar') : 'Ver planos'
  return (
    <View>
      {bare ? null : <HardShadow color={palette.drop} offset={3} radius={20} />}
      <View
        accessibilityRole="summary"
        style={[
          nudgeStyles.box,
          bare ? { paddingHorizontal: 0 } : { backgroundColor: palette.card }
        ]}
      >
        <PlanMedal plan={to} size={46} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[text(15.5, 'Bold', 1.25), { color: palette.ink }]}>
            {done ? `Agora você está testando o ${name}` : title}
          </Text>
          <Text
            style={[
              text(13.5, 'Regular', 1.35),
              { color: palette.muted, marginTop: 2 }
            ]}
          >
            {done ? 'A data do fim do teste não mudou.' : body}
          </Text>
        </View>
        {done ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              trial ? `Testar o ${name} grátis` : 'Ver planos'
            }
            accessibilityState={{ disabled: pending }}
            disabled={pending}
            onPressIn={press.onPressIn}
            onPressOut={press.onPressOut}
            onPress={act}
          >
            <Animated.View style={press.style}>
              <HardShadow color={INK} offset={3} radius={20} />
              <View style={nudgeStyles.chip}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={DISPLAY_FONT_SCALE}
                  style={[text(15, 'Bold', 1.2), { color: INK }]}
                >
                  {label}
                </Text>
              </View>
            </Animated.View>
          </Pressable>
        )}
        {dismiss && !done ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Agora não (volta em ${DISMISS_DAYS} dias)`}
            hitSlop={8}
            onPress={() => {
              haptic.light()
              hidden.dismiss()
            }}
            style={nudgeStyles.close}
          >
            <Icon name="close" size={14} color={palette.muted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

const nudgeStyles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    paddingVertical: 12,
    paddingLeft: 10,
    paddingRight: 12
  },
  chip: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: ACID,
    alignItems: 'center',
    justifyContent: 'center'
  },
  close: {
    alignSelf: 'flex-start',
    width: 28,
    height: 28,
    marginTop: -6,
    marginRight: -6,
    marginLeft: -6,
    alignItems: 'center',
    justifyContent: 'center'
  }
})

/** O relógio da tela, de minuto em minuto (estado do jogo e "hoje"). */
export function useMinuteNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}
