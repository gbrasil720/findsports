import { db, eq, sql } from '@findsports_oficial/db'
import { recordAdminAction } from '@findsports_oficial/db/admin-action'
import { user } from '@findsports_oficial/db/schema/auth'
import {
  adCampaign,
  signupOrigin
} from '@findsports_oficial/db/schema/marketing'
import { bar } from '@findsports_oficial/db/schema/platform'
import { z } from 'zod'

import { adminProcedure, router } from '../index'

/** Campanha sem `utm_campaign` aparece pelo canal, entre parênteses. */
const campaignKey = sql<string>`coalesce(${signupOrigin.campaign}, '(' || ${signupOrigin.source} || ')')`

const tally = (where: ReturnType<typeof sql>) =>
  sql<number>`(count(*) filter (where ${where}))::int`

/*
 * A tela Anúncios do Houdini: cadastros por campanha (`signup_origin`, do
 * link com UTM) e os números que o admin copia da Meta (`ad_campaign`).
 */
export const houdiniAdsRouter = router({
  overview: adminProcedure.query(async () => {
    const [funnel, numbers] = await Promise.all([
      db
        .select({
          campaign: campaignKey,
          sources: sql<
            string[]
          >`array_agg(distinct ${signupOrigin.source}) filter (where ${signupOrigin.source} is not null)`,
          signups: sql<number>`count(*)::int`,
          fans: tally(sql`${user.role} = 'fan'`),
          pubs: tally(sql`${user.role} = 'pub'`),
          verified: tally(sql`${user.emailVerified}`),
          onboarded: tally(sql`${user.onboardingCompleted}`),
          barsLive: tally(sql`${bar.isActive}`),
          first: sql<string>`min(${signupOrigin.createdAt})`,
          last: sql<string>`max(${signupOrigin.createdAt})`
        })
        .from(signupOrigin)
        .innerJoin(user, eq(user.id, signupOrigin.userId))
        .leftJoin(bar, eq(bar.userId, signupOrigin.userId))
        .groupBy(campaignKey),
      db.select().from(adCampaign)
    ])

    const byKey = new Map(numbers.map((n) => [n.campaign, n]))
    const rows = funnel.map((f) => {
      const n = byKey.get(f.campaign)
      byKey.delete(f.campaign)
      return { ...f, sources: f.sources ?? [], numbers: n ?? null }
    })
    // Campanha anotada que ainda não trouxe cadastro também aparece.
    for (const n of byKey.values()) {
      rows.push({
        campaign: n.campaign,
        sources: [],
        signups: 0,
        fans: 0,
        pubs: 0,
        verified: 0,
        onboarded: 0,
        barsLive: 0,
        first: '',
        last: '',
        numbers: n
      })
    }
    rows.sort((a, b) => (b.last || '').localeCompare(a.last || ''))
    return {
      campaigns: rows.map(({ numbers: n, ...r }) => ({
        ...r,
        spendCents: n?.spendCents ?? null,
        impressions: n?.impressions ?? null,
        clicks: n?.clicks ?? null,
        numbersUpdatedAt: n?.updatedAt.toISOString() ?? null
      }))
    }
  }),

  setNumbers: adminProcedure
    .input(
      z.object({
        campaign: z
          .string()
          .trim()
          .min(1)
          .max(90)
          .regex(/^[a-z0-9._()-]+$/),
        spendCents: z.number().int().min(0).max(100_000_000),
        impressions: z.number().int().min(0).max(1_000_000_000),
        clicks: z.number().int().min(0).max(1_000_000_000)
      })
    )
    .mutation(async ({ ctx, input }) => {
      const values = {
        spendCents: input.spendCents,
        impressions: input.impressions,
        clicks: input.clicks,
        updatedAt: new Date(),
        updatedBy: ctx.session.user.id
      }
      // Trava por campanha (vale também para a que ainda não tem linha),
      // leitura, gravação e Grimório juntos: dois admins ao mesmo tempo não
      // registram o mesmo "antes", e sem registro nada muda.
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`ad_campaign:${input.campaign}`}))`
        )
        const [before] = await tx
          .select()
          .from(adCampaign)
          .where(eq(adCampaign.campaign, input.campaign))
        await tx
          .insert(adCampaign)
          .values({ campaign: input.campaign, ...values })
          .onConflictDoUpdate({ target: adCampaign.campaign, set: values })
        await recordAdminAction(
          {
            kind: 'ad.set_numbers',
            actorId: ctx.session.user.id,
            actorName: ctx.session.user.name,
            targetType: 'campaign',
            targetId: input.campaign,
            targetLabel: input.campaign,
            before: before
              ? {
                  spendCents: before.spendCents,
                  impressions: before.impressions,
                  clicks: before.clicks
                }
              : null,
            after: {
              spendCents: input.spendCents,
              impressions: input.impressions,
              clicks: input.clicks
            }
          },
          tx
        )
      })
      return { ok: true }
    })
})
