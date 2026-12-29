/*
 * Os ícones da barra de abas, gerados dos do app por
 * `scripts/tabs/generate.ts`: só o ícone, do mesmo tamanho apagado e
 * selecionado. A barra não mostra nome (dono, 28/12/2026); ele fica no
 * `accessibilityLabel`. Os da aba do menu ("Você" e "Bar") trazem as
 * setinhas, e há um por tela que o menu abre: a aba mostra a tela em que a
 * pessoa está.
 */
export const TAB_ICONS = {
  light: {
    map: {
      default: require('../assets/images/tabs/map-light.png'),
      selected: require('../assets/images/tabs/map-light-on.png')
    },
    fan: {
      default: require('../assets/images/tabs/fan-light.png'),
      selected: require('../assets/images/tabs/fan-light-on.png')
    },
    you: {
      default: require('../assets/images/tabs/you-light.png'),
      selected: require('../assets/images/tabs/you-light-on.png')
    },
    medal: {
      default: require('../assets/images/tabs/medal-light.png'),
      selected: require('../assets/images/tabs/medal-light-on.png')
    },
    people: {
      default: require('../assets/images/tabs/people-light.png'),
      selected: require('../assets/images/tabs/people-light-on.png')
    },
    ranking: {
      default: require('../assets/images/tabs/ranking-light.png'),
      selected: require('../assets/images/tabs/ranking-light-on.png')
    },
    sliders: {
      default: require('../assets/images/tabs/sliders-light.png'),
      selected: require('../assets/images/tabs/sliders-light-on.png')
    },
    hoje: {
      default: require('../assets/images/tabs/hoje-light.png'),
      selected: require('../assets/images/tabs/hoje-light-on.png')
    },
    // Jogos do dono e Minha agenda do torcedor.
    agenda: {
      default: require('../assets/images/tabs/agenda-light.png'),
      selected: require('../assets/images/tabs/agenda-light-on.png')
    },
    desempenho: {
      default: require('../assets/images/tabs/desempenho-light.png'),
      selected: require('../assets/images/tabs/desempenho-light-on.png')
    },
    bar: {
      default: require('../assets/images/tabs/bar-light.png'),
      selected: require('../assets/images/tabs/bar-light-on.png')
    },
    camera: {
      default: require('../assets/images/tabs/camera-light.png'),
      selected: require('../assets/images/tabs/camera-light-on.png')
    },
    star: {
      default: require('../assets/images/tabs/star-light.png'),
      selected: require('../assets/images/tabs/star-light-on.png')
    },
    gear: {
      default: require('../assets/images/tabs/gear-light.png'),
      selected: require('../assets/images/tabs/gear-light-on.png')
    },
    // O círculo da direita do dono: Validar código.
    qr: require('../assets/images/tabs/qr-light.png'),
    // A taça do Jules parada (WEB-543), a mesma de `components/ai/mascot-still.ts`.
    jules: require('../assets/images/tabs/jules-light.png')
  },
  dark: {
    map: {
      default: require('../assets/images/tabs/map-dark.png'),
      selected: require('../assets/images/tabs/map-dark-on.png')
    },
    fan: {
      default: require('../assets/images/tabs/fan-dark.png'),
      selected: require('../assets/images/tabs/fan-dark-on.png')
    },
    you: {
      default: require('../assets/images/tabs/you-dark.png'),
      selected: require('../assets/images/tabs/you-dark-on.png')
    },
    medal: {
      default: require('../assets/images/tabs/medal-dark.png'),
      selected: require('../assets/images/tabs/medal-dark-on.png')
    },
    people: {
      default: require('../assets/images/tabs/people-dark.png'),
      selected: require('../assets/images/tabs/people-dark-on.png')
    },
    ranking: {
      default: require('../assets/images/tabs/ranking-dark.png'),
      selected: require('../assets/images/tabs/ranking-dark-on.png')
    },
    sliders: {
      default: require('../assets/images/tabs/sliders-dark.png'),
      selected: require('../assets/images/tabs/sliders-dark-on.png')
    },
    hoje: {
      default: require('../assets/images/tabs/hoje-dark.png'),
      selected: require('../assets/images/tabs/hoje-dark-on.png')
    },
    // Jogos do dono e Minha agenda do torcedor.
    agenda: {
      default: require('../assets/images/tabs/agenda-dark.png'),
      selected: require('../assets/images/tabs/agenda-dark-on.png')
    },
    desempenho: {
      default: require('../assets/images/tabs/desempenho-dark.png'),
      selected: require('../assets/images/tabs/desempenho-dark-on.png')
    },
    bar: {
      default: require('../assets/images/tabs/bar-dark.png'),
      selected: require('../assets/images/tabs/bar-dark-on.png')
    },
    camera: {
      default: require('../assets/images/tabs/camera-dark.png'),
      selected: require('../assets/images/tabs/camera-dark-on.png')
    },
    star: {
      default: require('../assets/images/tabs/star-dark.png'),
      selected: require('../assets/images/tabs/star-dark-on.png')
    },
    gear: {
      default: require('../assets/images/tabs/gear-dark.png'),
      selected: require('../assets/images/tabs/gear-dark-on.png')
    },
    // O círculo da direita do dono: Validar código.
    qr: require('../assets/images/tabs/qr-dark.png'),
    // A taça do Jules parada (WEB-543), a mesma de `components/ai/mascot-still.ts`.
    jules: require('../assets/images/tabs/jules-dark.png')
  }
}

/** O ícone da aba "Você": a tela da pilha dela que está aberta. */
export type YouIcon = 'you' | 'medal' | 'people' | 'ranking' | 'sliders'

/** Largura sobre altura dos PNG: 30 x 30, ou 44 x 30 com as setinhas. */
export const TAB_RATIO = { icon: 1, menu: 44 / 30 }
