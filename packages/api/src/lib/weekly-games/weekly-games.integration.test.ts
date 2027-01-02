import { expect, spyOn, test } from 'bun:test'
import { and, eq, inArray } from '@findsports_oficial/db'
import {
  brasiliaDay,
  brasiliaDayStart
} from '@findsports_oficial/db/event-window'
import { aiRun } from '@findsports_oficial/db/schema/ai'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  bar,
  event,
  eventParticipants,
  sport,
  team,
  userFavoriteTeams,
  userPreferenceSports
} from '@findsports_oficial/db/schema/platform'
import { weeklyGame } from '@findsports_oficial/db/schema/weekly-games'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { env } from '@findsports_oficial/env/server'
import { seedBar } from '../../routers/integration-seed'
import { setAiBinding } from '../ai/binding'
import { readCatalogCandidates } from '../game-suggestions/catalog'
import { runWeeklyGames } from './catalog'

/**
 * Jogos da semana (WEB-433) contra o banco de verdade: os números de cada
 * sugestão (torcedores na cidade, bares do bairro), a ordem, o "Não passo
 * esse", e a rotina inteira com a rede e o modelo dublados.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

// Hora cheia: o mesmo jogo gravado duas vezes tem o mesmo início.
const base = Math.ceil(Date.now() / 3_600_000) * 3_600_000
const hours = (h: number) => new Date(base + h * 3_600_000)

integrationTest(
  'sugestões do catálogo: números agregados, ordem, jogo já publicado e "Não passo esse"',
  async () => {
    const tag = crypto.randomUUID().slice(0, 8)
    const city = `Cidade ${tag}`
    const place = { city, neighborhood: 'Pinheiros' }
    const mine = await seedBar('pro', 'active', null, place)
    const other = await seedBar('pro', 'active', null, {
      ...place,
      neighborhood: 'pinheiros'
    })
    const { db } = mine
    const sportId = crypto.randomUUID()
    const [home, away, third] = ['Mandante', 'Visitante', 'Terceiro'].map(
      (name) => ({
        id: crypto.randomUUID(),
        sportId,
        name: `${name} ${tag}`,
        slug: `${name}-${tag}`.toLowerCase()
      })
    ) as [
      typeof team.$inferInsert,
      typeof team.$inferInsert,
      typeof team.$inferInsert
    ]
    const fans = Array.from({ length: 11 }, () => crypto.randomUUID())
    const gameIds: string[] = []
    try {
      await db.insert(sport).values({
        id: sportId,
        name: `Esporte ${tag}`,
        slug: `wg-${tag}`
      })
      await db.insert(team).values([home, away, third])
      await db.insert(user).values(
        fans.map((id, i) => ({
          id,
          name: `Torcedor ${i}`,
          email: `${id}@integration.invalid`,
          emailVerified: true,
          role: 'fan' as const,
          onboardingCompleted: true,
          // Um deles em outra cidade: não conta.
          searchCityName: i === 0 ? 'Outra' : city.toUpperCase()
        }))
      )
      await db
        .insert(userPreferenceSports)
        .values(fans.map((userId) => ({ userId, sportId })))
      await db.insert(userFavoriteTeams).values(
        fans.map((userId, i) => ({
          userId,
          sportId,
          teamId: (i % 2 ? home.id : away.id) as string
        }))
      )

      const games = await db
        .insert(weeklyGame)
        .values([
          {
            weekStart: '2026-11-09',
            key: `a-${tag}`,
            sportId,
            championship: `Liga ${tag}`,
            title: `${home.name} × ${away.name}`,
            homeTeamId: home.id,
            awayTeamId: away.id,
            startsAt: hours(48),
            channels: ['Premiere'],
            channelConfirmed: true
          },
          {
            weekStart: '2026-11-09',
            key: `b-${tag}`,
            sportId,
            championship: `Outra liga ${tag}`,
            title: `Jogo sem time ${tag}`,
            startsAt: hours(50)
          },
          {
            weekStart: '2026-11-09',
            key: `c-${tag}`,
            sportId,
            championship: `Liga ${tag}`,
            title: `${third.name} × ${home.name}`,
            homeTeamId: third.id,
            awayTeamId: home.id,
            startsAt: hours(52)
          }
        ])
        .returning({ id: weeklyGame.id })
      gameIds.push(...games.map((g) => g.id))
      const [first, second, third_] = gameIds as [string, string, string]

      // O outro bar do bairro já publicou o primeiro jogo (pelos times).
      const [published] = await db
        .insert(event)
        .values({
          barId: other.barId,
          sportId,
          championship: `Liga ${tag}`,
          startsAt: hours(48)
        })
        .returning({ id: event.id })
      await db.insert(eventParticipants).values([
        {
          eventId: published?.id as string,
          teamId: home.id as string,
          position: 0
        },
        {
          eventId: published?.id as string,
          teamId: away.id as string,
          position: 1
        }
      ])
      // Histórico do meu bar: a mesma liga, há uma semana.
      await db.insert(event).values({
        barId: mine.barId,
        sportId,
        championship: `Liga ${tag}`,
        startsAt: hours(-24 * 7)
      })
      // E o terceiro jogo eu já tenho, com a hora corrigida: não volta.
      await db.insert(event).values({
        barId: mine.barId,
        sportId,
        championship: `Liga ${tag}`,
        participantFreeText: `${third.name} × ${home.name}`,
        startsAt: new Date(
          brasiliaDayStart(brasiliaDay(hours(52))).getTime() + 12 * 3_600_000
        )
      })

      const got = await mine.owner.pub.gameSuggestions({ limit: 10 })
      const fromCatalog = got.filter((s) => s.catalogId)
      expect(fromCatalog.map((s) => s.catalogId)).toEqual([first, second])
      expect(fromCatalog[0]).toMatchObject({
        title: `${home.name} × ${away.name}`,
        participantIds: [home.id, away.id],
        participantFreeText: null,
        channels: ['Premiere'],
        channelConfirmed: true,
        // 10 da cidade (um está em outra): passa do piso.
        fansInCity: 10,
        barsInNeighborhood: 1,
        // O histórico conta o jogo de semana passada e o que ele já marcou.
        reason: `Você costuma passar Liga ${tag}`,
        classic: false,
        featured: true
      })
      expect(fromCatalog[1]).toMatchObject({
        participantIds: [],
        participantFreeText: `Jogo sem time ${tag}`,
        channels: null,
        fansInCity: null,
        barsInNeighborhood: 0,
        featured: false
      })
      expect(got.some((s) => s.catalogId === third_)).toBe(false)

      // Sem entrada continua respondendo (cliente antigo).
      expect(Array.isArray(await mine.owner.pub.gameSuggestions())).toBe(true)

      await mine.owner.pub.dismissGameSuggestion({ catalogId: first })
      await mine.owner.pub.dismissGameSuggestion({ catalogId: first })
      const after = await mine.owner.pub.gameSuggestions({ limit: 10 })
      expect(after.map((s) => s.catalogId)).not.toContain(first)
      await expect(
        mine.owner.pub.dismissGameSuggestion({ catalogId: 'nao-existe' })
      ).rejects.toThrow('Esse jogo não está mais na lista.')
    } finally {
      await db.delete(weeklyGame).where(inArray(weeklyGame.id, gameIds))
      await db.delete(user).where(inArray(user.id, fans))
      await mine.cleanup()
      await other.cleanup()
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

integrationTest(
  'clássico do catálogo pelas regras da busca, em qualquer ordem (WEB-529)',
  async () => {
    const tag = crypto.randomUUID().slice(0, 8)
    const seeded = await seedBar('pro', 'active', null)
    const { db } = seeded
    const sportId = crypto.randomUUID()
    const created: string[] = []
    const gameIds: string[] = []
    const slugs = ['corinthians', 'sao-paulo', 'flamengo', 'palmeiras']
    try {
      await db
        .insert(sport)
        .values({ id: sportId, name: `Futebol ${tag}`, slug: `wgc-${tag}` })
      // Os slugs das regras de clássico (migrations 0031 e 0093); no banco
      // de teste o catálogo pode já tê-los.
      const fresh = await db
        .insert(team)
        .values(
          slugs.map((slug) => ({
            id: crypto.randomUUID(),
            sportId,
            name: `${slug} ${tag}`,
            slug
          }))
        )
        .onConflictDoNothing()
        .returning({ id: team.id })
      created.push(...fresh.map((t) => t.id))
      const teams = await db.query.team.findMany({
        where: (t, o) => o.inArray(t.slug, slugs),
        columns: { id: true, slug: true }
      })
      const id = (slug: string) =>
        teams.find((t) => t.slug === slug)?.id as string
      const game = (
        key: string,
        home: string,
        away: string | null,
        h: number
      ) => ({
        weekStart: '2026-11-09',
        key: `${key}-${tag}`,
        sportId,
        championship: `Liga ${tag}`,
        title: `${key} ${tag}`,
        homeTeamId: id(home),
        awayTeamId: away ? id(away) : null,
        startsAt: hours(h)
      })
      const games = await db
        .insert(weeklyGame)
        .values([
          // Majestoso, entrou na v2, com o mandante trocado.
          game('majestoso', 'sao-paulo', 'corinthians', 30),
          // Saiu na v2: não é mais clássico.
          game('fla-pal', 'flamengo', 'palmeiras', 31),
          game('comum', 'palmeiras', null, 32)
        ])
        .returning({ id: weeklyGame.id })
      gameIds.push(...games.map((g) => g.id))
      const got = await readCatalogCandidates({
        barId: seeded.barId,
        city: `Cidade ${tag}`,
        neighborhood: 'Centro',
        now: new Date()
      })
      const classic = new Map(got.map((g) => [g.id, g.classic]))
      expect(gameIds.map((g) => classic.get(g))).toEqual([true, false, false])
    } finally {
      await db.delete(weeklyGame).where(inArray(weeklyGame.id, gameIds))
      if (created.length) await db.delete(team).where(inArray(team.id, created))
      await seeded.cleanup()
      await db.delete(sport).where(eq(sport.id, sportId))
    }
  }
)

integrationTest(
  'a rotina monta o catálogo da semana com busca, página e modelo dublados',
  async () => {
    const tag = crypto.randomUUID().slice(0, 8)
    const championship = `Liga dublada ${tag}`
    // Uma segunda de 2027: nenhum outro teste grava nessa semana.
    const now = new Date('2027-03-01T12:00:00Z')
    const seeded = await seedBar('pro', 'active', null)
    const { db } = seeded
    await seeded.seedGame({
      championship,
      startsAt: new Date('2027-02-25T22:00:00Z')
    })
    // Os dois esportes dos campeonatos de sempre; o banco pode já tê-los.
    const added = await db
      .insert(sport)
      .values(
        [
          { name: 'Futebol', slug: 'futebol' },
          { name: 'Futebol Americano', slug: 'futebol-americano' }
        ].map((s) => ({ ...s, id: crypto.randomUUID() }))
      )
      .onConflictDoNothing()
      .returning({ id: sport.id })
    const keys = env as { CF_ACCOUNT_ID?: string }
    const previousAccount = keys.CF_ACCOUNT_ID
    keys.CF_ACCOUNT_ID = 'contadublada'
    process.env.CLOUDFLARE_API_TOKEN = 'token-dublado'
    const page = `# ${championship}\nQuarta, 03/03, 20:30 — Time A x Time B (Premiere)`
    const real = globalThis.fetch
    const calls: string[] = []
    const spy = spyOn(globalThis, 'fetch').mockImplementation(((
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1]
    ) => {
      const url = String(input instanceof Request ? input.url : input)
      const json = (body: unknown) =>
        Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
      if (url.endsWith('/robots.txt'))
        return Promise.resolve(new Response('', { status: 404 }))
      if (url.includes('/ai/websearch/')) {
        const { query } = JSON.parse(String(init?.body))
        calls.push(`busca: ${query}`)
        return json({
          success: true,
          result: {
            items: String(query).startsWith(championship)
              ? [{ url: 'https://jogos.example/semana' }]
              : []
          }
        })
      }
      if (url.includes('/browser-rendering/markdown')) {
        calls.push('página')
        return Promise.resolve(
          new Response(JSON.stringify({ success: true, result: page }), {
            status: 200,
            headers: { 'x-browser-ms-used': '8000' }
          })
        )
      }
      if (url.includes('api.cloudflare.com') || url.includes('football-data'))
        throw new Error(`rede de verdade no teste: ${url}`)
      return real(input, init)
    }) as typeof fetch)
    setAiBinding({
      run: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                jogos: [
                  {
                    jogo: 'Time A x Time B',
                    data: '2027-03-03',
                    hora: '20:30',
                    canais: ['Premiere']
                  },
                  // Hora que a página não escreve: sai.
                  {
                    jogo: 'Time C x Time D',
                    data: '2027-03-03',
                    hora: '18:00',
                    canais: []
                  }
                ]
              })
            }
          }
        ],
        usage: { prompt_tokens: 9000, total_tokens: 9100 }
      })
    })
    try {
      const result = await runWeeklyGames('houdini', now)
      expect(result).toMatchObject({
        mode: 'catalog',
        weekStart: '2027-03-01',
        games: 1,
        withChannel: 1,
        stoppedByBudget: false,
        errorCount: 0
      })
      // O resultado por campeonato, para a tela do Houdini.
      expect(
        'byChampionship' in result &&
          result.byChampionship.find((c) => c.championship === championship)
      ).toMatchObject({
        bars: 1,
        always: false,
        footballData: false,
        games: 1,
        searchGames: 1,
        pages: 1,
        error: null
      })
      expect(calls).toContain('página')
      // Sem nenhum bar que os passe, os de sempre entram e são procurados.
      const always =
        'byChampionship' in result
          ? result.byChampionship.filter((c) => c.always)
          : []
      expect(always.map((c) => c.championship).sort()).toEqual([
        'Brasileirão Série A',
        'Copa do Brasil',
        'Libertadores',
        'NFL',
        'Paulistão'
      ])
      for (const name of ['NFL', 'Paulistão'])
        expect(calls).toContain(
          `busca: ${name} jogos desta semana onde assistir 01/03 a 07/03 2027`
        )
      const rows = await db
        .select()
        .from(weeklyGame)
        .where(eq(weeklyGame.weekStart, '2027-03-01'))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        title: 'Time A × Time B',
        championship,
        channels: ['Premiere'],
        channelConfirmed: true
      })
      // 20:30 de Brasília é 23:30 UTC.
      expect(rows[0]?.startsAt.toISOString()).toBe('2027-03-03T23:30:00.000Z')
      const [run] = await db
        .select()
        .from(aiRun)
        .where(
          and(eq(aiRun.feature, 'weekly_games'), eq(aiRun.variant, 'catalog'))
        )
        .orderBy(aiRun.createdAt)
      // Busca (US$ 0,007 cada) + página + modelo entram no custo da linha.
      expect(run?.costUsd ?? 0).toBeGreaterThan(0.007)
      expect(run?.userId).toBeNull()

      // Rodar de novo na mesma semana é a passada do canal: nada sem canal.
      const again = await runWeeklyGames('houdini', now)
      expect(again).toMatchObject({ mode: 'channels', games: 0 })
      // O cron desligado (padrão) não faz nada.
      expect(await runWeeklyGames('cron', now)).toEqual({
        skipped: 'desligada'
      })
    } finally {
      spy.mockRestore()
      keys.CF_ACCOUNT_ID = previousAccount
      delete process.env.CLOUDFLARE_API_TOKEN
      await db.delete(weeklyGame).where(eq(weeklyGame.weekStart, '2027-03-01'))
      await db.delete(aiRun).where(eq(aiRun.feature, 'weekly_games'))
      await seeded.cleanup()
      await db.delete(bar).where(eq(bar.id, seeded.barId))
      const ids = added.map((s) => s.id)
      if (ids.length) await db.delete(sport).where(inArray(sport.id, ids))
    }
  }
)

integrationTest(
  'ligas de toda semana entram pelo calendário, sem busca, e variações contam uma vez (WEB-581)',
  async () => {
    // Uma segunda de 2027 só deste teste.
    const now = new Date('2027-04-05T12:00:00Z')
    const seeded = await seedBar('pro', 'active', null)
    const { db } = seeded
    const added = await db
      .insert(sport)
      .values(
        [
          { name: 'Futebol', slug: 'futebol' },
          { name: 'Futebol Americano', slug: 'futebol-americano' }
        ].map((s) => ({ ...s, id: crypto.randomUUID() }))
      )
      .onConflictDoNothing()
      .returning({ id: sport.id })
    const futebol = await db.query.sport.findFirst({
      where: (t, o) => o.eq(t.slug, 'futebol')
    })
    const publish = (championship: string, day: string) =>
      db.insert(event).values({
        barId: seeded.barId,
        sportId: futebol?.id as string,
        championship,
        startsAt: new Date(`${day}T22:00:00Z`)
      })
    await publish('Final - Copa do Brasil', '2027-04-01')
    await publish('Copa do Brasil', '2027-04-02')
    await publish('Campeonato Espanhol', '2027-04-03')
    const keys = env as {
      CF_ACCOUNT_ID?: string
      FOOTBALL_DATA_API_KEY?: string
    }
    const previous = { ...keys }
    keys.CF_ACCOUNT_ID = 'contadublada'
    keys.FOOTBALL_DATA_API_KEY = 'chave-dublada'
    process.env.CLOUDFLARE_API_TOKEN = 'token-dublado'
    const real = globalThis.fetch
    const searches: string[] = []
    const calendars: string[] = []
    const match = (code: string, home: string, away: string, day: string) => ({
      utcDate: `${day}T19:00:00Z`,
      status: 'TIMED',
      competition: { code },
      homeTeam: { name: home },
      awayTeam: { name: away }
    })
    const spy = spyOn(globalThis, 'fetch').mockImplementation(((
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1]
    ) => {
      const url = String(input instanceof Request ? input.url : input)
      const json = (body: unknown) =>
        Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))
      if (url.includes('football-data')) {
        calendars.push(new URL(url).searchParams.get('competitions') ?? '')
        return json({
          matches: [
            match('CL', 'Arsenal FC', 'Inter', '2027-04-06'),
            match('PL', 'Everton FC', 'Fulham FC', '2027-04-10'),
            match('PD', 'Sevilla FC', 'Girona FC', '2027-04-11')
          ]
        })
      }
      if (url.includes('/ai/websearch/')) {
        searches.push(JSON.parse(String(init?.body)).query)
        return json({ success: true, result: { items: [] } })
      }
      if (url.includes('api.cloudflare.com'))
        throw new Error(`rede de verdade no teste: ${url}`)
      return real(input, init)
    }) as typeof fetch)
    setAiBinding({
      run: async () => {
        throw new Error('sem página, o modelo não é chamado')
      }
    })
    try {
      const result = await runWeeklyGames('houdini', now)
      if (!('byChampionship' in result)) throw new Error('não montou')
      expect(result).toMatchObject({ mode: 'catalog', games: 3, errorCount: 0 })
      // Uma chamada só, com as três ligas.
      expect(calendars).toHaveLength(1)
      expect(calendars[0]?.split(',')).toEqual(
        expect.arrayContaining(['CL', 'PL', 'PD'])
      )
      const run = (name: string) =>
        result.byChampionship.filter((c) => c.championship === name)
      expect(run('Champions League')).toMatchObject([
        { calendarOnly: true, footballData: true, bars: 0, games: 1 }
      ])
      expect(run('Premier League')).toMatchObject([
        { calendarOnly: true, games: 1 }
      ])
      // A que o bar passa vale pelo escopo, com o nome dele.
      expect(run('Campeonato Espanhol')).toMatchObject([
        { calendarOnly: false, footballData: true, bars: 1, games: 1 }
      ])
      expect(run('La Liga')).toEqual([])
      // As duas grafias são uma vaga, um bar e uma busca.
      expect(run('Final - Copa do Brasil')).toEqual([])
      expect(run('Copa do Brasil')).toMatchObject([{ bars: 1, always: true }])
      expect(searches.filter((q) => /copa do brasil/i.test(q))).toHaveLength(1)
      // Nenhuma busca paga para as que só vêm do calendário; a do bar tem.
      const free = /champions|premier|arsenal|everton/i
      expect(searches.filter((q) => free.test(q))).toEqual([])
      expect(searches.some((q) => q.startsWith('Sevilla x Girona'))).toBe(true)

      // A passada de quinta também não gasta com elas.
      searches.length = 0
      await runWeeklyGames('houdini', now)
      expect(searches).toHaveLength(1)
      expect(searches[0]).toContain('Sevilla')
    } finally {
      spy.mockRestore()
      keys.CF_ACCOUNT_ID = previous.CF_ACCOUNT_ID
      keys.FOOTBALL_DATA_API_KEY = previous.FOOTBALL_DATA_API_KEY
      delete process.env.CLOUDFLARE_API_TOKEN
      await db.delete(weeklyGame).where(eq(weeklyGame.weekStart, '2027-04-05'))
      await db.delete(aiRun).where(eq(aiRun.feature, 'weekly_games'))
      await seeded.cleanup()
      const ids = added.map((s) => s.id)
      if (ids.length) await db.delete(sport).where(inArray(sport.id, ids))
    }
  }
)
