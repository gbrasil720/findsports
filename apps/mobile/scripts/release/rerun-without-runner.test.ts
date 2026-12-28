import { describe, expect, test } from 'bun:test'
import { decide } from './rerun-without-runner'

const NO_RUNNER = [
  'The job was not acquired by Runner of type hosted even after multiple attempts'
]
const run = (over = {}) => ({
  status: 'completed',
  conclusion: 'cancelled',
  run_attempt: 1,
  ...over
})

describe('decide', () => {
  test('sem máquina relança', () => {
    expect(decide(run(), [NO_RUNNER], true)).toBe('rerun')
  })
  test('em andamento espera; passou, acaba', () => {
    expect(decide(run({ status: 'queued' }), [], true)).toBe('wait')
    expect(decide(run({ conclusion: 'success' }), [], true)).toBe('done')
  })
  test('erro de verdade não relança, nem junto com falta de máquina', () => {
    expect(decide(run(), [['Process completed with exit code 1.']], true)).toBe(
      'done'
    )
    expect(decide(run(), [NO_RUNNER, []], true)).toBe('done')
  })
  test('cancelada à mão, sem anotação de job, não relança', () => {
    expect(decide(run(), [], true)).toBe('done')
  })
  test('run mais nova ganha: relançar a velha a cancelaria', () => {
    expect(decide(run(), [NO_RUNNER], false)).toBe('done')
  })
  test('desiste no teto', () => {
    expect(decide(run({ run_attempt: 12 }), [NO_RUNNER], true)).toBe('give-up')
  })
})
