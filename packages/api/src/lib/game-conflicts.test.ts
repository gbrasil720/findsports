import { expect, test } from 'bun:test'
import { findConflicts, gameConflict, type KnownGame } from './game-conflicts'

/** WEB-582: os casos reais de dezembro de 2026, a regra e o que ela não pega. */

let n = 0
/** "nome#id" é um time do catálogo; sem `#`, nome solto. */
function game(
  sides: string[],
  at: string,
  extra: Partial<KnownGame> = {}
): KnownGame {
  return {
    source: 'bar',
    id: `jogo-${n++}`,
    barId: 'outro',
    sportId: 'futebol',
    championship: 'Campeonato',
    title: sides.map((s) => s.split('#')[0]).join(' × '),
    startsAt: new Date(`${at}:00-03:00`),
    sides: sides.map((s) => {
      const [name = '', id = null] = s.split('#')
      return { name, id }
    }),
    ...extra
  }
}

test('outro horário, mesmo em texto livre ou virando o dia', () => {
  expect(
    gameConflict(
      game(['PSG', 'Sundowns FC'], '2026-12-16T15:00'),
      game(['PSG', 'Mamelodi Sundowns'], '2026-12-16T13:00')
    )
  ).toBe('time')
  expect(
    gameConflict(
      game(['Bears#1', 'Bills#2'], '2026-12-20T00:20'),
      game(['Bills#2', 'Bears#1'], '2026-12-19T22:20')
    )
  ).toBe('time')
})

test('outro adversário no mesmo horário', () => {
  expect(
    gameConflict(
      game(['Aston Villa#1', 'Manchester United#2'], '2026-12-08T17:00'),
      game(['Aston Villa#1', 'PSG#3'], '2026-12-08T17:00')
    )
  ).toBe('opponent')
})

test('o mesmo jogo, ou jogos que não se tocam, não avisam', () => {
  const at = '2026-12-16T19:00'
  const base = game(['Vasco#1', 'Atlético Mineiro#2'], at)
  // Mando trocado; adversário escrito de um jeito que o catálogo não conhece.
  expect(
    gameConflict(base, game(['Atlético Mineiro#2', 'Vasco#1'], at))
  ).toBeNull()
  expect(gameConflict(base, game(['Vasco', 'Galo'], at))).toBeNull()
  // Só uma palavra igual não é o mesmo time.
  expect(
    gameConflict(
      game(['Manchester City', 'Arsenal'], at),
      game(['Manchester United', 'Everton'], '2026-12-16T16:00')
    )
  ).toBeNull()
  // Outro dia, outro esporte, feminino e prova sem confronto.
  expect(
    gameConflict(base, game(['Vasco#1', 'Bahia#4'], '2026-12-17T19:00'))
  ).toBeNull()
  expect(
    gameConflict(
      base,
      game(['Vasco#1', 'Bahia#4'], '2026-12-16T16:00', { sportId: 'basquete' })
    )
  ).toBeNull()
  expect(
    gameConflict(
      base,
      game(['Vasco#1', 'Bahia#4'], '2026-12-16T16:00', {
        championship: 'Brasileirão Feminino'
      })
    )
  ).toBeNull()
  expect(
    gameConflict(
      game(['GP de São Paulo#9'], '2026-11-08T11:00'),
      game(['GP de São Paulo#9'], '2026-11-08T14:00')
    )
  ).toBeNull()
})

test('dois jogos do mesmo time no dia: NBA em noites seguidas e Copinha', () => {
  const lakers = game(['Lakers#1', 'Nuggets#2'], '2027-01-12T00:30')
  expect(
    gameConflict(lakers, game(['Lakers#1', 'Suns#3'], '2027-01-12T22:00'))
  ).toBeNull()
  // O mesmo confronto continua sendo erro: "1:30" de quem quis dizer 21:30.
  expect(
    gameConflict(
      game(['Flamengo#1', 'Vasco#2'], '2027-01-20T01:30'),
      game(['Flamengo#1', 'Vasco#2'], '2027-01-20T21:30')
    )
  ).toBe('time')
  // Até 12 h, também com outro adversário.
  expect(
    gameConflict(lakers, game(['Lakers#1', 'Suns#3'], '2027-01-12T12:30'))
  ).toBe('time')

  const paulista = game(['São Paulo#1', 'Santos#2'], '2027-01-16T18:30', {
    championship: 'Paulistão'
  })
  const base = (championship: string) =>
    game(['São Paulo#1', 'Ceará#3'], '2027-01-16T15:00', { championship })
  for (const championship of [
    'Copinha',
    'Copa São Paulo de Futebol Júnior',
    'Copa SP',
    'Paulista Sub-20',
    'Paulistão Fem.',
    "Women's Champions League"
  ])
    expect(gameConflict(paulista, base(championship))).toBeNull()
  // A Copinha de um bar e a de outro continuam o mesmo jogo.
  expect(
    gameConflict(
      base('Copinha'),
      game(['São Paulo#1', 'Ceará#3'], '2027-01-16T16:00', {
        championship: 'Copa São Paulo Sub-20'
      })
    )
  ).toBe('time')
})

test('a lista que concorda vale mais que outro bar, e o repetido sai um só', () => {
  const certo = ['PSG#1', 'Mamelodi Sundowns#2']
  const lista = game(certo, '2026-12-16T13:00', { source: 'list', barId: null })
  const errado = game(certo, '2026-12-16T15:00')
  const outroCerto = game(certo, '2026-12-16T13:00')

  expect(findConflicts(outroCerto, [errado, lista])).toEqual([])
  const found = findConflicts(errado, [outroCerto, lista])
  expect(found).toMatchObject([{ source: 'list', conflict: 'time' }])
  // Sem a lista, os dois bares se avisam.
  expect(findConflicts(outroCerto, [errado])).toHaveLength(1)
})
