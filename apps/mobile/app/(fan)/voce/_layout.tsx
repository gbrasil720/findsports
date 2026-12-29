import { Stack } from 'expo-router'
import { usePalette } from '@/components/theme'

// O menu fica sempre no fundo da pilha: um link ou `navigate` direto para
// `/voce/amigos` com a aba ainda fechada montava a pilha só com Amigos, o
// `popToTop` do blur não tinha para onde voltar e tocar em "Você" caía em
// Amigos de novo.
export const unstable_settings = { initialRouteName: 'index' }

/*
 * A pilha da aba "Você" (WEB-407): a primeira tela é o Explorar com o menu
 * por cima; o que o menu abre entra aqui, com a barra de abas visível e
 * "Você" marcado, como no design. Tocar em "Você" de novo volta ao menu.
 * Ao sair da aba a pilha volta ao começo: quem toca em "Você" vindo de outra
 * aba encontra o menu, não a última tela aberta.
 */
export default function YouStack() {
  const palette = usePalette()
  return (
    <Stack
      // Sem o fundo, os cantos da tela que desliza saíam claros no escuro.
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: palette.bg }
      }}
      screenListeners={({ navigation }) => ({
        blur: () => {
          // Só quando outra aba ficou na frente. Uma tela da pilha de cima
          // (a medalha, o perfil de um amigo) também tira o foco das abas, e
          // ao fechar a pessoa volta para onde estava, não para o menu.
          const tabs = navigation.getParent()
          if (
            !tabs?.isFocused() &&
            (tabs?.getParent()?.isFocused() ?? true) &&
            navigation.getState().index > 0
          )
            navigation.popToTop()
        }
      })}
    />
  )
}
