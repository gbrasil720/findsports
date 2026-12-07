import { expect, test } from 'bun:test'
import { verifyAssertion, verifyAttestation } from 'node-app-attest'
import { freshChallenge } from './app-attest'
import fixture from './app-attest.fixture.json'

// Atestação e asserção reais da Apple, de outro app (`fixture.source`): o
// que conta aqui é a verificação rodar no nosso runtime (X509 e ECDSA do
// `node:crypto`), não os ids da Onside.
const APP = {
  bundleIdentifier: 'io.uebelacker.AppAttestExample',
  teamIdentifier: 'V8H6LQ9448'
}
const bytes = (base64: string) => Uint8Array.from(Buffer.from(base64, 'base64'))

test('atestação real da Apple passa, e com outro app não', () => {
  const params = {
    ...APP,
    attestation: bytes(fixture.attestation),
    challenge: bytes(fixture.challenge),
    keyId: fixture.keyId
  }
  expect(verifyAttestation(params).environment).toBe('production')
  expect(() =>
    verifyAttestation({ ...params, teamIdentifier: '7FC8UR5N86' })
  ).toThrow('appId does not match')
  expect(() =>
    verifyAttestation({ ...params, challenge: bytes('b3V0cm8=') })
  ).toThrow('nonce does not match')
})

test('asserção vale uma vez: o contador tem de subir', () => {
  const params = {
    ...APP,
    assertion: bytes(fixture.assertion),
    payload: fixture.assertionPayload,
    publicKey: fixture.assertionPublicKey
  }
  expect(verifyAssertion({ ...params, signCount: 0 })).toEqual({ signCount: 1 })
  expect(() => verifyAssertion({ ...params, signCount: 1 })).toThrow(
    'invalid signCount'
  )
  expect(() =>
    verifyAssertion({ ...params, payload: 'outro', signCount: 0 })
  ).toThrow('invalid signature')
})

test('desafio vale 5 minutos e só no formato do propósito', () => {
  const now = 1_800_000_000_000
  expect(freshChallenge(`auth:${now - 60_000}`, 'auth', now)).toBe(true)
  expect(freshChallenge(`auth:${now - 6 * 60_000}`, 'auth', now)).toBe(false)
  expect(freshChallenge(`register:${now}`, 'auth', now)).toBe(false)
  expect(freshChallenge(`auth:${now}x`, 'auth', now)).toBe(false)
})
