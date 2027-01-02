import { expect, test } from 'bun:test'
import { bolacha } from './bolacha'

test('bolacha: dois times, time sem cor, GP e nada', () => {
  // Flamengo × Corinthians
  expect(bolacha(['Q17479', 'Q35933'])).toEqual({
    sides: [
      ['#c8102e', '#12120f'],
      ['#12120f', '#ffffff']
    ]
  })
  expect(bolacha(['Q17479', 'sem-cor'])).toEqual({
    sides: [
      ['#c8102e', '#12120f'],
      ['#8a8980', '#ffffff']
    ]
  })
  expect(bolacha(['f1:gp:ae-2009'])).toHaveProperty('track')
  expect(bolacha(['sem-cor', null])).toBeNull()
  expect(bolacha(['Q17479'])).toBeNull()
  expect(bolacha([])).toBeNull()
})
