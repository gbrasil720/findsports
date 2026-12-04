import { expect, test } from 'bun:test'
import { and, eq, inArray } from '@findsports_oficial/db'
import { aiOverride, aiRun } from '@findsports_oficial/db/schema/ai'
import { user } from '@findsports_oficial/db/schema/auth'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { brasiliaWindows } from '../lib/ai/limits'
import { CHAT_MODELS } from '../lib/ai/models'
import { contextFor, load, refusal } from './integration-seed'

/**
 * Exceções da IA por pessoa (`ai_override`): criar, trocar e remover pelo
 * Houdini (com Grimório), o sorteio do braço e o `runAi` lendo, e o
 * relatório deixando de fora quem teve exceção no período.
 */
const integrationTest = isDisposableTestDatabase() ? test : test.skip

const DAY = 86_400_000

async function seed(n: number) {
  const { db, appRouter } = await load()
  const adminId = crypto.randomUUID()
  const ids: string[] = Array.from({ length: n }, () => crypto.randomUUID())
  await db.insert(user).values(
    [adminId, ...ids].map((id, i) => ({
      id,
      name: i === 0 ? 'Admin IA' : `Pessoa IA ${i}`,
      email: `${id}@integration.invalid`,
      emailVerified: true,
      role: i === 0 ? ('admin' as const) : ('fan' as const),
      twoFactorEnabled: i === 0,
      onboardingCompleted: true
    }))
  )
  const ctx = contextFor(adminId, 'admin')
  ctx.session.user.name = 'Admin IA'
  return {
    db,
    appRouter,
    admin: appRouter.createCaller(ctx),
    adminId,
    ids,
    cleanup: async () => {
      await db.delete(aiRun)
      await db.delete(aiOverride)
      // O Grimório só aceita INSERT: as linhas do teste ficam (sem FK).
      await db.delete(user).where(inArray(user.id, [adminId, ...ids]))
    }
  }
}

integrationTest('só admin com 2FA mexe nas exceções', async () => {
  const { appRouter } = await load()
  const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
  expect((await refusal(fan.houdini.ia.overrides())).code).toBe('FORBIDDEN')
  expect(
    (
      await refusal(
        fan.houdini.ia.createOverride({
          email: 'x@integration.invalid',
          feature: 'chat',
          rule: 'off',
          days: 7,
          reason: 'teste'
        })
      )
    ).code
  ).toBe('FORBIDDEN')
  expect((await refusal(fan.houdini.ia.removeOverride({ id: 'x' }))).code).toBe(
    'FORBIDDEN'
  )
})

integrationTest(
  'criar, trocar e remover a exceção, com o Grimório',
  async () => {
    const s = await seed(1)
    const [pessoa] = s.ids as [string]
    try {
      // Braço que a função não tem e e-mail sem conta: recusados.
      expect(
        (
          await refusal(
            s.admin.houdini.ia.createOverride({
              userId: pessoa,
              feature: 'recommender',
              rule: 'variant',
              variant: 'b',
              days: 7,
              reason: 'braço errado'
            })
          )
        ).code
      ).toBe('BAD_REQUEST')
      expect(
        (
          await refusal(
            s.admin.houdini.ia.createOverride({
              email: 'ninguem@integration.invalid',
              feature: 'chat',
              rule: 'off',
              days: 7,
              reason: 'sem conta'
            })
          )
        ).code
      ).toBe('NOT_FOUND')

      const first = await s.admin.houdini.ia.createOverride({
        email: `${pessoa}@integration.invalid`,
        feature: 'chat',
        rule: 'variant',
        variant: 'a',
        days: 7,
        reason: 'Reclamou de respostas lentas'
      })
      expect(first.expiresAt).not.toBeNull()
      const firstExpires = new Date(first.expiresAt ?? 0).getTime()
      expect(Math.abs(firstExpires - (Date.now() + 7 * DAY))).toBeLessThan(
        60_000
      )

      // A segunda da mesma função encerra a primeira.
      const second = await s.admin.houdini.ia.createOverride({
        userId: pessoa,
        feature: 'chat',
        rule: 'off',
        days: null,
        reason: 'Abuso do chat'
      })
      expect(second.expiresAt).toBeNull()

      const list = await s.admin.houdini.ia.overrides()
      const mine = list.filter((o) => o.userId === pessoa)
      expect(mine).toHaveLength(1)
      expect(mine[0]).toMatchObject({
        feature: 'chat',
        rule: 'off',
        variant: null,
        expiresAt: null,
        reason: 'Abuso do chat',
        createdByName: 'Admin IA',
        name: 'Pessoa IA 1'
      })

      const rows = await s.db
        .select()
        .from(aiOverride)
        .where(eq(aiOverride.userId, pessoa))
      expect(rows).toHaveLength(2)
      expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1)

      await s.admin.houdini.ia.removeOverride({ id: second.id ?? '' })
      expect(
        (await s.admin.houdini.ia.overrides()).filter(
          (o) => o.userId === pessoa
        )
      ).toHaveLength(0)
      expect(
        (
          await refusal(
            s.admin.houdini.ia.removeOverride({ id: second.id ?? '' })
          )
        ).code
      ).toBe('NOT_FOUND')

      const log = await s.db
        .select()
        .from(adminAction)
        .where(
          and(
            eq(adminAction.kind, 'ai.override'),
            eq(adminAction.targetId, pessoa)
          )
        )
        .orderBy(adminAction.createdAt)
      expect(log).toHaveLength(3)
      expect(log[0]).toMatchObject({
        actorId: s.adminId,
        targetType: 'user',
        targetLabel: 'Pessoa IA 1',
        before: null,
        after: { feature: 'chat', rule: 'variant', variant: 'a' },
        detail: { reason: 'Reclamou de respostas lentas' }
      })
      // A troca guarda a anterior em "antes".
      expect(log[1]?.before).toMatchObject({ rule: 'variant', variant: 'a' })
      expect(log[1]?.after).toMatchObject({ rule: 'off', expiresAt: null })
      // Remover: "depois" vazio.
      expect(log[2]?.before).toMatchObject({ rule: 'off' })
      expect(log[2]?.after).toBeNull()
    } finally {
      await s.cleanup()
    }
  }
)

