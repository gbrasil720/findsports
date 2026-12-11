import { describe, expect, it } from 'bun:test'
import { EMAIL_LOGO_URL, SITE_URL } from '@findsports_oficial/config/site'
import {
  actionButton,
  band,
  createOnsideEmailTemplate,
  EMAIL_FONTS_URL,
  fileCard,
  scoreRows,
  textLink,
  ticket,
  weekGameCard
} from './email-layout'

const input = {
  heading: 'Confirme seu',
  headingAccent: 'e-mail',
  tag: 'CONTA',
  intro: 'Olá, Ana. Falta um passo.',
  steps: ['Primeiro passo.', 'Segundo passo.'],
  action: 'Confirmar meu e-mail',
  actionUrl: 'https://www.onside.sh/verify?token=abc',
  note: 'Se não foi você, ignore.',
  noteLabel: 'Não foi você?',
  reason: 'Você recebeu este e-mail porque se cadastrou.'
}

const visible = (html: string) =>
  html
    .slice(html.indexOf('<body'))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// O Outlook mandava os e-mails para o lixo eletrônico com SPF/DKIM/DMARC
// passando: o que estes testes travam é o conteúdo que sai do filtro.
describe('layout dos e-mails Onside', () => {
  it('leva só o wordmark de imagem, sem preheader escondido', () => {
    const { html } = createOnsideEmailTemplate(input)
    const images = html.match(/<img [^>]*>/g) ?? []
    expect(images).toHaveLength(1)
    expect(images[0]).toContain(`src="${EMAIL_LOGO_URL}"`)
    expect(images[0]).toContain('alt="Onside"')
    expect(images[0]).toContain('width="119" height="36"')
    expect(html).not.toContain('display:none')
    expect(html).not.toContain('<style')
    expect(html).toContain('content="light only"')
  })

  it('tem um só botão, com o mesmo link em texto embaixo', () => {
    const { html } = createOnsideEmailTemplate(input)
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
    expect(hrefs).toEqual([
      EMAIL_FONTS_URL,
      'https://www.onside.sh/verify?token=abc',
      'https://www.onside.sh/verify?token=abc',
      SITE_URL
    ])
    expect(html).toContain('Se o botão não abrir, copie este endereço')
  })

  it('sem linkFallback, o link não se repete; sem ação, não há botão', () => {
    const semFallback = createOnsideEmailTemplate({
      ...input,
      linkFallback: false
    })
    expect(semFallback.html.split(input.actionUrl)).toHaveLength(2)
    expect(semFallback.html).not.toContain('Se o botão não abrir')

    const semBotao = createOnsideEmailTemplate({
      ...input,
      action: undefined,
      actionUrl: undefined
    })
    expect(semBotao.html).not.toContain(input.actionUrl)
    expect(semBotao.text).not.toContain(input.actionUrl)
  })

  it('abre com a etiqueta, o título em duas linhas e a introdução', () => {
    const { html } = createOnsideEmailTemplate(input)
    expect(visible(html)).toStartWith(
      'CONTA Confirme seu e-mail Olá, Ana. Falta um passo.'
    )
    expect(html).toContain(
      'Confirme seu<br><span style="color:#e8320c">e-mail</span>'
    )
    expect(html).toContain('<title>Confirme seu e-mail</title>')
  })

  it('manda em texto puro a mesma copy do HTML', () => {
    const { text } = createOnsideEmailTemplate(input)
    expect(text).toBe(
      [
        'ONSIDE · CONTA',
        'Confirme seu e-mail',
        'Olá, Ana. Falta um passo.',
        '• Primeiro passo.\n• Segundo passo.',
        'Confirmar meu e-mail:\nhttps://www.onside.sh/verify?token=abc',
        'Se não foi você, ignore.',
        '--\nOnside · O jogo começa aqui.\nVocê recebeu este e-mail porque se cadastrou.'
      ].join('\n\n')
    )
    expect(text).not.toContain('<')
  })

  it('numera os passos quando são uma ordem', () => {
    const { text } = createOnsideEmailTemplate({
      ...input,
      numberedSteps: true
    })
    expect(text).toContain('1. Primeiro passo.\n2. Segundo passo.')
  })

  it('omite a lista quando não há passos', () => {
    const { html, text } = createOnsideEmailTemplate({ ...input, steps: [] })
    expect(html).not.toContain('Primeiro passo')
    expect(text).not.toContain('•')
  })

  it('põe o link de desligar no rodapé, nas duas versões', () => {
    const { html, text } = createOnsideEmailTemplate({
      ...input,
      optOut: {
        label: 'Desligar em Configurações › Avisos',
        url: 'https://www.onside.sh/admin/configuracoes'
      }
    })
    expect(html).toContain('Desligar em Configurações › Avisos&nbsp;&rarr;')
    expect(text).toContain(
      'Desligar em Configurações › Avisos: https://www.onside.sh/admin/configuracoes'
    )
  })

  it('as peças escapam o que recebem e dizem o mesmo em texto', () => {
    const { html, text } = createOnsideEmailTemplate({
      ...input,
      band: band(['<b>QUA 11</b>']),
      blocks: [
        fileCard('<x>.json', 'JSON'),
        scoreRows('Bar', [{ value: '1', label: '<i>vez</i>' }]),
        textLink('Um <u>jogo</u>.', { label: 'Ver', url: 'https://x.sh/a' }),
        ticket({
          tag: 'NO SEU BAR',
          title: 'A × B',
          when: 'QUA',
          number: '20+',
          label: 'pessoas'
        })
      ]
    })
    expect(html).not.toMatch(/<(b|x|i|B)>/)
    expect(html).toContain('&lt;b&gt;QUA 11&lt;/b&gt;')
    expect(text).toContain('Anexo: <x>.json (JSON)')
    expect(text).toContain('Bar\n1 <i>vez</i>')
    expect(text).toContain('Um <u>jogo</u>. Ver: https://x.sh/a')
    expect(text).toContain('20+ pessoas')
  })

  it('placar: uma linha por número, o primeiro herói e fio entre as linhas', () => {
    const { html, text } = scoreRows('Bar · de 02/11 a 08/11', [
      { value: '38', label: 'pessoas' },
      { value: '12', label: 'códigos' },
      { value: '1.204', label: 'aberturas' }
    ])
    expect(text).toBe(
      'Bar · de 02/11 a 08/11\n38 pessoas\n12 códigos\n1.204 aberturas'
    )
    // 46 px no celular com clamp até 64; as demais, 38 até 44.
    expect(html).toContain('font-size:46px;font-size:clamp(46px,10vw,64px)')
    expect(html).toContain('font-size:38px;font-size:clamp(38px,6vw,44px)')
    expect(html.match(/border-top:1px solid #34342d/g)).toHaveLength(2)
    // Coluna do número de 124 px e 24 px de respiro até a legenda.
    expect(html).toContain('width="124"')
    expect(html).toContain('padding-right:24px')
    // 1.204 cabe em 38 px: lado a lado, sem empilhar.
    expect(html).not.toContain('<div style="font-family')
  })

  it('placar: número largo demais para a coluna do celular empilha', () => {
    const { html } = scoreRows('Bar', [{ value: '1.204', label: 'aberturas' }])
    expect(html).toContain('padding-top:6px;font-family')
    expect(html).not.toContain('width="124"')
  })

  it('placar: a linha bloqueada empilha, com legenda apagada', () => {
    const { html, text } = scoreRows('Bar', [
      { value: '9', label: 'a' },
      { value: '— —', label: 'No plano Elite.', locked: true }
    ])
    expect(html).toContain('color:#aaa9a4')
    expect(html).toContain('padding-top:6px')
    expect(text).toContain('— — No plano Elite.')
  })

  it('jogo da semana: título com fio, cartão e botão contornado', () => {
    const { html, text } = weekGameCard({
      heading: 'Jogo da semana',
      aside: '09/11 a 15/11',
      label: 'Jogo que a Onside separou · QUA 11/11 · 19:30',
      title: 'Corinthians × Palmeiras',
      reason: 'Seu time e clássico.',
      action: 'Publicar',
      url: 'https://onside.sh/admin/jogos'
    })
    expect(html).toContain('border-bottom:2px solid #12120f')
    expect(html).toContain('border:2px solid #12120f;border-radius:16px')
    expect(html).toContain('font-size:28px')
    expect(html).toContain('Publicar&nbsp;&rarr;')
    expect(text).toBe(
      'Jogo da semana · 09/11 a 15/11\nJogo que a Onside separou · QUA 11/11 · 19:30\nCorinthians × Palmeiras\nSeu time e clássico.\nPublicar: https://onside.sh/admin/jogos'
    )
  })

  it('o botão do template também vale como peça do corpo', () => {
    const block = actionButton('Abrir o painel', 'https://onside.sh/admin')
    expect(block.text).toBe('Abrir o painel:\nhttps://onside.sh/admin')
    expect(block.html).toContain('background:#c9f135')
  })
})
