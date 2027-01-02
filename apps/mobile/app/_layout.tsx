import '@/global.css'
// Ouve os links desde a abertura (ver `lib/latest-url.ts`).
import '@/lib/latest-url'
import { QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  usePathname
} from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useMemo,
  useState
} from 'react'
import { Platform } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
  useAnimatedStyle,
  useSharedValue
} from 'react-native-reanimated'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ActionDone } from '@/components/action-done'
import { DevTab } from '@/components/dev-tab'
import { ExploreStateProvider } from '@/components/explore-state'
import {
  useLayout,
  usePortraitLock,
  useWindowBackground
} from '@/components/layout'
import { MaintenanceGate } from '@/components/maintenance'
import { OfflineBanner } from '@/components/offline-banner'
import { Skin } from '@/components/skin'
import { Splash, SplashDone } from '@/components/splash'
import { INK, PaletteProvider, usePalette } from '@/components/theme'
import { useAccountSheet } from '@/components/ui'
import { useOfflineRouteGuard } from '@/lib/account'
import { PushResponder } from '@/lib/push'
import { queryClient } from '@/lib/trpc'

// A splash nativa (o ícone, `app.json`) fica até as fontes carregarem; aí a
// animada assume no mesmo quadro e a tira (`components/splash.tsx`).
SplashScreen.preventAutoHideAsync()

function OfflineRouteGuard() {
  useOfflineRouteGuard()
  return null
}

/**
 * O fundo de toda pilha nativa. Sem ele vale o claro padrão, que aparecia
 * nos cantos da tela que desliza, no escuro.
 */
function NavigationTheme({ children }: { children: ReactNode }) {
  const palette = usePalette()
  const theme = useMemo(() => {
    const base = palette.dark ? DarkTheme : DefaultTheme
    return { ...base, colors: { ...base.colors, background: palette.bg } }
  }, [palette])
  return <ThemeProvider value={theme}>{children}</ThemeProvider>
}

/**
 * A tela cheia por cima tira a raiz do app da janela (iOS), e é na raiz que a
 * área segura é medida: dobrar ou girar com ela aberta a deixava com as margens
 * e a forma de antes. Cada uma mede a própria. Só no iOS, onde a apresentação
 * não muda com a tela aberta: no Android a medalha vira cartão ao redimensionar,
 * e envolver a tela no meio do caminho a montava de novo.
 */
const ownInsets = ({
  options,
  children
}: {
  options: { presentation?: string }
  children: ReactElement
}) =>
  Platform.OS === 'ios' && options.presentation === 'fullScreenModal' ? (
    <SafeAreaProvider>{children}</SafeAreaProvider>
  ) : (
    children
  )