integrationTest(
  'o sorteio e o runAi leem a exceção; vencida não vale',
  async () => {
    const s = await seed(3)
    const [fixa, desligada, vencida] = s.ids as [string, string, string]
    const { setAppConfig, resetAppConfig } = await import('../lib/app-config')
    const { recommenderArm, recommenderVariant } = await import(
      '../lib/recommendations/ai-round'
    )
    const { readOverride } = await import('../lib/ai/overrides')
    const { runAi, AiBlockedError } = await import('../lib/ai/run')
    await setAppConfig('ai.enabled', true, null)
    await setAppConfig('ai.recommender_enabled', true, null)
    // Todo mundo no A pelo sorteio: o C só vem da exceção.
    await setAppConfig(
      'ai.variant_weights',
      { chat: { a: 100, b: 0 }, recommender: { a: 100, b: 0, c: 0 } },
      null
    )
    try {
      expect(recommenderVariant(fixa, { a: 100, c: 0 })).toBe('a')
      await s.db.insert(aiOverride).values([
        {
          userId: fixa,
          feature: 'recommender',
          rule: 'variant',
          variant: 'c',
          reason: 'fixar C',
          createdBy: s.adminId
        },
        {
          userId: desligada,
          feature: 'recommender',
          rule: 'off',
          reason: 'desligar',
          createdBy: s.adminId
        },
        {
          userId: desligada,
          feature: 'chat',
          rule: 'off',
          reason: 'desligar',
          createdBy: s.adminId
        },
        {
          userId: vencida,
          feature: 'recommender',
          rule: 'off',
          reason: 'já passou',
          expiresAt: new Date(Date.now() - 1000),
          createdBy: s.adminId
        }
      ])
      expect(await recommenderArm(fixa)).toBe('c')
      expect(await recommenderArm(desligada)).toBeNull()
      expect(await recommenderArm(vencida)).toBe('a')
      expect(await readOverride(vencida, 'recommender')).toBeNull()
      expect(await readOverride(desligada, 'chat')).toEqual({ rule: 'off' })

      // O runAi recusa antes de chamar o modelo e não grava linha.
      const deps = {
        binding: {
          run: () => {
            throw new Error('não devia chamar o modelo')
          }
        },
        gatewayId: 'teste'
      } as unknown as Parameters<typeof runAi>[1]
      const meta = {
        userId: desligada,
        feature: 'chat' as const,
        variant: 'a',
        assignedModel: CHAT_MODELS.a
      }
      const error = await runAi(meta, deps, async () => ({
        value: null,
        status: 'ok',
        servedModel: null,
        useful: true
      })).then(
        () => null,
        (e: unknown) => e
      )
      expect(error).toBeInstanceOf(AiBlockedError)
      expect((error as InstanceType<typeof AiBlockedError>).reason).toBe(
        'override'
      )
      const written = await s.db
        .select()
        .from(aiRun)
        .where(eq(aiRun.userId, desligada))
      expect(written).toHaveLength(0)

      // Braço fixo não trava: a execução roda.
      const ok = await runAi(
        { ...meta, userId: fixa, feature: 'recommender', variant: 'c' },
        deps,
        async () => ({
          value: 1,
          status: 'ok',
          servedModel: null,
          useful: true
        })
      )
      expect(ok.value).toBe(1)
    } finally {
      await resetAppConfig('ai.enabled')
      await resetAppConfig('ai.recommender_enabled')
      await resetAppConfig('ai.variant_weights')
      await s.cleanup()
    }
  }
)

