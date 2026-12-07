import { requireOptionalNativeModule } from 'expo'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import { authClient } from '@/lib/auth-client'

/*
 * App Attest no lugar do Turnstile (iOS). Uma chave por instalação, no Secure
 * Enclave, atestada pela Apple uma vez em `/app-attest/register`; cada envio
 * protegido leva uma asserção dela nos cabeçalhos `x-app-attest-*`
 * (`packages/auth/src/app-attest.ts`). Sem o módulo (Expo Go, simulador,
 * Android) `appAttestSupported` é falso e a tela usa o Turnstile.
 */

type Integrity = {
  isSupported: boolean
  generateKeyAsync(): Promise<string>
  attestKeyAsync(keyId: string, challenge: string): Promise<string>
  generateAssertionAsync(keyId: string, challenge: string): Promise<string>
}

const native =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<Integrity>('ExpoAppIntegrity')
    : null

export const appAttestSupported = !!native?.isSupported

const STORE_KEY = 'onside.appattest'
let registering: Promise<string> | null = null

async function register(integrity: Integrity) {
  const saved = await SecureStore.getItemAsync(STORE_KEY)
  if (saved) return saved
  const keyId = await integrity.generateKeyAsync()
  const challenge = `register:${Date.now()}`
  const attestation = await integrity.attestKeyAsync(keyId, challenge)
  const { error } = await authClient.$fetch('/app-attest/register', {
    method: 'POST',
    body: { keyId, attestation, challenge }
  })
  if (error) throw new Error(`app-attest: ${error.status}`)
  await SecureStore.setItemAsync(STORE_KEY, keyId)
  return keyId
}

/** Registra a chave uma vez; chamado ao abrir a tela, para o envio não esperar. */
export function prepareAppAttest() {
  if (!native) return Promise.reject(new Error('app-attest: indisponível'))
  registering ??= register(native).catch((error) => {
    registering = null
    throw error
  })
  return registering
}

/** O servidor não reconheceu a chave (banco trocado, chave apagada): a próxima nasce de novo. */
export async function forgetAppAttestKey() {
  registering = null
  await SecureStore.deleteItemAsync(STORE_KEY)
}

export async function appAttestHeaders() {
  if (!native) return {}
  const data = `auth:${Date.now()}`
  let keyId = await prepareAppAttest()
  let assertion: string
  try {
    assertion = await native.generateAssertionAsync(keyId, data)
  } catch {
    // Chave inválida no aparelho (backup restaurado em outro iPhone): outra.
    await forgetAppAttestKey()
    keyId = await prepareAppAttest()
    assertion = await native.generateAssertionAsync(keyId, data)
  }
  return {
    'x-app-attest-key': keyId,
    'x-app-attest-assertion': assertion,
    'x-app-attest-data': data
  }
}
