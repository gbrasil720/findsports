import MenuStack from '../../(fan)/voce/_layout'

// O menu fica sempre no fundo da pilha, como no "Você".
export const unstable_settings = { initialRouteName: 'menu' }

/**
 * A pilha da aba "Bar" do dono: o menu e as telas que ele abre (Desempenho,
 * Quem vai, Meu espaço, Fotos, Plano, Configurações), com a barra de abas à
 * vista. As regras são as da pilha do "Você". O grupo não aparece no endereço:
 * as rotas seguem `/plano`, `/quem-vai`...
 */
export default MenuStack
