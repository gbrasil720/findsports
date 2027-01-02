import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Redirect, useRouter } from 'expo-router'
import { useDeferredValue, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View
} from 'react-native'
import { GroupLabel, LineList } from '@/components/game-line'
import { useColumn } from '@/components/layout'
import { Segmented } from '@/components/segmented'
import { roleLabel, SkinAvatar, settled } from '@/components/skin'
import { usePalette } from '@/components/theme'
import {
  ACID,
  ErrorState,
  Icon,
  PillButton,
  Text,
  TextInput,
  text,
  useStatusBar
} from '@/components/ui'
import { authClient } from '@/lib/auth-client'
import { useSafeAreaInsets } from '@/lib/insets'
import { enterSkin } from '@/lib/skin'
import { trpc } from '@/lib/trpc'

const FILTERS = [
  { key: 'all', label: 'Todos' },
  { key: 'fan', label: 'Torcedores' },
  { key: 'pub', label: 'Bares' }
] as const

type Account = {
  id: string
  name: string
  email: string
  role: string | null
  banned: boolean | null
}

/**
 * Entrar na pele (só admin): as contas em que se entrou por último, as mais
 * novas e a busca. Um toque entra, em "Só olhar"; quem leva à tela inicial da
 * conta é o `Skin` da raiz, quando a sessão nova chega.
 */
export default function EnterSkin() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  const palette = usePalette()
  useStatusBar('auto')
  const session = authClient.useSession()
  const me = session.data?.user
  const ready = me?.role === 'admin' && !!me.twoFactorEnabled
  const [query, setQuery] = useState('')
  const search = useDeferredValue(query.trim())
  const [filter, setFilter] = useState<'all' | 'fan' | 'pub'>('all')
  const [entering, setEntering] = useState<string | null>(null)

  const accounts = useQuery({
    ...trpc.adminUsers.list.queryOptions({
      search: search || undefined,
      filter: filter === 'all' ? undefined : filter
    }),
    enabled: ready,
    placeholderData: keepPreviousData
  })
  const recent = useQuery({
    ...trpc.adminUsers.impersonated.queryOptions(),
    enabled: ready
  })
  const last = search
    ? []
    : (recent.data ?? []).filter(
        (account) => filter === 'all' || account.role === filter
      )
  const people = accounts.data?.users.filter(
    (account) => !last.some((other) => other.id === account.id)
  )
  const matched = accounts.data?.matched ?? 0

  const enter = async (account: Account) => {
    setEntering(account.id)
    settled('Não foi possível entrar', await enterSkin(account))
    setEntering(null)
  }
  const list = (items: Account[]) => (
    <LineList>
      <View>
        {items.map((account, index) => (
          <Row
            key={account.id}
            account={account}
            first={index === 0}
            entering={entering === account.id}
            // Uma entrada por vez.
            locked={entering !== null}
            onPress={() => enter(account)}
          />
        ))}
      </View>
    </LineList>
  )

  // Já na pele de alguém, a troca de conta leva embora daqui (`Skin`).
  if (me && me.role !== 'admin' && !session.data?.session.impersonatedBy)
    return <Redirect href="/" />
  return (
    <View style={{ flex: 1, backgroundColor: palette.bg }}>
      <View style={[styles.top, column(16), { paddingTop: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar"
          hitSlop={8}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/')
          }
          style={({ pressed }) => [
            styles.round,
            { backgroundColor: palette.card, shadowColor: palette.drop },
            pressed && { transform: [{ scale: 0.95 }] }
          ]}
        >
          <Icon name="close" size={18} color={palette.ink} />
        </Pressable>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: palette.ink }]}
        >
          Entrar na pele
        </Text>
      </View>

      {me && !ready ? (
        me.role === 'admin' ? (
          <View style={[styles.body, column(16), { gap: 20 }]}>
            <Text style={[text(16, 'Regular', 1.45), { color: palette.ink }]}>
              Para entrar na conta de alguém, ligue a verificação em duas etapas
              na sua.
            </Text>
            <PillButton
              label="Ligar duas etapas"
              onPress={() => router.push('/duas-etapas')}
            />
          </View>
        ) : null
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[
            styles.body,
            column(16),
            { paddingBottom: insets.bottom + 32 }
          ]}
        >
          <View
            style={[
              styles.field,
              { backgroundColor: palette.card, shadowColor: palette.drop }
            ]}
          >
            <Icon name="search" size={20} color={palette.ink} />
            <TextInput
              accessibilityLabel="Buscar conta"
              autoCapitalize="none"
              autoCorrect={false}
              value={query}
              onChangeText={setQuery}
              placeholder="Nome ou e-mail"
              placeholderTextColor={palette.muted}
              returnKeyType="search"
              selectionColor={palette.dark ? ACID : '#5b6d0c'}
              style={[
                text(16, 'Regular', 1.2),
                { flex: 1, height: 48, color: palette.ink }
              ]}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Apagar"
                hitSlop={14}
                onPress={() => setQuery('')}
              >
                <Icon name="close" size={16} color={palette.ink} />
              </Pressable>
            ) : null}
          </View>
          <Segmented items={[...FILTERS]} value={filter} onChange={setFilter} />

          {last.length ? (
            <View style={styles.group}>
              <GroupLabel>Últimas que você abriu</GroupLabel>
              {list(last)}
            </View>
          ) : null}

          {people ? (
            people.length ? (
              <View style={styles.group}>
                <GroupLabel>
                  {search
                    ? `${matched.toLocaleString('pt-BR')} ${matched === 1 ? 'conta' : 'contas'}`
                    : 'Contas mais novas'}
                </GroupLabel>
                {list(people)}
              </View>
            ) : search ? (
              <Text
                style={[text(14, 'Regular', 1.45), { color: palette.muted }]}
              >
                Nenhuma conta com “{search}”.
              </Text>
            ) : null
          ) : accounts.isError ? (
            <ErrorState
              title="As contas não carregaram"
              error={accounts.error}
              onRetry={accounts.refetch}
              retrying={accounts.isFetching}
            />
          ) : (
            <ActivityIndicator color={palette.ink} style={{ marginTop: 16 }} />
          )}
        </ScrollView>
      )}
    </View>
  )
}