export default function Layout() {
  const [fontsLoaded] = useFonts({
    Anton: require('../assets/fonts/Anton-Regular.ttf'),
    'Archivo-Regular': require('../assets/fonts/Archivo-Regular.ttf'),
    'Archivo-SemiBold': require('../assets/fonts/Archivo-SemiBold.ttf'),
    'Archivo-Bold': require('../assets/fonts/Archivo-Bold.ttf'),
    'GeistMono-SemiBold': require('../assets/fonts/GeistMono-SemiBold.ttf'),
    'GeistMono-Bold': require('../assets/fonts/GeistMono-Bold.ttf')
  })
  usePortraitLock()
  useWindowBackground()
  // A busca com IA é folha no celular e tela cheia fora dele (WEB-488): no
  // iPad a folha viraria um cartão no meio da tela.
  // A apresentação não pode mudar com a tela aberta (dobrar o Fold com a busca
  // aberta derrubava o app no Android: "Sheet delegate accepts screen with
  // initialized sheet behaviour only"): só troca quando nenhuma das duas está
  // na tela.
  const { kind, nav } = useLayout()
  const pathname = usePathname()
  const open = pathname.startsWith('/busca-ia') || pathname.startsWith('/vou/')
  const [phone, setPhone] = useState(kind === 'phone')
  if (!open && phone !== (kind === 'phone')) setPhone(kind === 'phone')
  const aiSheet = phone
  // Telas curtas da conta abrem como folha no meio da tela fora do celular
  // (regra 06 da a08, WEB-491); no celular, empilhadas como sempre.
  // O `Screen` desenha a folha (centrada, ou na metade do dobrável aberto).
  const accountSheet = useAccountSheet()
    ? { presentation: 'transparentModal' as const, animation: 'fade' as const }
    : undefined
  const [splashDone, setSplashDone] = useState(false)
  const endSplash = useCallback(() => setSplashDone(true), [])
  // A primeira tela assenta enquanto a janela da splash abre.
  const appScale = useSharedValue(1)
  const appStyle = useAnimatedStyle(() => ({
    transform: [{ scale: appScale.get() }]
  }))

  if (!fontsLoaded) return null

  return (
    <QueryClientProvider client={queryClient}>
      <PaletteProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SplashDone value={splashDone}>
            <ExploreStateProvider>
              <NavigationTheme>
                <Animated.View style={[{ flex: 1 }, appStyle]}>
                  <Stack
                    screenOptions={{ headerShown: false }}
                    screenLayout={ownInsets}
                  >
                    {/* "O jogo de hoje" troca para o Explorar sem volta: é troca,
                não avanço, então fade em vez de deslizar (rodada 1). */}
                    <Stack.Screen name="hoje" options={{ animation: 'fade' }} />
                    {/* A folha de entrar (rodada 2, tela 1): por cima de onde a
                pessoa estava, que fica visível e apagada atrás. */}
                    <Stack.Screen
                      name="gostos"
                      options={{ presentation: 'modal' }}
                    />
                    <Stack.Screen
                      name="entrar"
                      options={{
                        presentation: 'formSheet',
                        // Paradas fixas: `fitToContents` subia a folha inteira com
                        // o teclado, por cima da barra de status.
                        sheetAllowedDetents: [0.86, 1],
                        sheetGrabberVisible: true
                      }}
                    />
                    <Stack.Screen
                      name="(fan)"
                      options={{ animation: 'fade' }}
                    />
                    {/* O app do dono do bar (rodada 10); validar o código abre
                    por cima de qualquer tela, como a câmera do sistema. */}
                    <Stack.Screen
                      name="(bar)"
                      options={{ animation: 'fade' }}
                    />
                    <Stack.Screen
                      name="validar-codigo"
                      options={{ presentation: 'fullScreenModal' }}
                    />
                    <Stack.Screen name="comanda" />
                    <Stack.Screen
                      name="cadastro-bar"
                      options={{ gestureEnabled: false }}
                    />
                    <Stack.Screen
                      name="jogo-no-ar"
                      options={{ gestureEnabled: false }}
                    />
                    <Stack.Screen name="completar-perfil" />
                    <Stack.Screen name="rotina" />
                    <Stack.Screen name="plano-do-teste" />
                    <Stack.Screen
                      name="perfil-completo"
                      options={{ gestureEnabled: false }}
                    />
                    <Stack.Screen
                      name="novo-jogo"
                      options={{ presentation: 'modal' }}
                    />
                    {/* "Vou assistir aqui" (3d): folha nativa do iOS, quase alta. Fundo
                transparente: é o que deixa o iOS 26 desenhar o vidro dela. */}
                    <Stack.Screen
                      name="vou/[barId]"
                      options={
                        // No iPad a folha de detent vira um cartão pequeno no
                        // meio da tela: lá ela é a folha de página, alta.
                        phone || Platform.OS !== 'ios'
                          ? {
                              // Folha sólida do sistema (rodada 3): paradas
                              // [.75, 1], sem o vidro.
                              presentation: 'formSheet',
                              sheetAllowedDetents: [0.75, 1],
                              sheetGrabberVisible: true
                            }
                          : { presentation: 'pageSheet' }
                      }
                    />
                    {/* O código no balcão cobre tudo, no escuro (3f). */}
                    <Stack.Screen
                      name="codigo/[eventId]"
                      // O ingresso é outro lugar, de tela cheia: abre por fade.
                      options={{
                        presentation: 'fullScreenModal',
                        animation: 'fade'
                      }}
                    />
                    <Stack.Screen
                      name="pos-jogo/[eventId]"
                      options={{ presentation: 'fullScreenModal' }}
                    />
                    {/* A foto do bar em tela cheia (25b), no preto. */}
                    <Stack.Screen
                      name="foto/[barId]"
                      options={{
                        presentation: 'fullScreenModal',
                        contentStyle: { backgroundColor: '#0b0b09' }
                      }}
                    />
                    {/* A medalha (2j, 2k), no escuro como a estante. No tablet,
                    o desbloqueio é um cartão sobre a estante (A06). */}
                    <Stack.Screen
                      name="conquista/[id]"
                      options={{
                        // O mesmo `medalCard` de components/medal-detail, que
                        // não entra aqui: a medalha puxa o expo-asset antes de o
                        // app subir ("Cannot find native module 'ExpoAsset'").
                        presentation:
                          (Platform.OS === 'ios' && Platform.isPad) ||
                          nav === 'rail'
                            ? 'transparentModal'
                            : 'fullScreenModal'
                      }}
                    />
                    {/* Subiu de nível (rodada 6): o momento raro, tela cheia. */}
                    <Stack.Screen
                      name="nivel"
                      options={{
                        presentation: 'fullScreenModal',
                        contentStyle: { backgroundColor: INK }
                      }}
                    />
                    {/* Todos os filtros (19d): folha alta sobre o Explorar. */}
                    <Stack.Screen
                      name="filtros"
                      options={{
                        presentation: 'formSheet',
                        // O topo a 58 pt da tela, como no desenho (rodada 5).
                        sheetAllowedDetents: [0.93],
                        sheetGrabberVisible: true,
                        sheetCornerRadius: 30
                      }}
                    />
                    {/* Busca com IA (2h): folha alta sobre o mapa, aberta pela aba IA. */}
                    <Stack.Screen
                      name="busca-ia"
                      options={
                        aiSheet
                          ? {
                              presentation: 'formSheet',
                              sheetAllowedDetents: [1],
                              sheetGrabberVisible: true,
                              sheetCornerRadius: 34,
                              contentStyle: { backgroundColor: 'transparent' }
                            }
                          : { presentation: 'fullScreenModal' }
                      }
                    />
                    {/* Busca (19a, 19b): tela cheia, sobe sem a barra de abas. */}
                    <Stack.Screen
                      name="busca"
                      options={{
                        presentation: 'fullScreenModal',
                        animation: 'fade'
                      }}
                    />
                    {/* Avisos (19c): aberto pelo sino do Explorar, com voltar. */}
                    <Stack.Screen name="avisos" />
                    {/* Configurações (11f–11i): com voltar, sem a barra de abas.
                Cidade e senha empilham por cima. */}
                    <Stack.Screen name="configuracoes" />
                    <Stack.Screen name="cidade" options={accountSheet} />
                    <Stack.Screen name="senha" options={accountSheet} />
                    <Stack.Screen name="duas-etapas" options={accountSheet} />
                    <Stack.Screen name="aparelhos" options={accountSheet} />
                    {/* Amigos (S1, na pilha do Você): busca em tela cheia como a
                do mapa; código, contatos e o perfil de amigo empilham com voltar. */}
                    <Stack.Screen
                      name="amigos-busca"
                      options={{
                        presentation: 'fullScreenModal',
                        animation: 'fade'
                      }}
                    />
                    {/* Entrar na pele (só admin), pelo menu Você. */}
                    <Stack.Screen
                      name="entrar-na-pele"
                      options={{
                        presentation: 'fullScreenModal',
                        animation: 'fade'
                      }}
                    />
                    {/* Abertos também da busca, que é tela cheia: empilhados
                    num modal, o iOS os mostrava como folha, com a faixa
                    cinza no topo. */}
                    <Stack.Screen
                      name="meu-codigo"
                      options={{ presentation: 'fullScreenModal' }}
                    />
                    <Stack.Screen
                      name="contatos"
                      options={{ presentation: 'fullScreenModal' }}
                    />
                    <Stack.Screen name="amigo/[id]" />
                    <Stack.Screen
                      name="convite/[code]"
                      options={{ animation: 'fade' }}
                    />
                    {/* Bares pra você (23a–23k): tela cheia, aberta pelo menu Você;
                "Por que esse bar?" (22c) é a folha por cima dela. */}
                    <Stack.Screen
                      name="bares-pra-voce"
                      options={{ presentation: 'fullScreenModal' }}
                    />
                    <Stack.Screen
                      name="por-que"
                      options={{
                        presentation: 'formSheet',
                        sheetAllowedDetents: [0.62, 1],
                        sheetGrabberVisible: true
                      }}
                    />
                    {/* Excluir a conta com assinatura da App Store (WEB-521). */}
                    <Stack.Screen
                      name="cancelar-assinatura"
                      options={{
                        presentation: 'formSheet',
                        sheetAllowedDetents: [0.62, 1],
                        sheetGrabberVisible: true
                      }}
                    />
                    {/* Atalhos do mapa (19e): tela cheia, aberta pelo "Editar". */}
                    <Stack.Screen
                      name="atalhos"
                      options={{ presentation: 'fullScreenModal' }}
                    />
                  </Stack>
                </Animated.View>
              </NavigationTheme>
            </ExploreStateProvider>
          </SplashDone>
          {/* A manutenção (26d, 26e) cobre as telas; o código de hoje, em tela
          cheia nativa, abre por cima dela. */}
          <MaintenanceGate />
          <OfflineBanner />
          {/* O que a folha de entrar fez (rodada 2, tela 3), sobre qualquer tela. */}
          <ActionDone />
          {/* Registra o aparelho e abre a tela da notificação tocada (WEB-416). */}
          <PushResponder />
          {/* Conta em tela de outro papel volta à abertura (WEB-538). */}
          <OfflineRouteGuard />
          <DevTab />
          {/* A faixa da pele, por cima até das folhas (só na conta de outra pessoa). */}
          {splashDone ? <Skin /> : null}
          {splashDone ? null : (
            <Splash onDone={endSplash} appScale={appScale} />
          )}
        </GestureHandlerRootView>
      </PaletteProvider>
    </QueryClientProvider>
  )
}
