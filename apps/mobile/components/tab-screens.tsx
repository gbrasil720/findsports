import { useQueryClient } from '@tanstack/react-query'
import { withLayoutContext } from 'expo-router'
import { TabRouter, useNavigationBuilder } from 'expo-router/react-navigation'
import { type ReactNode, useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import { usePalette } from '@/components/theme'

/*
 * As telas das abas, sem barra: a barra é nossa (`SideNav`) e quem marca a aba
 * é o endereço. As quatro ficam montadas, na mesma ordem, e a que não está à
 * vista só sai da janela. Os prontos não serviram (iOS 27.3, trocas rápidas):
 *
 * - `NativeTabs` escondida manda a troca ao `UITabBarController` com atraso e
 *   perdia uma: a barra dizia Perfil com Seus bares na tela.
 * - `Tabs` desanexa a aba, e a pilha do "Você" abria em branco; sem desanexar,
 *   troca o `zIndex`, o Fabric repõe a tela inteira e, com um `exiting` do
 *   Reanimated nela, cria a mesma view duas vezes e derruba o app.
 *
 * Também não é `opacity: 0` (o vidro do sistema não desenha depois) nem
 * `display: none` (refaz o layout, e as listas animam ao voltar).
 */
function Screens({ children }: { children?: ReactNode }) {
  const palette = usePalette()
  const queryClient = useQueryClient()
  const { state, descriptors, NavigationContent } = useNavigationBuilder(
    TabRouter,
    { children, backBehavior: 'initialRoute' }
  )
  // Montada o tempo todo, a tela não relê ao aparecer como a que abre: trocar
  // de aba busca o que venceu (ou o que uma mutation venceu em outra tela).
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage à aba
  useEffect(() => {
    queryClient.refetchQueries(
      { type: 'active', stale: true },
      { cancelRefetch: false }
    )
  }, [state.index, queryClient])
  return (
    <NavigationContent>
      {state.routes.map((route, index) => {
        const focused = index === state.index
        return (
          <View
            key={route.key}
            collapsable={false}
            aria-hidden={!focused}
            pointerEvents={focused ? 'auto' : 'none'}
            style={[
              StyleSheet.absoluteFill,
              // O fundo atrás dos cantos da tela que desliza.
              { backgroundColor: palette.bg },
              { transform: [{ translateX: focused ? 0 : 10_000 }] }
            ]}
          >
            {descriptors[route.key].render()}
          </View>
        )
      })}
    </NavigationContent>
  )
}

const Navigator = withLayoutContext(Screens, undefined, true)

export function TabScreens({ names }: { names: string[] }) {
  return (
    <Navigator>
      {names.map((name) => (
        <Navigator.Screen key={name} name={name} />
      ))}
    </Navigator>
  )
}