function Row({
  account,
  first,
  entering,
  locked,
  onPress
}: {
  account: Account
  first: boolean
  entering: boolean
  locked: boolean
  onPress: () => void
}) {
  const palette = usePalette()
  const refused = account.banned
    ? 'Banida, não dá para entrar'
    : account.role === 'admin'
      ? 'Outro admin, não dá para entrar'
      : null
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!refused, busy: entering }}
      disabled={!!refused || locked}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        !first && { borderTopWidth: 1, borderTopColor: palette.line },
        pressed && { opacity: 0.7 }
      ]}
    >
      <View style={refused ? { opacity: 0.5 } : null}>
        <SkinAvatar name={account.name} role={account.role} size={44} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text
          style={[
            text(15.5, 'Bold', 1.25),
            { color: palette.ink },
            refused ? { opacity: 0.5 } : null
          ]}
        >
          {account.name}
        </Text>
        <Text
          numberOfLines={refused ? 2 : 1}
          style={[text(13, 'Regular', 1.3), { color: palette.muted }]}
        >
          {refused ?? account.email}
        </Text>
      </View>
      {entering ? (
        <Text style={[text(13.5, 'Bold', 1.2), { color: palette.ink }]}>
          Entrando…
        </Text>
      ) : (
        <Text style={[styles.tag, { color: palette.muted }]}>
          {roleLabel(account.role)}
        </Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingBottom: 14
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  },
  // Anton 31: margem negativa no lugar do entrelinha curto.
  title: {
    fontFamily: 'Anton',
    fontSize: 31,
    textTransform: 'uppercase',
    marginVertical: -7.5,
    flexShrink: 1
  },
  body: { paddingTop: 4, gap: 14 },
  field: {
    height: 52,
    borderRadius: 26,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 },
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18
  },
  group: { gap: 8 },
  row: {
    minHeight: 66,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12
  },
  tag: { fontFamily: 'GeistMono-SemiBold', fontSize: 11.5 }
})