integrationTest(
  'quem teve exceção no período sai da comparação do teste',
  async () => {
    const s = await seed(4)
    const [livre, comExcecao, removida, antiga] = s.ids as [
      string,
      string,
      string,
      string
    ]
    const now = Date.now()
    // Todo mundo com uma mensagem útil de ontem no braço A do chat.
    const yesterday = new Date(now - DAY)
    await s.db.insert(aiRun).values(
      s.ids.map((userId) => ({
        userId,
        feature: 'chat' as const,
        variant: 'a',
        assignedModel: CHAT_MODELS.a,
        servedModel: CHAT_MODELS.a,
        status: 'ok' as const,
        useful: true,
        latencyMs: 100,
        costUsd: 0.01,
        createdAt: yesterday
      }))
    )
    await s.db.insert(aiOverride).values([
      // Vale agora.
      {
        userId: comExcecao,
        feature: 'chat',
        rule: 'variant',
        variant: 'a',
        reason: 'fixa',
        createdBy: s.adminId
      },
      // Removida hoje: valeu dentro dos 7 dias.
      {
        userId: removida,
        feature: 'chat',
        rule: 'off',
        reason: 'removida',
        createdAt: new Date(now - 3 * DAY),
        revokedAt: new Date(now - 60_000),
        createdBy: s.adminId
      },
      // Venceu há 20 dias: fora dos 7, dentro dos 30.
      {
        userId: antiga,
        feature: 'chat',
        rule: 'off',
        reason: 'antiga',
        createdAt: new Date(now - 25 * DAY),
        expiresAt: new Date(now - 20 * DAY),
        createdBy: s.adminId
      },
      // Exceção do recomendador não tira do teste do chat.
      {
        userId: livre,
        feature: 'recommender',
        rule: 'off',
        reason: 'outra função',
        createdBy: s.adminId
      }
    ])
    try {
      const week = await s.admin.houdini.ia.overview({ period: '7d' })
      const a = week.chat.arms.find((arm) => arm.variant === 'a')
      expect(a?.people).toBe(2)
      expect(a?.messages).toBe(2)
      expect(week.chat.excluded).toBe(2)

      const month = await s.admin.houdini.ia.overview({ period: '30d' })
      expect(month.chat.arms.find((arm) => arm.variant === 'a')?.people).toBe(1)
      expect(month.chat.excluded).toBe(3)

      // O registro continua mostrando todas as chamadas.
      const runs = await s.admin.houdini.ia.runs({ period: '7d' })
      expect(runs.rows).toHaveLength(4)
      const only = await s.admin.houdini.ia.runs({ userId: comExcecao })
      expect(only.rows.map((r) => r.userId)).toEqual([comExcecao])
      expect(only.rows[0]?.userEmail).toBe(`${comExcecao}@integration.invalid`)
    } finally {
      await s.cleanup()
    }
  }
)

integrationTest('quem chegou a um limite hoje, qual e quando', async () => {
  const s = await seed(2)
  const [noLimite, abaixo] = s.ids as [string, string]
  const { setAppConfig, resetAppConfig } = await import('../lib/app-config')
  await setAppConfig(
    'ai.limits',
    {
      monthlyBudgetUsd: 40,
      userMonthlyUsd: 1.5,
      userDailyCalls: 30,
      chatDailyMessages: 2,
      chatMonthlyMessages: 100
    },
    null
  )
  const start = Math.max(
    Date.now() - 30 * 60_000,
    brasiliaWindows(new Date()).dayStart.getTime() + 1000
  )
  const at = (minutes: number) => new Date(start + minutes * 60_000)
  const chat = (userId: string, createdAt: Date) => ({
    userId,
    feature: 'chat' as const,
    variant: 'a',
    assignedModel: CHAT_MODELS.a,
    status: 'ok' as const,
    useful: true,
    latencyMs: 100,
    createdAt
  })
  await s.db
    .insert(aiRun)
    .values([
      chat(noLimite, at(1)),
      chat(noLimite, at(5)),
      chat(noLimite, at(9)),
      chat(abaixo, at(2))
    ])
  try {
    const o = await s.admin.houdini.ia.overview({ period: 'today' })
    const mine = o.status.limitedToday.filter((r) => s.ids.includes(r.userId))
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({
      userId: noLimite,
      name: 'Pessoa IA 1',
      kind: 'chat_day',
      at: at(5).toISOString()
    })
  } finally {
    await resetAppConfig('ai.limits')
    await s.cleanup()
  }
})

integrationTest(
  'duas exceções ao mesmo tempo para a mesma pessoa: as duas gravam, fica uma viva',
  async () => {
    const s = await seed(1)
    const [pessoa] = s.ids as [string]
    try {
      const create = (reason: string) =>
        s.admin.houdini.ia.createOverride({
          userId: pessoa,
          feature: 'chat',
          rule: 'off',
          days: 7,
          reason
        })
      await Promise.all([create('primeira'), create('segunda')])
      const rows = await s.db
        .select({ revokedAt: aiOverride.revokedAt })
        .from(aiOverride)
        .where(eq(aiOverride.userId, pessoa))
      expect(rows).toHaveLength(2)
      expect(rows.filter((r) => r.revokedAt === null)).toHaveLength(1)
    } finally {
      await s.cleanup()
    }
  }
)
