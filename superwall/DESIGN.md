# Design system

A Onside nos paywalls do app. As cores são as da `PALETTE` do app
(`apps/mobile/components/theme.tsx`): mudou lá, muda aqui. `design/tokens.css` guarda os valores
e os dois andam juntos.

## Brand

Tela calma: papel ou tinta, muito espaço, uma cor de ação só. Quem dá vida é o desenho do bar em
traço, o ícone do plano no telhado e as fichas de plano. O paywall tem de parecer mais uma tela
do app.

## Colour

- `--color-bg`, `--color-fg`, `--color-fg-secondary`: papel, tinta e o texto de apoio.
- `--color-card`, `--color-line`: cartão e o fio entre as linhas dele.
- `--color-chosen*`: a ficha do plano escolhido, que inverte o tema, com a sombra dura.
- `--color-check*`: o visto da ficha escolhida.
- `--color-accent` (acid), com `--color-accent-ink` em cima: o botão de compra. Fora dele, só no
  ícone do telhado e no visto. Acid nunca é texto sobre papel.

## Type

- Anton (`--font-display`): o título, em maiúsculas, e os preços.
- Archivo (`--font-sans`): o resto.

## Spacing and corners

- Passo de 4px (`--space-*`), 20px de margem da tela (16px abaixo de 360px de largura).
- Ficha 18px, cartão 20px, botão em pílula. Sombra dura de 4px na ficha escolhida e no botão.
- Área de toque de 44px ou mais; o botão de compra tem 56px.

## Components

- `BarFront` (`components/BarFront.tsx`): a fachada com o nome do bar na placa. O plano enche o
  bar: Starter vazio, Pro com gente dentro e à porta, Elite com a calçada cheia.
- `PlanMedal` (`components/PlanMedal.tsx`): chama, estrela e coroa, iguais às do app. O do plano
  escolhido sai da ficha e pousa no telhado.
- `BuyButton` (`components/BuyButton.tsx`): a pílula acid, uma por tela. O toque afunda na sombra.
- `.link`: termos e privacidade. `.notice`: o resultado da compra ou da restauração.

## Voice

- Português do Brasil, frase curta, sem travessão nem ponto e vírgula, sem gênero.
- "Teste", nunca "trial".
- Preço vem da loja (`{price}`), nunca escrito no texto.

## Rules

- Cor, fonte, tamanho e canto sempre por token.
- O `background` do `config.ts` repete os dois `--color-bg`.
- Só `transform` e `opacity` se mexem. O escuro é `:root.dark` e troca só cores.
