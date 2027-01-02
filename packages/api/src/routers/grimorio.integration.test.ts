import { expect, test } from 'bun:test'
import { sql } from '@findsports_oficial/db'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load } from './integration-seed'

/**
 * Grimório (WEB-384): mudar um feitiço deixa a linha com antes e depois, e a
 * tabela recusa reescrever o que foi gravado.
 */

const integrationTest = isDisposableTestDatabase() ? test : test.skip

const KEY = 'rating.public_display'

integrationTest(
  'feitiço lançado e desfeito fica no Grimório com antes e depois',
  async () => {
    const { appRouter } = await load()
    const { resetAppConfig } = await import('../lib/app-config')
    const adminId = crypto.randomUUID()
    const caller = appRouter.createCaller(contextFor(adminId, 'admin'))

    try {
      await resetAppConfig(KEY)
      await caller.appConfig.set({ key: KEY, value: true })
      await caller.appConfig.reset({ key: KEY })

      const { entries } = await caller.grimorio.list({
        targetType: 'config',
        targetId: KEY,
        actorId: adminId
      })
      expect(entries).toHaveLength(2)
      // Pelo tipo: no mesmo milissegundo a ordem é a do id.
      const entry = (kind: string) => entries.find((e) => e.kind === kind)
      expect(entry('config.set')).toMatchObject({
        actorName: 'Conta admin',
        before: { padrao: true },
        after: { value: true }
      })
      expect(entry('config.reset')).toMatchObject({
        before: { value: true },
        after: { padrao: true }
      })
    } finally {
      await resetAppConfig(KEY)
    }
  }
)

integrationTest('o Grimório recusa UPDATE e DELETE', async () => {
  const { db } = await load()
  const { recordAdminAction } = await import(
    '@findsports_oficial/db/admin-action'
  )
  const targetId = crypto.randomUUID()
  await recordAdminAction({
    kind: 'user.ban',
    actorId: 'a',
    actorName: 'A',
    targetType: 'user',
    targetId,
    targetLabel: 'x@integration.invalid'
  })

  // O Drizzle embrulha o erro do Postgres; a mensagem da trigger vem no `cause`.
  const refused = async (query: ReturnType<typeof sql>) => {
    const error = await (async () => db.execute(query))().then(
      () => null,
      (e: Error & { cause?: Error }) => e
    )
    return error?.cause?.message ?? error?.message ?? 'aceitou'
  }
  expect(
    await refused(
      sql`UPDATE admin_action SET target_label = 'outro' WHERE target_id = ${targetId}`
    )
  ).toMatch(/só aceita INSERT/)
  expect(
    await refused(sql`DELETE FROM admin_action WHERE target_id = ${targetId}`)
  ).toMatch(/só aceita INSERT/)
})

integrationTest('grimorio.list é só de admin', async () => {
  const { appRouter } = await load()
  const caller = appRouter.createCaller(contextFor(crypto.randomUUID(), 'pub'))
  await expect(caller.grimorio.list({})).rejects.toThrow()
})

integrationTest('a paginação não pula nem repete linha', async () => {
  const { appRouter } = await load()
  const { recordAdminAction } = await import(
    '@findsports_oficial/db/admin-action'
  )
  const targetId = crypto.randomUUID()
  for (let i = 0; i < 5; i++) {
    await recordAdminAction({
      kind: 'user.unban',
      actorId: 'a',
      actorName: 'A',
      targetType: 'user',
      targetId,
      targetLabel: `linha ${i}`
    })
  }
  const caller = appRouter.createCaller(
    contextFor(crypto.randomUUID(), 'admin')
  )
  const seen: string[] = []
  let cursor: string | null = null
  do {
    const page = await caller.grimorio.list({ targetId, limit: 2, cursor })
    seen.push(...page.entries.map((e) => e.targetLabel))
    cursor = page.nextCursor
  } while (cursor)
  // No mesmo milissegundo a ordem é a do id: o que importa é cada linha
  // aparecer uma vez só.
  expect([...seen].sort()).toEqual([
    'linha 0',
    'linha 1',
    'linha 2',
    'linha 3',
    'linha 4'
  ])
})

integrationTest(
  'a busca acha pelo alvo e por quem fez, e "Quem" filtra o admin',
  async () => {
    const { appRouter } = await load()
    const { recordAdminAction } = await import(
      '@findsports_oficial/db/admin-action'
    )
    const tag = crypto.randomUUID().slice(0, 8)
    const ana = `ana-${tag}`
    const bia = `bia-${tag}`
    const rows = [
      { actorId: ana, actorName: `Ana ${tag}`, targetLabel: `bar 100%_${tag}` },
      {
        actorId: bia,
        actorName: `Bia ${tag}`,
        targetLabel: `x@${tag}.invalid`
      },
      { actorId: bia, actorName: `Bia ${tag}`, targetLabel: `bar 100x ${tag}` }
    ]
    for (const row of rows) {
      await recordAdminAction({
        ...row,
        kind: 'bar.take_off_air',
        targetType: 'bar',
        targetId: crypto.randomUUID()
      })
    }
    const caller = appRouter.createCaller(
      contextFor(crypto.randomUUID(), 'admin')
    )
    const labels = async (input: Parameters<typeof caller.grimorio.list>[0]) =>
      (await caller.grimorio.list(input)).entries.map((e) => e.targetLabel)

    // Pelo alvo, sem diferença de maiúscula, e `%`/`_` valem como letra.
    expect(await labels({ q: `BAR 100%_${tag}` })).toEqual([`bar 100%_${tag}`])
    // Por quem fez.
    expect((await labels({ q: `bia ${tag}` })).sort()).toEqual(
      [`bar 100x ${tag}`, `x@${tag}.invalid`].sort()
    )
    // "Quem" junto com a busca.
    expect(await labels({ q: tag, actorId: ana })).toEqual([`bar 100%_${tag}`])

    const actors = await caller.grimorio.actors()
    expect(actors.filter((a) => a.id === ana || a.id === bia)).toEqual([
      { id: ana, name: `Ana ${tag}` },
      { id: bia, name: `Bia ${tag}` }
    ])
  }
)

integrationTest('o filtro de alvos acha cada chave pedida', async () => {
  const { appRouter } = await load()
  const { recordAdminAction } = await import(
    '@findsports_oficial/db/admin-action'
  )
  const actorId = crypto.randomUUID()
  for (const key of ['k1', 'k2', 'k3']) {
    await recordAdminAction({
      kind: 'config.set',
      actorId,
      actorName: 'A',
      targetType: 'config',
      targetId: `${actorId}:${key}`,
      targetLabel: key
    })
  }
  const caller = appRouter.createCaller(
    contextFor(crypto.randomUUID(), 'admin')
  )
  const { entries } = await caller.grimorio.list({
    actorId,
    targetIds: [`${actorId}:k1`, `${actorId}:k3`]
  })
  expect(entries.map((e) => e.targetLabel).sort()).toEqual(['k1', 'k3'])
})
