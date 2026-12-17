import { describe, expect, test } from 'bun:test'

import {
  brasiliaWeek,
  createEmptyScheduleEmail,
  createGameFillingEmail,
  createPixTrialEndEmail,
  createTrialEndEmail,
  createWeeklySummaryEmail,
  weeklyNoticeFor
} from './bar-notices'

const at = (iso: string) => new Date(iso)

describe('brasiliaWeek', () => {
  test('segunda 01:00 de Brasília é o começo da semana', () => {
    // 04:00 UTC = 01:00 em Brasília: a hora do cron.
    const week = brasiliaWeek(at('2026-10-26T04:00:00Z'))
    expect(week.monday).toBe('2026-10-26')
    expect(week.isMonday).toBe(true)
    expect(week.start.toISOString()).toBe('2026-10-26T03:00:00.000Z')
    expect(week.end.toISOString()).toBe('2026-11-02T03:00:00.000Z')
    expect(week.previousStart.toISOString()).toBe('2026-10-19T03:00:00.000Z')
  })

  test('domingo 23:30 em Brasília ainda é a semana que começou na segunda anterior', () => {
    const week = brasiliaWeek(at('2026-11-02T02:30:00Z'))
    expect(week.monday).toBe('2026-10-26')
    expect(week.isMonday).toBe(false)
  })

  test('segunda 02:00 UTC ainda é domingo em Brasília', () => {
    expect(brasiliaWeek(at('2026-10-26T02:00:00Z')).isMonday).toBe(false)
  })
})

describe('weeklyNoticeFor', () => {
  test('resumo ligado: vai o resumo, com ou sem jogo na semana', () => {
    for (const emptySchedule of [true, false]) {
      for (const games of [0, 3]) {
        expect(
          weeklyNoticeFor({ weeklySummary: true, emptySchedule, games })
        ).toBe('weekly_summary')
      }
    }
  })

  test('só a grade vazia ligada: avisa só a semana sem jogo', () => {
    expect(
      weeklyNoticeFor({ weeklySummary: false, emptySchedule: true, games: 0 })
    ).toBe('empty_schedule')
    expect(
      weeklyNoticeFor({ weeklySummary: false, emptySchedule: true, games: 1 })
    ).toBeNull()
  })

  test('tudo desligado: nada', () => {
    expect(
      weeklyNoticeFor({ weeklySummary: false, emptySchedule: false, games: 0 })
    ).toBeNull()
  })
})

const previous = {
  start: at('2026-10-19T03:00:00Z'),
  end: at('2026-10-26T03:00:00Z')
}
const current = {
  start: at('2026-10-26T03:00:00Z'),
  end: at('2026-11-02T03:00:00Z')
}
const game = (n: number, iso: string) => ({
  id: `jogo-${n}`,
  title: `Time ${n} × Rival ${n}`,
  championship: 'Brasileirão',
  startsAt: at(iso)
})

/** O texto que aparece no HTML, sem marcação. */
const visible = (html: string) =>
  html
    .slice(html.indexOf('<body'))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&rarr;/g, '→')
    .replace(/\s+/g, ' ')

