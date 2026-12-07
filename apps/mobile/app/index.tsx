import { useQuery } from '@tanstack/react-query'
import { Link, Redirect, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Alert, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { usePalette } from '@/components/theme'
import {
  authErrorMessage,
  BG,
  ErrorState,
  Text,
  useStatusBar
} from '@/components/ui'
import { useAccountKind } from '@/lib/account'
import { appRole } from '@/lib/account-role'
import { settleAuth } from '@/lib/auth-attempt'
import {
  authClient,
  hasStoredSession,
  useAccountWithoutData
} from '@/lib/auth-client'
import { firstOpenSeen } from '@/lib/first-open'
import { readTodayCode } from '@/lib/maintenance'
import { trpc } from '@/lib/trpc'

// Tela de partida do app: prova que as duas pontas estão ligadas — a API
// (tRPC, pelo web) e a sessão (better-auth). As telas de verdade entram no
// lugar desta.
export default function Home() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const session = authClient.useSession()
  // Conta no aparelho sem resposta do servidor (WEB-538): nem visitante nem
  // tela de conta, o "Sinal caiu" até a sessão chegar.
  const offline = useAccountWithoutData()
  // O papel da última sessão boa: o bar não tem favoritos nem código.
  const fanNote = useAccountKind() === 'fan'
  const palette = usePalette()
  useStatusBar(offline && !palette.dark ? 'dark' : 'light')
  const api = useQuery(trpc.appConfig.getPublic.queryOptions())
  const [seen, setSeen] = useState<boolean>()
  useEffect(() => {
    firstOpenSeen().then(setSeen)
  }, [])

  // Com a sessão guardada no aparelho, a primeira leitura pode voltar vazia
  // (o app recarregado pelo Metro abria "O jogo de hoje" sem conta): relê uma
  // vez antes de tratar como visitante.
  const stored = hasStoredSession()
  const empty = !session.isPending && !session.isRefetching && !session.data
  // Com a sessão guardada, relê até três vezes (0,4 s, 0,8 s, 1,2 s) antes de
  // tratar como visitante: no recarregar do Metro o cliente ainda não leu o
  // cookie e a primeira releitura também volta vazia.
  const [tries, setTries] = useState(0)
  const retried = tries >= 3
  const { refetch } = session
  useEffect(() => {
    if (!empty || !stored || retried || offline) return
    const timer = setTimeout(
      () => Promise.resolve(refetch()).finally(() => setTries((n) => n + 1)),
      400 * (tries + 1)
    )
    return () => clearTimeout(timer)
  }, [empty, stored, retried, offline, tries, refetch])

  if (offline) {
    // O código de hoje fica no aparelho e é apagado ao sair da conta: sem o
    // id da pessoa, o guardado é o desta conta.
    const saved = readTodayCode(undefined)
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: BG,
          paddingTop: insets.top + 24,
          paddingHorizontal: 22
        }}
      >
        <ErrorState
          kind="signal"
          title="Sua conta continua aqui."
          fanNote={fanNote}
          ghosts={false}
          error={session.error}
          onRetry={() => refetch()}
          retrying={session.isRefetching}
          onCode={
            saved && fanNote
              ? () =>
                  router.push({
                    pathname: '/codigo/[eventId]',
                    params: { eventId: saved.eventId }
                  })
              : undefined
          }
        />
      </View>
    )
  }

  // Sem sessão, o app abre aberto (rodada 1 do redesign): O jogo de hoje na
  // primeira vez, depois o Explorar. Só sem sessão de fato: logo depois de
  // entrar (ou de confirmar o e-mail), a sessão nova ainda está sendo
  // buscada e `data` vem vazio por um instante.
  if (empty) {
    if (seen === undefined || (stored && !retried)) return null
    return <Redirect href={seen ? '/explore' : '/hoje'} />
  }
  // Relendo: nada na tela até a resposta.
  if (!session.data && stored) return null
  // Torcedor que ainda não escolheu esportes e distância faz o onboarding.
  const user = session.data?.user
  const role = appRole(user?.role)
  if (role === 'fan' && !user?.onboardingCompleted)
    return <Redirect href="/onboarding" />
  // Com o onboarding feito, o torcedor começa no Explorar. O bar continua
  // nesta tela até o app ter o painel do dono (seções 16 e 17).
  if (role === 'fan') return <Redirect href="/explore" />
  // O dono do bar sem bar ainda faz o cadastro (rodada 10, tela 6); com o
  // bar no ar, começa em Hoje na casa.
  if (user?.role === 'pub' && !user.onboardingCompleted)
    return <Redirect href="/cadastro-bar" />
  if (user?.role === 'pub') return <Redirect href="/casa" />

  const apiStatus = api.isPending
    ? 'Conectando à API…'
    : api.isError
      ? 'Sem conexão com a API'
      : 'API conectada'

  return (
    <View
      className="flex-1 bg-ink px-6"
      style={{ paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }}
    >
      <Text className="font-bold text-5xl text-paper">
        ONSIDE<Text className="text-live-on-ink">.</Text>
      </Text>
      <Text className="mt-3 text-lg text-muted-on-ink">
        Onde vai passar o jogo?
      </Text>

      <View className="mt-10 gap-2">
        <Text className={api.isError ? 'text-live-on-ink' : 'text-acid'}>
          {apiStatus}
        </Text>
        <Text className="text-paper">
          {session.data
            ? `Sessão de ${session.data.user.name}`
            : 'Você não entrou'}
        </Text>
      </View>

      <View className="mt-auto">
        {session.data ? (
          <Pressable
            accessibilityRole="button"
            className="items-center border-2 border-paper px-5 py-4"
            onPress={async () => {
              // Sem rede o cliente lança: avisa como Configurações › Sair.
              const result = await settleAuth(authClient.signOut())
              if (result.error)
                Alert.alert(
                  'Não foi possível sair',
                  authErrorMessage(result.error, 'Tente de novo.')
                )
            }}
          >
            <Text className="font-bold text-paper">Sair</Text>
          </Pressable>
        ) : (
          <Link href="/sign-in" asChild>
            <Pressable
              accessibilityRole="button"
              className="items-center bg-acid px-5 py-4"
            >
              <Text className="font-bold text-ink">Entrar</Text>
            </Pressable>
          </Link>
        )}
      </View>
    </View>
  )
}
