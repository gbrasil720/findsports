import type { ReactNode } from 'react'
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native'
import { useOnline } from '@/components/offline-banner'
import { usePalette } from '@/components/theme'
import { ErrorState, Text, text } from '@/components/ui'

/*
 * As peças de estado da rodada 7 (tela 5), para cada tela não inventar a
 * sua. Carregando mostra a forma do que vem, parada: blocos no desenho do
 * cartão, sem brilho correndo (aparece por menos de um segundo, e o brilho
 * chama atenção para a espera). Vazio diz o que existe e o próximo passo.
 */

/** Cartões parados na forma do que vem (`.sk`): foto e três linhas. */
export function Skeleton({
  count = 2,
  style
}: {
  count?: number
  style?: StyleProp<ViewStyle>
}) {
  const palette = usePalette()
  const online = useOnline()
  // Sem rede a consulta nem sai: o esqueleto diria "já vem" para sempre. Quem
  // tenta de novo é a faixa "Sem internet", por isso sem botão aqui.
  if (!online)
    return (
      <ErrorState
        title="Não deu para carregar."
        error={null}
        onRetry={() => {}}
        style={style}
      />
    )
  return (
    <View
      style={[{ gap: 10, marginTop: 8 }, style]}
      accessible
      accessibilityLabel="Carregando"
    >
      {Array.from({ length: count }, (_, n) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: blocos iguais e fixos
          key={n}
          style={[
            styles.card,
            { backgroundColor: palette.card, shadowColor: palette.drop }
          ]}
        >
          <View style={[styles.photo, { backgroundColor: palette.mark }]} />
          <View style={styles.lines}>
            {['70%', '45%', '30%'].map((width) => (
              <View
                key={width}
                style={[
                  styles.line,
                  {
                    width: width as `${number}%`,
                    backgroundColor: palette.mark
                  }
                ]}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  )
}

/** Uma consulta do React Query, no que as peças abaixo leem dela. */
type Loading = {
  isLoadingError: boolean
  isPending?: boolean
  isPaused?: boolean
  error: unknown
  refetch: () => unknown
}

/**
 * Não há dado nem vai haver agora: a leitura falhou ou, sem rede, nem saiu.
 * Releitura que falha com o dado na mão não conta.
 */
export const isLost = (query: Omit<Loading, 'error' | 'refetch'>) =>
  query.isLoadingError || Boolean(query.isPending && query.isPaused)

const lost = (queries: Loading[]) => {
  const failed = queries.filter(isLost)
  return {
    error: failed[0]?.error,
    any: failed.length > 0,
    retry: () => failed.map((query) => query.refetch())
  }
}

/**
 * No lugar do conteúdo que ainda não veio: o esqueleto enquanto carrega, o
 * erro com a nova tentativa se falhou. Antes da resposta a tela não mostra
 * zero, padrão, "sem …" nem convite de plano: a pessoa leria como verdade.
 */
export function Waiting({
  queries,
  title,
  count
}: {
  queries: Loading[]
  /** O do erro: "Não deu para abrir o seu bar." */
  title: string
  /** Cartões do esqueleto. */
  count?: number
}) {
  // Sem rede a consulta nem sai: é falha também.
  const online = useOnline()
  const failed = lost(queries)
  if (!failed.any && online) return <Skeleton count={count} />
  return (
    <ErrorState
      title={title}
      error={failed.error}
      onRetry={failed.retry}
      // Com a tela só para ele, fica no meio.
      style={{ marginVertical: 'auto' }}
    />
  )
}

/** A parte que não veio, com o resto da tela de pé (26c). Sem falha, nada. */
export function LoadFailed({
  queries,
  bare,
  style
}: {
  queries: Loading[]
  /** Dentro de um cartão: o aviso sem outro cartão em volta. */
  bare?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const failed = lost(queries)
  if (!failed.any) return null
  return (
    <ErrorState
      kind="block"
      error={failed.error}
      onRetry={failed.retry}
      style={[bare && styles.bare, style]}
    />
  )
}

/**
 * Vazio com próximo passo (`.em7`): o título em Anton, a frase do que existe
 * e o botão que leva adiante. `dark` é o da primeira vez, em tinta.
 */
export function EmptyCard({
  title,
  line,
  action,
  dark
}: {
  title: string
  line: string
  action?: ReactNode
  dark?: boolean
}) {
  const palette = usePalette()
  return (
    <View
      style={[
        styles.empty,
        dark
          ? { backgroundColor: palette.dark ? '#1f1f1a' : '#1c1c18' }
          : { backgroundColor: palette.card, shadowColor: palette.drop }
      ]}
    >
      <Text style={[styles.title, { color: dark ? '#f1eee6' : palette.ink }]}>
        {title}
      </Text>
      <Text
        style={[
          text(14.5, 'Regular', 1.45),
          { color: dark ? '#aaa9a4' : palette.muted }
        ]}
      >
        {line}
      </Text>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  bare: { padding: 0, backgroundColor: 'transparent', shadowOpacity: 0 },
  card: {
    flexDirection: 'row',
    gap: 14,
    padding: 14,
    borderRadius: 22,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  photo: { width: 94, height: 94, borderRadius: 14 },
  lines: { flex: 1, gap: 8, paddingTop: 10 },
  line: { height: 12, borderRadius: 6 },
  empty: {
    borderRadius: 22,
    padding: 18,
    gap: 8,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 4 }
  },
  // Anton 26: margem negativa no lugar do entrelinha curto.
  title: {
    fontFamily: 'Anton',
    fontSize: 26,
    textTransform: 'uppercase',
    marginVertical: -6.3
  },
  action: { alignItems: 'flex-start', marginTop: 6 }
})