describe('resumo da semana', () => {
  const base = {
    owner: 'Zé Carvalho',
    barName: 'Bar do Zé',
    previous,
    current,
    numbers: { going: 34, validatedCodes: 1, profileViews: 1204 },
    games: [game(1, '2026-10-29T00:30:00Z')]
  }

  test('Elite vê o placar com presenças, códigos e perfil; o texto e o HTML dizem o mesmo', () => {
    const email = createWeeklySummaryEmail({ ...base, elite: true })
    expect(email.subject).toBe('Resumo da semana: Bar do Zé')
    expect(email.text).toContain(
      'Semana do Bar do Zé\n\nOlá, Zé Carvalho. Foi isto que a Onside trouxe pro seu bar de 19/10 a 25/10.'
    )
    expect(email.text).toContain(
      'Bar do Zé · de 19/10 a 25/10\n34 pessoas marcaram que iam aos seus jogos\n1 código validado no balcão\n1.204 vezes que o perfil do bar foi aberto'
    )
    // O botão vem logo depois do placar.
    expect(email.text).toMatch(
      /1\.204 vezes que o perfil do bar foi aberto\n\nAbrir o painel:\nhttps?:\/\/\S+\/admin\n/
    )
    const html = visible(email.html)
    expect(html).toContain('PAINEL DO BAR')
    expect(html).toContain('1 código validado no balcão')
    expect(html).toContain('1.204 vezes que o perfil do bar foi aberto')
    expect(html).toContain('Desligar em Configurações › Avisos')
    expect(email.html).toContain('/admin/configuracoes#cfg-av')
    // Sem faixa-ticker, e o nome do bar na segunda linha, em vermelho.
    expect(email.html).not.toContain('white-space:nowrap;overflow:hidden')
    expect(email.html).toContain(
      'Semana do<br><span style="color:#e8320c">Bar do Zé</span>'
    )
  })

  test('fora do Elite: o perfil é o herói e a linha bloqueada diz o que é do Elite', () => {
    const email = createWeeklySummaryEmail({ ...base, elite: false })
    expect(email.text).not.toContain('marcaram')
    expect(email.text).not.toContain('código validado')
    expect(email.text).toContain(
      '1.204 vezes que o perfil do bar foi aberto\n— — Quantas pessoas vão e códigos validados no balcão: no plano Elite.'
    )
    // 1.204 no herói do celular (46 px) não cabe na coluna: empilha.
    expect(email.html).not.toContain('width="124"')
    expect(email.html).toContain('font-size:46px')
  })

  test('singular: uma pessoa, um código, uma abertura', () => {
    const email = createWeeklySummaryEmail({
      ...base,
      elite: true,
      numbers: { going: 1, validatedCodes: 1, profileViews: 1 }
    })
    expect(email.text).toContain(
      '1 pessoa marcou que ia aos seus jogos\n1 código validado no balcão\n1 vez que o perfil do bar foi aberto'
    )
  })

  test('agenda: só a contagem e o link para o painel, sem a lista', () => {
    const email = createWeeklySummaryEmail({
      ...base,
      elite: true,
      games: [1, 2, 3, 4, 5, 6].map((n) =>
        game(n, `2026-10-2${7 + (n % 3)}T22:00:00Z`)
      )
    })
    expect(email.text).toMatch(
      /6 jogos publicados nesta semana\. Ver no painel: https?:\/\/\S+\/admin\n/
    )
    expect(email.text).not.toContain('Time 1 × Rival 1')
    expect(email.text).not.toContain('Na sua agenda')
    expect(visible(email.html)).toContain(
      '6 jogos publicados nesta semana. Ver no painel →'
    )
    const one = createWeeklySummaryEmail({ ...base, elite: true })
    expect(one.text).toContain('1 jogo publicado nesta semana.')
  })

  test('semana vazia: botão Cadastrar jogos, semana em branco e nenhuma lista', () => {
    const email = createWeeklySummaryEmail({ ...base, elite: true, games: [] })
    expect(email.text).toContain(
      'Nenhum jogo na agenda desta semana, de 26/10 a 01/11.'
    )
    expect(email.text).toMatch(
      /Cadastrar jogos:\nhttps?:\/\/\S+\/admin\/jogos\n/
    )
    expect(email.text).not.toContain('Abrir o painel')
    expect(email.text).not.toContain('jogos publicados')
    expect(visible(email.html)).toContain('SEG 26 &mdash; TER 27')
  })

  test('nenhum e-mail traz comparativo com a semana anterior', () => {
    for (const elite of [true, false]) {
      const { text } = createWeeklySummaryEmail({ ...base, elite })
      expect(text).not.toMatch(/semana anterior|a mais|a menos|%/i)
    }
  })

  test('nome e título com HTML saem escapados', () => {
    const email = createWeeklySummaryEmail({
      ...base,
      elite: false,
      owner: '<b>Zé</b>',
      barName: '<i>Bar</i>',
      games: [{ ...game(1, '2026-10-29T00:30:00Z'), title: 'A <script> B' }]
    })
    expect(email.html).not.toContain('<b>Zé</b>')
    expect(email.html).not.toContain('<i>Bar</i>')
    expect(email.html).not.toContain('<script>')
  })
})

