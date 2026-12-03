import { expect, test } from 'bun:test'
import { eq, inArray } from '@findsports_oficial/db'
import { user } from '@findsports_oficial/db/schema/auth'
import { adminAction } from '@findsports_oficial/db/schema/houdini'
import {
  adCampaign,
  signupOrigin
} from '@findsports_oficial/db/schema/marketing'
import { bar } from '@findsports_oficial/db/schema/platform'
import { isDisposableTestDatabase } from '@findsports_oficial/db/utils/db-resolver'
import { contextFor, load, refusal } from './integration-seed'

const integrationTest = isDisposableTestDatabase() ? test : test.skip

integrationTest(
  'Anúncios: cadastros por campanha e números anotados',
  async () => {
    const { db, appRouter } = await load()
    const tag = crypto.randomUUID().slice(0, 8)
    const campaign = `final-${tag}`
    const ids = Array.from({ length: 3 }, () => crypto.randomUUID())
    await db.insert(user).values(
      ids.map((id, i) => ({
        id,
        name: `Anúncio ${i}`,
        email: `${id}@integration.invalid`,
        emailVerified: i < 2,
        onboardingCompleted: i === 0 || i === 2,
        role: i === 2 ? ('pub' as const) : ('fan' as const)
      }))
    )
    await db.insert(bar).values({
      userId: ids[2] as string,
      name: `Bar anúncio ${tag}`,
      address: 'Rua A, 1',
      neighborhood: 'Centro',
      city: 'São Paulo',
      latitude: '-23.5',
      longitude: '-46.6',
      isActive: true
    })
    await db.insert(signupOrigin).values([
      ...ids.slice(0, 2).map((userId) => ({
        userId,
        source: 'instagram',
        medium: 'paid',
        campaign,
        landingPath: '/dashboard'
      })),
      {
        userId: ids[2] as string,
        source: 'instagram',
        medium: 'paid',
        campaign,
        landingPath: '/'
      }
    ])

    const admin = appRouter.createCaller(
      contextFor(crypto.randomUUID(), 'admin')
    )
    const fan = appRouter.createCaller(contextFor(crypto.randomUUID(), 'fan'))
    try {
      expect((await refusal(fan.houdini.ads.overview())).code).toBe('FORBIDDEN')

      await admin.houdini.ads.setNumbers({
        campaign,
        spendCents: 2731,
        impressions: 30_000,
        clicks: 200
      })
      const { campaigns } = await admin.houdini.ads.overview()
      expect(campaigns.find((c) => c.campaign === campaign)).toMatchObject({
        sources: ['instagram'],
        signups: 3,
        fans: 2,
        pubs: 1,
        verified: 2,
        onboarded: 2,
        barsLive: 1,
        spendCents: 2731,
        impressions: 30_000,
        clicks: 200
      })

      // Anotada sem cadastro também aparece.
      await admin.houdini.ads.setNumbers({
        campaign: `vazia-${tag}`,
        spendCents: 100,
        impressions: 10,
        clicks: 1
      })
      const again = await admin.houdini.ads.overview()
      expect(
        again.campaigns.find((c) => c.campaign === `vazia-${tag}`)?.signups
      ).toBe(0)

      const logged = await db
        .select()
        .from(adminAction)
        .where(eq(adminAction.targetId, campaign))
      expect(logged[0]?.kind).toBe('ad.set_numbers')
    } finally {
      await db
        .delete(adCampaign)
        .where(inArray(adCampaign.campaign, [campaign, `vazia-${tag}`]))
      await db.delete(user).where(inArray(user.id, ids))
    }
  }
)
