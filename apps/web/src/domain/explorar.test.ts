import { describe, expect, test } from 'bun:test'
import {
  abertoAgora,
  type BarDoJogo,
  type BarSemJogo,
  baresDoJogo,
  baresSemJogo,
  diaPorExtenso,
  diasDaRegua,
  distancia,
  estadoDoJogo,
  type JogoDaRegua,
  jogoInicial,
  jogosDaBusca,
  jogosDoDia,
  proximoDia,
  regua,
  siglaDoTime
} from './explorar'

const bar = (over: Partial<BarDoJogo>): BarDoJogo => ({
  eventId: 'e',
  barId: 'b',
  name: 'Bar',
  neighborhood: 'Pinheiros',
  photoUrl: null,
  latitude: 0,
  longitude: 0,
  distanceKm: 1,
  elite: false,
  amenities: [],
  onBigScreen: false,
  withSound: false,
  offer: null,
  rating: null,
  closes: null,
  attendanceEnabled: true,
  going: null,
  classic: null,
  ...over
})
// 21:30 e 23:00 de Brasília em 7/11/2026 (UTC-3).
const jogo = (
  key: string,
  startsAt: string,
  bars: BarDoJogo[] = []
): JogoDaRegua => ({
  key,
  title: key,
  championship: 'Brasileirão',
  startsAt,
  endsAt: null,
  bars
})

describe('explorar', () => {
  test('dias da régua: a semana a partir de hoje, e o dia do link além dela', () => {
    expect(diasDaRegua('2026-11-05').map((d) => d.rotulo)).toEqual([
      'Hoje',
      'Amanhã',
      'Sáb 7',
      'Dom 8',
      'Seg 9',
      'Ter 10',
      'Qua 11'
    ])
    // O link de um dia além da semana entra no fim; dia passado e da semana, não.
    expect(diasDaRegua('2026-11-05', '2026-11-20').at(-1)).toEqual({
      day: '2026-11-20',
      rotulo: 'Sex 20'
    })
    expect(diasDaRegua('2026-11-05', '2026-11-01')).toHaveLength(7)
    expect(diasDaRegua('2026-11-05', '2026-11-08')).toHaveLength(7)
    expect(diasDaRegua('2026-11-05', '2026-99-99')).toHaveLength(7)
    expect(diasDaRegua('2026-11-05', '2027-02-30')).toHaveLength(7)
  })

  test('estado e jogo inicial: o ao vivo antes do próximo', () => {
    const now = Date.parse('2026-11-08T00:45:00Z') // 21:45 de Brasília
    const fla = jogo('Fla × Pal', '2026-11-08T00:30:00Z')
    const nba = jogo('Lakers × Celtics', '2026-11-08T02:00:00Z')
    const velho = jogo('Real × City', '2026-11-07T20:00:00Z')
    expect(estadoDoJogo(fla, now)).toBe('live')
    expect(estadoDoJogo(nba, now)).toBe('next')
    expect(estadoDoJogo(velho, now)).toBe('past')
    expect(jogoInicial([velho, nba, fla], undefined, now)?.key).toBe(
      'Fla × Pal'
    )
    expect(jogoInicial([velho, nba, fla], 'Real × City', now)?.key).toBe(
      'Real × City'
    )
  })

  test('régua: 16h às 2h e faixa nova quando os jogos se cruzam', () => {
    const r = regua(
      [
        jogo('a', '2026-11-08T00:30:00Z'),
        jogo('b', '2026-11-08T01:00:00Z'),
        jogo('c', '2026-11-08T04:00:00Z')
      ],
      '2026-11-07',
      Date.parse('2026-11-07T23:00:00Z')
    )
    expect(r.horas[0]?.hora).toBe(16)
    expect(r.horas.at(-1)?.hora).toBe(4) // o jogo da 1h vai até as 4h
    expect(r.faixas.map((f) => f.lane)).toEqual([0, 1, 0])
    expect(r.agora).not.toBeNull()
  })

  test('régua: o jogo de ontem que segue rolando começa antes da meia-noite', () => {
    const r = regua(
      [jogo('a', '2026-11-08T01:30:00Z')], // 22:30 de 7/11
      '2026-11-08',
      Date.parse('2026-11-08T03:30:00Z') // 00:30 de 8/11
    )
    expect(r.horas.slice(0, 3).map((h) => h.hora)).toEqual([22, 23, 0])
    const [faixa] = r.faixas
    expect(r.agora).toBeGreaterThan(faixa?.left ?? 0)
    expect(r.agora).toBeLessThan((faixa?.left ?? 0) + (faixa?.width ?? 0))
    // Num dia que ainda não chegou, sem a linha do "agora".
    expect(
      regua([], '2026-11-09', Date.parse('2026-11-08T03:30:00Z')).agora
    ).toBeNull()
  })

  test('filtro, busca e ordem dos bares de um jogo', () => {
    const j = jogo('Fla × Pal', '2026-11-08T00:30:00Z', [
      bar({ barId: 'perto', distanceKm: 0.4, amenities: [1] }),
      bar({
        barId: 'cheio',
        distanceKm: 2,
        amenities: [1, 4],
        going: { count: 30, initials: [] }
      }),
      bar({ barId: 'oferta', name: 'Zé', distanceKm: 1, offer: 'Chopp' })
    ])
    const ids = (o: Parameters<typeof baresDoJogo>[1]) =>
      baresDoJogo(j, o).map((b) => b.barId)
    const base = {
      amenities: [],
      oferta: false,
      busca: '',
      ordem: 'perto' as const
    }
    expect(ids(base)).toEqual(['perto', 'oferta', 'cheio'])
    expect(ids({ ...base, ordem: 'gente' })[0]).toBe('cheio')
    expect(ids({ ...base, amenities: [1, 4] })).toEqual(['cheio'])
    expect(ids({ ...base, oferta: true })).toEqual(['oferta'])
    expect(ids({ ...base, busca: 'ze' })).toEqual(['oferta'])
    expect(ids({ ...base, busca: 'fla' })).toHaveLength(3)
    expect(jogosDaBusca([j], 'palmeiras')).toHaveLength(0)
    expect(jogosDaBusca([j], 'zé')).toHaveLength(1)
  })

  test('na ordem padrão o Elite do clássico vem antes', () => {
    const classic = { reason: 'Fla × Pal', ruleVersion: 1 }
    const j = jogo('Fla × Pal', '2026-11-08T00:30:00Z', [
      bar({ barId: 'perto', distanceKm: 0.2 }),
      bar({ barId: 'pro', distanceKm: 0.5, classic }),
      bar({ barId: 'elite', distanceKm: 3, elite: true, classic })
    ])
    const base = { amenities: [], oferta: false, busca: '' }
    expect(
      baresDoJogo(j, { ...base, ordem: 'perto' }).map((b) => b.barId)
    ).toEqual(['elite', 'perto', 'pro'])
    expect(baresDoJogo(j, { ...base, ordem: 'gente' })[0]?.barId).toBe('perto')
  })

  test('distância em metros ou km', () => {
    expect(distancia(0.45)).toBe('450 m')
    expect(distancia(1.234)).toBe('1,2 km')
  })

  test('sem jogo: filtros da tela, perto primeiro, e a oferta os tira', () => {
    const quieto = (over: Partial<BarSemJogo>): BarSemJogo => ({
      barId: 'q',
      name: 'Bar',
      neighborhood: 'Pinheiros',
      photoUrl: null,
      latitude: 0,
      longitude: 0,
      distanceKm: 1,
      amenities: [],
      opening: null,
      ...over
    })
    const bares = [
      quieto({ barId: 'longe', distanceKm: 2, amenities: [1] }),
      quieto({ barId: 'perto', distanceKm: 0.3, name: 'Boteco do Zé' })
    ]
    const base = { amenities: [], oferta: false, busca: '' }
    expect(baresSemJogo(bares, base).map((b) => b.barId)).toEqual([
      'perto',
      'longe'
    ])
    expect(
      baresSemJogo(bares, { ...base, amenities: [1] }).map((b) => b.barId)
    ).toEqual(['longe'])
    expect(
      baresSemJogo(bares, { ...base, busca: 'boteco ze' }).map((b) => b.barId)
    ).toEqual([])
    expect(
      baresSemJogo(bares, { ...base, busca: 'do zé' }).map((b) => b.barId)
    ).toEqual(['perto'])
    expect(baresSemJogo(bares, { ...base, oferta: true })).toEqual([])
  })

  test('aberto agora pelo horário do bar', () => {
    expect(abertoAgora(null)).toBeNull()
    expect(abertoAgora({ open: true, closes: '02:00', opens: null })).toBe(
      'Aberto até 02:00'
    )
    expect(
      abertoAgora({
        open: false,
        closes: null,
        opens: { day: 'hoje', time: '17:00' }
      })
    ).toBe('Abre hoje às 17:00')
  })
})