test('grade vazia', () => {
  const email = createEmptyScheduleEmail({ owner: '', current })
  expect(email.subject).toBe('Nenhum jogo na agenda desta semana')
  expect(email.text).toContain(
    'Olá. Seu bar não tem nenhum jogo na agenda desta semana, de 26/10 a 01/11.'
  )
  expect(email.text).toMatch(/Cadastrar jogos:\nhttps?:\/\/\S+\/admin\/jogos$/m)
  // A semana em branco, dia a dia, de segunda a domingo.
  const html = visible(email.html)
  expect(html).toContain('SEG 26 &mdash; TER 27')
  expect(html).toContain('DOM 01 —')
  expect(email.html).toContain('Desligar em Configurações › Avisos')
})

test('jogo lotando', () => {
  const email = createGameFillingEmail({
    owner: 'Zé',
    barName: 'Bar do Zé',
    game: game(7, '2026-10-29T00:30:00Z')
  })
  expect(email.subject).toBe('Jogo lotando: Time 7 × Rival 7')
  expect(email.text).toContain(
    'Olá, Zé. Mais de 20 pessoas marcaram na Onside que vão assistir a Time 7 × Rival 7 no seu bar, qua., 28/10, 21:30.'
  )
  // O ingresso: campeonato, título, quando e "20+", nunca o número exato.
  expect(email.text).toContain(
    'BRASILEIRÃO · NO SEU BAR\nTime 7 × Rival 7\nQUA 28/10 · 21:30\n20+ pessoas marcaram que vão assistir aqui'
  )
  expect(visible(email.html)).toContain('Bar do Zé · qua., 28/10, 21:30')
  expect(email.text).toMatch(/\/admin\/jogos\?jogo=jogo-7/)
  expect(email.text).toContain('Avisamos uma vez por jogo.')
})

