import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type Href, useRouter } from 'expo-router'
import { type ReactNode, useDeferredValue, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View
} from 'react-native'
import {
  AddButton,
  PersonRow,
  personLine,
  type Relation,
  useFriendActions
} from '@/components/friends'
import { DashedNote, shareInvite } from '@/components/friends-empty'
import { GroupLabel, LineList } from '@/components/game-line'
import { useColumn } from '@/components/layout'
import { LoadFailed } from '@/components/states'
import { usePalette } from '@/components/theme'
import {
  ACID,
  Icon,
  INK,
  PAPER,
  PillButton,
  Text,
  TextInput,
  text,
  useStatusBar
} from '@/components/ui'
import { useSafeAreaInsets } from '@/lib/insets'
import { trpc } from '@/lib/trpc'

/**
 * Buscar amigos (rodada 6, tela 4b): o trecho digitado marcado em acid e cada
 * pessoa com o que ajuda a reconhecer (@, amigos em comum, bairro). O botão
 * diz o estado (Adicionar, Pedido enviado, Amigos) e a linha fica no lugar.
 * Abaixo, "Perto de você" (a mesma cidade) e "Amigos de amigos", as únicas
 * sugestões. Sem nada digitado, Meu código e Contatos vêm grandes no topo,
 * com o convite logo abaixo. Quem escolheu "Ninguém" em "quem
 * pode te adicionar" não aparece em busca nenhuma.
 */
export default function FriendSearch() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const column = useColumn()
  const palette = usePalette()
  useStatusBar('auto')
  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query.trim())
  const typing = deferred.replace(/^@/, '').length >= 2
  const results = useQuery({
    ...trpc.friends.search.queryOptions({ query: deferred, scope: 'all' }),
    enabled: typing,
    placeholderData: keepPreviousData
  })
  const near = useQuery(
    trpc.friends.search.queryOptions({ query: '', scope: 'near' })
  )
  const overview = useQuery(trpc.friends.overview.queryOptions())
  const city = useQuery(trpc.pubs.getMyCity.queryOptions())
  const actions = useFriendActions()
  // "Amigos de amigos" não volta da consulta com a relação: guardamos a
  // resposta do servidor para a linha trocar o botão e não pedir de novo.
  const [kept, setKept] = useState<Record<string, Relation>>({})
  const me = useQuery(trpc.friends.me.queryOptions())
  const code = me.data?.friendCode
  const people = typing ? (results.data ?? []) : []
  const open = (id: string) => router.push(`/amigo/${id}` as Href)

  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <View style={[styles.top, column(16), { paddingTop: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fechar"
          hitSlop={8}
          onPress={() => router.back()}
          style={[
            styles.round,
            { backgroundColor: palette.card, shadowColor: palette.drop }
          ]}
        >
          <Icon name="close" size={18} color={palette.ink} />
        </Pressable>
        <Text style={[styles.title, { color: palette.ink }]}>
          Adicionar amigos
        </Text>
      </View>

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
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            value={query}
            onChangeText={setQuery}
            placeholder="Nome ou @usuário"
            placeholderTextColor={palette.muted}
            returnKeyType="search"
            selectionColor={palette.dark ? ACID : '#5b6d0c'}
            style={[
              text(16, 'Regular', 1.2),
              styles.input,
              { color: palette.ink }
            ]}
          />
          {query ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Apagar"
              hitSlop={8}
              onPress={() => setQuery('')}
            >
              <Icon name="close" size={16} color={palette.ink} />
            </Pressable>
          ) : null}
        </View>

        {typing && results.isPending ? (
          <ActivityIndicator color={palette.ink} style={{ marginTop: 16 }} />
        ) : typing && !results.data ? (
          <LoadFailed queries={[results]} />
        ) : typing && people.length === 0 ? (
          <Text style={[text(14, 'Regular', 1.45), { color: palette.muted }]}>
            Ninguém com “{deferred}”.
          </Text>
        ) : people.length ? (
          <People>
            {people.map((person, index) => (
              <PersonRow
                key={person.id}
                id={person.id}
                name={person.name}
                image={person.image}
                sub={personLine(person)}
                highlight={deferred.replace(/^@/, '')}
                size={40}
                first={index === 0}
                onPress={() => open(person.id)}
                right={
                  <AddButton
                    relation={person.relation}
                    busy={actions.busyFor(person.id)}
                    onPress={() =>
                      actions.act(person.id, person.relation, 'search')
                    }
                  />
                }
              />
            ))}
          </People>
        ) : null}

        {typing ? null : (
          <>
            {/* Os jeitos de achar, grandes, e o convite (opção A dos vazios). */}
            <View style={styles.shortcuts}>
              <Shortcut
                dark
                icon="qr"
                title="Meu código"
                sub="Mostrar ou ler QR"
                onPress={() => router.push('/meu-codigo')}
              />
              <Shortcut
                icon="people"
                title="Contatos"
                sub="Quem já está aqui"
                onPress={() => router.push('/contatos')}
              />
            </View>
            <PillButton
              label={code ? `Mandar convite · ${code}` : 'Mandar convite'}
              leading="share"
              disabled={!code}
              onPress={() => code && shareInvite(code)}
            />
            <LoadFailed queries={[me, near, overview]} />
          </>
        )}

        {near.data?.length ? (
          <>
            <GroupLabel>
              {`Perto de você${city.data?.name ? ` · ${city.data.name}` : ''}`}
            </GroupLabel>
            <People>
              {near.data.map((person, index) => (
                <PersonRow
                  key={person.id}
                  id={person.id}
                  name={person.name}
                  image={person.image}
                  sub={personLine(person)}
                  size={40}
                  first={index === 0}
                  onPress={() => open(person.id)}
                  right={
                    <AddButton
                      relation={person.relation}
                      busy={actions.busyFor(person.id)}
                      onPress={() =>
                        actions.act(person.id, person.relation, 'search')
                      }
                    />
                  }
                />
              ))}
            </People>
          </>
        ) : null}

        {!typing &&
        near.data?.length === 0 &&
        overview.data?.suggestions.length === 0 ? (
          <>
            <GroupLabel>
              {`Perto de você${city.data?.name ? ` · ${city.data.name}` : ''}`}
            </GroupLabel>
            <DashedNote>
              Ninguém da sua cidade apareceu ainda. Quando amigos dos seus
              amigos entrarem, eles aparecem aqui como sugestão.
            </DashedNote>
          </>
        ) : null}

        {overview.data?.suggestions.length ? (
          <>
            <GroupLabel>Amigos de amigos</GroupLabel>
            <People>
              {overview.data.suggestions.slice(0, 5).map((person, index) => (
                <PersonRow
                  key={person.id}
                  id={person.id}
                  name={person.name}
                  image={person.image}
                  sub={`${person.mutual} ${person.mutual === 1 ? 'amigo' : 'amigos'} em comum`}
                  size={40}
                  first={index === 0}
                  onPress={() => open(person.id)}
                  right={
                    <AddButton
                      relation={kept[person.id] ?? 'none'}
                      busy={actions.busyFor(person.id)}
                      onPress={() =>
                        actions.act(
                          person.id,
                          kept[person.id] ?? 'none',
                          'suggestion',
                          (next) =>
                            setKept((all) => ({ ...all, [person.id]: next }))
                        )
                      }
                    />
                  }
                />
              ))}
            </People>
          </>
        ) : null}
      </ScrollView>
    </View>
  )
}

