import { expect, test } from 'bun:test'
import { findProblems, type Ipa } from './check-ipa'

const ok = (): Ipa => ({
  info: {
    CFBundleIdentifier: 'sh.onside.app',
    CFBundleShortVersionString: '0.2.0',
    CFBundleVersion: '19',
    ITSAppUsesNonExemptEncryption: false,
    NSMotionUsageDescription: 'Para o mapa seguir você.'
  },
  classes: new Set(['CMMotionManager', 'UIView']),
  hasPrivacyManifest: true,
  profile: { ProvisionedDevices: false, Entitlements: {} }
})

test('build boa passa', () => {
  expect(findProblems(ok(), '0.2.0')).toEqual([])
})

test('pega o ITMS-90683 da build 1: CoreMotion sem o texto', () => {
  const ipa = ok()
  delete ipa.info.NSMotionUsageDescription
  expect(findProblems(ipa, '0.2.0')).toEqual([
    'o binário usa CMMotionManager e falta NSMotionUsageDescription no Info.plist'
  ])
})

test('texto vazio conta como falta', () => {
  const ipa = ok()
  ipa.info.NSMotionUsageDescription = '  '
  expect(findProblems(ipa, '0.2.0')).toHaveLength(1)
})

test('versão diferente da tag, sem compliance, sem manifest e perfil ad hoc', () => {
  const ipa = ok()
  delete ipa.info.ITSAppUsesNonExemptEncryption
  ipa.hasPrivacyManifest = false
  ipa.profile = {
    ProvisionedDevices: true,
    Entitlements: { 'get-task-allow': true }
  }
  expect(findProblems(ipa, '0.3.0')).toHaveLength(5)
})