describe('jogos do dia sem bar por perto (WEB-578)', () => {
  const doDia = (key: string, startsAt: string) => ({
    key,
    title: key,
    sides: null,
    badges: [null, null] as [null, null],
    championship: 'Copa',
    startsAt
  })
  const now = Date.parse('2026-12-25T22:23:00Z')

  test('ao vivo primeiro, depois por horário, e o que acabou sai', () => {
    const lista = jogosDoDia(
      [
        doDia('tarde', '2026-12-26T01:00:00Z'),
        doDia('noite', '2026-12-25T23:00:00Z'),
        doDia('vivo-2', '2026-12-25T22:10:00Z'),
        // O fim é exclusivo: 3 h depois do início já acabou.
        doDia('acabou', '2026-12-25T19:23:00Z'),
        doDia('vivo-1', '2026-12-25T19:24:00Z')
      ],
      now
    )
    expect(lista.map((j) => [j.jogo.key, j.aoVivo])).toEqual([
      ['vivo-1', true],
      ['vivo-2', true],
      ['noite', false],
      ['tarde', false]
    ])
  })

  test('sigla: três letras, sem acento nem espaço', () => {
    expect(siglaDoTime('São Paulo')).toBe('SAO')
    expect(siglaDoTime('Ceará')).toBe('CEA')
    expect(siglaDoTime('LA Lakers')).toBe('LAL')
    expect(siglaDoTime('Ásia')).toBe('ASI')
  })

  test('o dia no meio da frase', () => {
    expect(diaPorExtenso('2026-12-25', '2026-12-25')).toBe('hoje')
    expect(diaPorExtenso('2026-12-26', '2026-12-25')).toBe('amanhã')
    expect(diaPorExtenso('2026-12-27', '2026-12-25')).toBe('domingo, 27')
    expect(diaPorExtenso('2027-01-01', '2026-12-25')).toBe('sexta, 1')
  })

  test('o próximo dia com jogo', () => {
    expect(proximoDia('2026-12-26', '2026-12-25')).toEqual({
      frase: 'O próximo é amanhã, sábado.',
      botao: 'Ver jogos de amanhã'
    })
    expect(proximoDia('2026-12-27', '2026-12-25')).toEqual({
      frase: 'O próximo é domingo, 27.',
      botao: 'Ver jogos de domingo'
    })
  })
})
