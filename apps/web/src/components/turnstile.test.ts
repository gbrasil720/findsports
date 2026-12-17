import { expect, test } from 'bun:test'

import { createTokenGate } from './turnstile'

const pending = Symbol('pendente')
const settled = (p: Promise<unknown>) =>
  Promise.race([p, new Promise((r) => setTimeout(() => r(pending), 20))])

// WEB-254: o envio feito antes de o Turnstile responder tem de esperar o
// token, e não mandar o header vazio.
test('quem envia antes do token espera por ele', async () => {
  const gate = createTokenGate()
  const waiting = gate.wait()
  gate.set('token-1')
  expect(await waiting).toBe('token-1')
  expect(await gate.wait()).toBe('token-1')
})

// WEB-566: sem prazo que solte o envio vazio; ele espera o token ou a falha.
test('sem token, o envio continua esperando', async () => {
  const gate = createTokenGate()
  expect(await settled(gate.wait())).toBe(pending)
})

test('falha do Turnstile solta quem espera, sem token', async () => {
  const gate = createTokenGate()
  const waiting = gate.wait()
  gate.fail()
  expect(await waiting).toBeUndefined()
  expect(gate.failed).toBe(true)
  // Depois da falha, um novo envio também sai na hora.
  expect(await gate.wait()).toBeUndefined()
})

test('reset depois da falha volta a esperar o token novo', async () => {
  const gate = createTokenGate()
  gate.fail()
  gate.reset()
  expect(gate.failed).toBe(false)
  const waiting = gate.wait()
  expect(await settled(waiting)).toBe(pending)
  gate.set('token-2')
  expect(await waiting).toBe('token-2')
})

test('depois do reset o token usado não é reaproveitado', async () => {
  const gate = createTokenGate()
  gate.set('token-1')
  gate.reset()
  expect(await settled(gate.wait())).toBe(pending)
})

test('token vencido some e o envio espera o próximo', async () => {
  const gate = createTokenGate()
  gate.set('token-1')
  gate.set(undefined)
  expect(await settled(gate.wait())).toBe(pending)
})