/** O cartão das linhas. */
function People({ children }: { children: ReactNode }) {
  return (
    <LineList>
      <View>{children}</View>
    </LineList>
  )
}

function Shortcut({
  icon,
  title,
  sub,
  dark,
  onPress
}: {
  icon: 'qr' | 'people'
  title: string
  sub: string
  dark?: boolean
  onPress: () => void
}) {
  const palette = usePalette()
  const fg = dark ? PAPER : palette.ink
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.shortcut,
        dark
          ? { backgroundColor: INK, shadowColor: '#000' }
          : { backgroundColor: palette.card, shadowColor: palette.drop },
        pressed && { opacity: 0.8 }
      ]}
    >
      <Icon name={icon} size={32} color={dark ? ACID : palette.ink} />
      <View>
        <Text style={[text(16, 'Bold', 1.25), { color: fg }]}>{title}</Text>
        <Text
          style={[
            text(12.5, 'Regular', 1.3),
            { color: dark ? '#aaa9a4' : palette.muted }
          ]}
        >
          {sub}
        </Text>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 12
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
  // Anton 28: margem negativa no lugar do entrelinha curto.
  title: {
    fontFamily: 'Anton',
    fontSize: 28,
    textTransform: 'uppercase',
    marginVertical: -6.8
  },
  field: {
    height: 52,
    borderRadius: 26,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 },
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16
  },
  input: { flex: 1, height: 48 },
  body: { gap: 16, paddingTop: 4 },
  shortcuts: { flexDirection: 'row', gap: 12 },
  shortcut: {
    flex: 1,
    minHeight: 140,
    justifyContent: 'space-between',
    padding: 16,
    borderRadius: 20,
    shadowOpacity: 1,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 3 }
  }
})
