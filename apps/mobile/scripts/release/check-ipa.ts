/*
 * Confere o .ipa antes de mandar à Apple o que o processamento dela recusaria
 * depois do upload (o ITMS-90683 da build 1: o binário usava o CoreMotion e o
 * Info.plist não tinha o NSMotionUsageDescription).
 *
 *   bun apps/mobile/scripts/release/check-ipa.ts <app.ipa> <versão esperada>
 *
 * Imprime o build number (CFBundleVersion) na última linha; problema sai com 1.
 * Só macOS: usa unzip, plutil, nm e security.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { $ } from 'bun'

// Classe Objective-C usada pelo binário → texto de permissão que a Apple
// exige. ponytail: lista à mão das APIs que pedem permissão; módulo nativo
// novo que use outra (HealthKit, Bluetooth…) entra aqui, senão a Apple pega
// só no processamento, e o job ainda fica vermelho no wait-processing.
export const PURPOSE_KEYS: Record<string, string[]> = {
  CLLocationManager: ['NSLocationWhenInUseUsageDescription'],
  CMMotionManager: ['NSMotionUsageDescription'],
  CMMotionActivityManager: ['NSMotionUsageDescription'],
  CMPedometer: ['NSMotionUsageDescription'],
  CNContactStore: ['NSContactsUsageDescription'],
  AVCaptureDevice: ['NSCameraUsageDescription'],
  AVAudioRecorder: ['NSMicrophoneUsageDescription'],
  PHPhotoLibrary: ['NSPhotoLibraryUsageDescription'],
  EKEventStore: [
    'NSCalendarsUsageDescription',
    'NSCalendarsFullAccessUsageDescription'
  ],
  EKReminder: ['NSRemindersUsageDescription'],
  LAContext: ['NSFaceIDUsageDescription'],
  CBCentralManager: ['NSBluetoothAlwaysUsageDescription'],
  SFSpeechRecognizer: ['NSSpeechRecognitionUsageDescription'],
  ATTrackingManager: ['NSUserTrackingUsageDescription'],
  HKHealthStore: ['NSHealthShareUsageDescription'],
  MPMediaLibrary: ['NSAppleMusicUsageDescription'],
  NFCNDEFReaderSession: ['NFCReaderUsageDescription']
}

export type Ipa = {
  info: Record<string, unknown>
  classes: Set<string>
  hasPrivacyManifest: boolean
  profile: {
    ProvisionedDevices: boolean
    Entitlements: Record<string, unknown>
  }
}

export function findProblems(ipa: Ipa, expectedVersion: string): string[] {
  const problems: string[] = []
  const { info } = ipa
  if (info.CFBundleIdentifier !== 'sh.onside.app')
    problems.push(
      `bundle id ${info.CFBundleIdentifier}, esperado sh.onside.app`
    )
  if (info.CFBundleShortVersionString !== expectedVersion)
    problems.push(
      `versão ${info.CFBundleShortVersionString}, esperada ${expectedVersion} (APP_VERSION não chegou ao app.config.ts?)`
    )
  if (!/^\d+$/.test(String(info.CFBundleVersion ?? '')))
    problems.push(`build number torto: ${info.CFBundleVersion}`)
  // Sem a chave, o TestFlight segura a build em "Missing Compliance".
  if (typeof info.ITSAppUsesNonExemptEncryption !== 'boolean')
    problems.push('falta ITSAppUsesNonExemptEncryption no Info.plist')
  for (const [cls, keys] of Object.entries(PURPOSE_KEYS)) {
    if (!ipa.classes.has(cls)) continue
    for (const key of keys) {
      const text = info[key]
      if (typeof text !== 'string' || text.trim() === '')
        problems.push(`o binário usa ${cls} e falta ${key} no Info.plist`)
    }
  }
  if (!ipa.hasPrivacyManifest)
    problems.push('falta PrivacyInfo.xcprivacy no app (ITMS-91053)')
  if (ipa.profile.ProvisionedDevices)
    problems.push(
      'perfil de provisionamento com aparelhos: é ad hoc ou desenvolvimento, não App Store'
    )
  if (ipa.profile.Entitlements['get-task-allow'] === true)
    problems.push('get-task-allow ligado: build de desenvolvimento')
  return problems
}

async function readIpa(path: string): Promise<Ipa> {
  const dir = mkdtempSync(join(tmpdir(), 'ipa-'))
  try {
    await $`unzip -q ${path} -d ${dir}`
    const payload = join(dir, 'Payload')
    const appName = readdirSync(payload).find((f) => f.endsWith('.app'))
    if (!appName) throw new Error('Payload sem .app')
    const app = join(payload, appName)
    const plist = async (file: string) =>
      JSON.parse(await $`plutil -convert json -o - ${file}`.text())
    const info = await plist(join(app, 'Info.plist'))
    const binaries = [join(app, String(info.CFBundleExecutable))]
    const frameworks = join(app, 'Frameworks')
    for (const fw of readdirSync(frameworks).filter((f) =>
      f.endsWith('.framework')
    ))
      binaries.push(join(frameworks, fw, fw.replace(/\.framework$/, '')))
    const classes = new Set<string>()
    for (const bin of binaries) {
      const out = await $`nm -u ${bin}`.nothrow().text()
      for (const m of out.matchAll(/_OBJC_CLASS_\$_(\w+)/g)) classes.add(m[1])
    }
    const profileXml =
      await $`security cms -D -i ${join(app, 'embedded.mobileprovision')}`.text()
    const profileFile = join(dir, 'profile.plist')
    await Bun.write(profileFile, profileXml)
    // O perfil tem datas e certificados, que não viram JSON: só as duas chaves.
    const extract = (key: string) =>
      $`plutil -extract ${key} json -o - ${profileFile}`.nothrow().quiet()
    const devices = await extract('ProvisionedDevices')
    const entitlements = await extract('Entitlements')
    return {
      info,
      classes,
      hasPrivacyManifest: readdirSync(app).includes('PrivacyInfo.xcprivacy'),
      profile: {
        ProvisionedDevices: devices.exitCode === 0,
        Entitlements: JSON.parse(entitlements.text())
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [path, expected] = process.argv.slice(2)
  if (!path || !expected)
    throw new Error('uso: check-ipa.ts <app.ipa> <versão esperada>')
  const ipa = await readIpa(path)
  const problems = findProblems(ipa, expected)
  for (const p of problems) console.error(`✗ ${p}`)
  if (problems.length) process.exit(1)
  console.error(
    `✓ ${ipa.info.CFBundleShortVersionString} (${ipa.info.CFBundleVersion}), ${ipa.classes.size} classes conferidas`
  )
  console.log(ipa.info.CFBundleVersion)
}