describe('jogo da semana no resumo (WEB-433)', () => {
  const sugestao = (n: number, extra = {}) => ({
    key: `k${n}`,
    title: `Casa ${n} × Fora ${n}`,
    sportId: 'futebol',
    championship: 'Brasileirão',
    startsAt: '2026-10-29T00:30:00Z',
    participantIds: [],
    participantFreeText: null,
    channels: ['Premiere'],
    channelConfirmed: true,
    fansInCity: 1240,
    barsInNeighborhood: 6,
    reason: 'Seria o único do bairro',
    featured: n === 1,
    catalogId: `w${n}`,
    ...extra
  })
  const base = {
    owner: 'Zé',
    barName: 'Bar do Zé',
    previous,
    current,
    numbers: { going: 0, validatedCodes: 0, profileViews: 3 },
    games: [],
    neighborhood: 'Consolação'
  }
  const suggestions = [1, 2, 3].map((n) =>
    sugestao(n, n === 1 ? { houseTeam: 'Palmeiras', classic: true } : {})
  )

  test('um só jogo: o featured, com o motivo e o link de publicar', () => {
    for (const elite of [true, false]) {
      const email = createWeeklySummaryEmail({ ...base, elite, suggestions })
      const html = visible(email.html)
      expect(html).toContain('Jogo da semana 26/10 a 01/11')
      expect(html).toContain('Jogo que a Onside separou · QUA 28/10 · 21:30')
      expect(html).toContain('Casa 1 × Fora 1')
      expect(html).toContain(
        'Seu time e clássico. 6 bares de Consolação passam.'
      )
      expect(html).toContain('Publicar com telão e som →')
      expect(email.html).toContain('/admin/jogos?publicar=w1')
      // Os outros jogos saíram.
      expect(html).not.toContain('Outros desta semana')
      expect(email.text).not.toContain('Casa 2 × Fora 2')
      expect(email.text).not.toContain('publicar=w2')
    }
  })

  test('o motivo se monta do que o catálogo sabe', () => {
    const reason = (extra: object) =>
      createWeeklySummaryEmail({
        ...base,
        elite: true,
        suggestions: [sugestao(1, extra)]
      }).text
    expect(reason({ barsInNeighborhood: 1 })).toContain(
      '1 bar de Consolação passa.'
    )
    expect(reason({ barsInNeighborhood: 0, classic: true })).toContain(
      'É um clássico. Nenhum bar de Consolação passa ainda.'
    )
    expect(reason({ barsInNeighborhood: undefined })).toContain(
      'Seria o único do bairro.'
    )
  })

  test('sem o catálogo, a seção inteira some', () => {
    const email = createWeeklySummaryEmail({
      ...base,
      elite: true,
      suggestions: [sugestao(1, { featured: undefined, catalogId: undefined })]
    })
    expect(email.text).not.toContain('Jogo da semana')
    expect(email.text).not.toContain('o jogo que a Onside separou')
    const none = createWeeklySummaryEmail({ ...base, elite: true })
    expect(none.text).not.toContain('Jogo da semana')
  })

  test('os 8 cenários: plano × jogos × sugestões', () => {
    for (const elite of [true, false])
      for (const games of [[], [game(1, '2026-10-29T00:30:00Z')]])
        for (const withSuggestions of [true, false]) {
          const email = createWeeklySummaryEmail({
            ...base,
            elite,
            games,
            suggestions: withSuggestions ? suggestions : []
          })
          expect(email.text).toContain('Semana do Bar do Zé')
          expect(email.text.includes('Jogo da semana')).toBe(withSuggestions)
          expect(email.text.includes('plano Elite')).toBe(!elite)
          expect(email.text.includes('Abrir o painel')).toBe(games.length > 0)
          expect(email.text.includes('Cadastrar jogos')).toBe(
            games.length === 0
          )
          expect(email.html).not.toContain('<style')
          expect(email.html.match(/<img /g)).toHaveLength(1)
        }
  })
})

describe('lembrete do Pix escolhido no teste', () => {
  const base = {
    owner: 'Ana',
    barName: 'Bar do Zé',
    plan: 'pro',
    trialEnd: new Date('2026-12-02T15:00:00Z'),
    lastDay: false
  }

  test('mensal: débito todo mês', () => {
    const email = createPixTrialEndEmail(base)
    expect(email.text).toContain('pagar o Pro com Pix')
    expect(email.text).toContain('depois todo mês na mesma data')
  })

  test('anual (Pix anual): o plano anual e o débito todo ano', () => {
    const email = createPixTrialEndEmail({ ...base, annual: true })
    expect(email.text).toContain('pagar o Pro anual com Pix')
    expect(email.text).toContain('depois todo ano na mesma data')
  })
})

describe('aviso do fim do teste sem contratação', () => {
  test('a data e a hora de Brasília, o plano e o que acontece no fim', () => {
    const email = createTrialEndEmail({
      owner: 'Ana',
      barName: 'Bar do Zé',
      plan: 'elite',
      // 02:30 UTC = 23:30 do dia anterior em Brasília.
      trialEnd: new Date('2026-12-03T02:30:00Z')
    })
    expect(email.subject).toBe(
      'Seu teste acaba em 02/12: escolha um plano para seguir no ar'
    )
    expect(email.text).toContain(
      'O teste grátis do Bar do Zé no plano Elite acaba em 02/12, às 23:30.'
    )
    expect(email.text).toContain('o bar sai das buscas e do mapa')
    expect(email.html).toContain('/plan')
  })
})
