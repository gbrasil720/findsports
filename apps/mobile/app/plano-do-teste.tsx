import {
  readRoutine,
  recommendPlan
} from '@findsports_oficial/api/lib/pub-routine'
import { useMutation } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { BarState } from '@/components/bar-owner'
import { useColumn } from '@/components/layout'
import { haptic } from '@/components/motion'
import { PlanOffer } from '@/components/plan-offer'
import { usePalette } from '@/components/theme'
import {
  alertFailure,
  BackButton,
  PillButton,
  Text,
  text,
  useStatusBar
} from '@/components/ui'
import { dayMonth } from '@/lib/bar-owner'
import { useSafeAreaInsets } from '@/lib/insets'
import { PLAN_NAMES, type Plan, useOwnerBar, usePlanPrices } from '@/lib/owner'
import { queryClient, trpc } from '@/lib/trpc'

/*
 * Escolha seu plano do teste (rodada 10, tela 6; desenho de 17/12, o do
 * paywall): 90 dias grátis em qualquer um, trocando quando quiser. O indicado
 * pela rotina já vem marcado. Escolher é `pub.changeTrialPlan` (WEB-358): o app
 * só vende quando o teste acaba. Aberta por "Trocar o plano do teste"
 * (`?atual=`), começa no plano de hoje e volta para lá.
 */

export default function PlanoDoTeste() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const column = useColumn(600)
  const palette = usePalette()
  useStatusBar(palette.dark ? 'light' : 'dark')
  const { indicado, atual } = useLocalSearchParams<{
    indicado?: Plan
    atual?: Plan
  }>()
  const current = atual && PLAN_NAMES[atual] ? atual : null
  // O indicado: o que a rotina acabou de mandar, senão o da rotina gravada
  // no bar (tela aberta pelo plano), senão o Elite.
  const owner = useOwnerBar()
  const price = usePlanPrices()
  const routine = readRoutine(owner.bar?.routine)
  const recommended: Plan =
    indicado && PLAN_NAMES[indicado]
      ? indicado
      : routine
        ? recommendPlan(routine).plan
        : 'elite'
  // O indicado chega com o bar: até a pessoa escolher, vale ele.
  const [picked, setChosen] = useState<Plan | null>(null)
  const chosen = picked ?? current ?? recommended
  const sub = owner.bar?.subscription
  // O plano do teste agora: pode ter mudado no site com a tela aberta.
  const running = current && (sub?.plan ?? current)
  const end = sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : null
  const change = useMutation(
    trpc.pub.changeTrialPlan.mutationOptions({
      onError: alertFailure('Não deu para trocar o plano do teste'),
      onSuccess: () => {
        haptic.success()
        queryClient.invalidateQueries()
      }
    })
  )

  const until = end
    ? end.toLocaleDateString('pt-BR', {
        day: 'numeric',
        month: 'long',
        timeZone: 'America/Sao_Paulo'
      })
    : null
  const name = PLAN_NAMES[chosen]
  const cost = price(chosen)

  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 8,
          paddingBottom: insets.bottom + 12,
          ...column(20)
        }}
      >
        <View style={{ flexGrow: 1 }}>
          <View style={styles.top}>
            <BackButton
              icon="close"
              onPress={() =>
                current ? router.back() : router.replace('/casa')
              }
            />
            <Text style={[styles.mono, { color: palette.muted }]}>
              {`TESTE${end ? ` · ATÉ ${dayMonth(end).toUpperCase()}` : ''}`}
            </Text>
          </View>
          {/* O indicado e o fim do teste vêm com o bar. */}
          {!owner.bar ? (
            <View style={{ flexGrow: 1, marginTop: 14 }}>
              <BarState owner={owner} />
            </View>
          ) : (
            <>
              <PlanOffer
                barName={owner.bar.name}
                title={[
                  `Teste o ${name}`,
                  until ? `grátis até ${until}` : 'grátis por 90 dias'
                ]}
                plan={chosen}
                indicated={recommended}
                onPick={setChosen}
              />
              <View style={{ marginTop: 18 }}>
                <PillButton
                  label={
                    change.isPending
                      ? 'Trocando…'
                      : chosen === running
                        ? `Continuar no ${name}`
                        : `Testar o ${name}`
                  }
                  busy={change.isPending}
                  onPress={() =>
                    chosen === running
                      ? router.back()
                      : change.mutate(
                          { plan: chosen },
                          {
                            // Aqui, e não no hook: tela já fechada não navega.
                            onSuccess: () =>
                              current
                                ? router.back()
                                : router.replace('/perfil-completo')
                          }
                        )
                  }
                />
              </View>
              <Text style={[styles.fine, { color: palette.muted }]}>
                {`Sem cartão. Troque quando quiser durante o teste.\nDepois, ${cost.list ? 'preço de fundador: ' : ''}R$ ${cost.now} por mês.`}
              </Text>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 44
  },
  mono: {
    fontFamily: 'GeistMono-SemiBold',
    fontSize: 12.5,
    letterSpacing: 1.1
  },
  fine: {
    ...text(13, 'Regular', 1.5),
    textAlign: 'center',
    marginTop: 14
  }
})
