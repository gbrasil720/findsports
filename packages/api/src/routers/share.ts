import { and, db, eq, gte, isNull, sql } from '@findsports_oficial/db'
import { CODE_ALPHABET } from '@findsports_oficial/db/reservation-code'
import { bar } from '@findsports_oficial/db/schema/platform'
import { shareLink } from '@findsports_oficial/db/schema/share'
import {
  SHARE_CARD_CALLS,
  SHARE_CARD_FONTS,
  SHARE_CARD_KINDS,
  SHARE_CARD_PALETTES,
  type ShareCardOptions,
  type ShareCardRole
} from '@findsports_oficial/db/share-card'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import {
  protectedProcedure,
  publicProcedure,
  pubProcedure,
  router
} from '../index'
import { readShareCard } from '../lib/share-card/data'

/*
 * Compartilhar um jogo (canvas "Compartilhar jogo", 01/12/2026): o cartão em
 * imagem sai de `/api/share/card.png`; aqui ficam o que a folha precisa
 * saber (fotos, oferta, de quem é o bar) e o link curto `/j/<código>`, que
 * guarda as escolhas do cartão para a prévia do WhatsApp e conta quem abriu.
 */

const LINK_LENGTH = 7

function linkCode() {
  let code = ''
  const limit = 256 - (256 % CODE_ALPHABET.length)
  while (code.length < LINK_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < limit && code.length < LINK_LENGTH)
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length]
    }
  }
  return code
}

async function readCard(
  eventId: string,
  userId: string | null,
  photoId: string | null
) {
  const card = await readShareCard(eventId, { photoId }, { withPhoto: false })
  if (!card) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Esse jogo não está mais no ar.'
    })
  }
  const owner = await db.query.bar.findFirst({
    where: eq(bar.id, card.barId),
    columns: { userId: true }
  })
  const role: ShareCardRole = userId && owner?.userId === userId ? 'bar' : 'fan'
  return { card, role }
}

const optionsInput = z.object({
  eventId: z.string().min(1).max(64),
  kind: z.enum(SHARE_CARD_KINDS),
  palette: z.enum(SHARE_CARD_PALETTES),
  font: z.enum(SHARE_CARD_FONTS),
  call: z.number().int().min(0).max(9),
  photoId: z.string().max(64).nullable(),
  showGoing: z.boolean()
})

export const shareRouter = router({
  /**
   * O que a folha de compartilhar mostra antes do cartão. Aberta: o visitante
   * compartilha como torcedor, com o link sem código (o padrão do cartão).
   */
  sheet: publicProcedure
    .input(z.object({ eventId: z.string().min(1).max(64) }))
    .query(async ({ ctx, input }) => {
      const { card, role } = await readCard(
        input.eventId,
        ctx.session?.user.id ?? null,
        null
      )
      return {
        role,
        // O que o cartão mostra, para a página o desenhar sem esperar a
        // imagem (`painel/cartaz.tsx`). A foto vai pelo endereço.
        card: { ...card.data, photo: card.photoUrl },
        calls: SHARE_CARD_CALLS[role],
        hasOffer: Boolean(card.data.houseOffer),
        photos: card.photos,
        title: card.data.sides
          ? `${card.data.sides[0]} × ${card.data.sides[1]}`
          : card.data.title,
        when: card.data.when,
        barName: card.data.barName,
        path: card.path,
        signedIn: Boolean(ctx.session)
      }
    }),

  /**
   * O link curto com as escolhas do cartão. As mesmas escolhas da mesma
   * pessoa no mesmo jogo devolvem o mesmo link: compartilhar de novo não
   * cria linha.
   */
  createLink: protectedProcedure
    .input(optionsInput)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id
      const { card, role } = await readCard(
        input.eventId,
        userId,
        input.photoId
      )
      const photoId =
        input.photoId && card.photos.some((p) => p.id === input.photoId)
          ? input.photoId
          : null
      const options: ShareCardOptions = {
        // Oferta só com oferta: o bar que saiu do Elite não a promete.
        kind:
          input.kind === 'oferta' && !card.data.houseOffer
            ? 'jogo'
            : input.kind,
        palette: input.palette,
        font: input.font,
        call: input.call < SHARE_CARD_CALLS[role].length ? input.call : 0,
        role,
        photoId,
        showGoing: input.showGoing
      }
      const same = and(
        eq(shareLink.userId, userId),
        eq(shareLink.eventId, input.eventId),
        eq(shareLink.role, role),
        eq(shareLink.kind, options.kind),
        eq(shareLink.palette, options.palette),
        eq(shareLink.font, options.font),
        eq(shareLink.call, options.call),
        photoId ? eq(shareLink.photoId, photoId) : isNull(shareLink.photoId),
        eq(shareLink.showGoing, options.showGoing)
      )
      const [found] = await db
        .select({ id: shareLink.id })
        .from(shareLink)
        .where(same)
        .limit(1)
      if (found) return { code: found.id, path: `/j/${found.id}`, options }

      for (let attempt = 0; attempt < 4; attempt++) {
        const code = linkCode()
        const [row] = await db
          .insert(shareLink)
          .values({
            id: code,
            eventId: input.eventId,
            barId: card.barId,
            userId,
            role,
            kind: options.kind,
            palette: options.palette,
            font: options.font,
            call: options.call,
            photoId,
            showGoing: options.showGoing
          })
          .onConflictDoNothing()
          .returning({ id: shareLink.id })
        if (row) return { code: row.id, path: `/j/${row.id}`, options }
      }
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Não deu para criar o link. Tente de novo.'
      })
    }),

  /**
   * Hoje do painel: por jogo que o bar divulgou, quantas pessoas abriram os
   * links dele. Jogo divulgado e ainda sem abertura vem com 0.
   */
  eventOpens: pubProcedure.query(async ({ ctx }) =>
    db
      .select({
        eventId: shareLink.eventId,
        opens: sql<number>`sum(${shareLink.opens})::int`
      })
      .from(shareLink)
      .innerJoin(bar, eq(bar.id, shareLink.barId))
      .where(
        and(eq(bar.userId, ctx.session.user.id), eq(shareLink.role, 'bar'))
      )
      .groupBy(shareLink.eventId)
  ),

  /** Desempenho: quantos links dos jogos do bar saíram nos últimos 30 dias e quantas vezes foram abertos. */
  barStats: pubProcedure.query(async ({ ctx }) => {
    const own = await db.query.bar.findFirst({
      where: eq(bar.userId, ctx.session.user.id),
      columns: { id: true }
    })
    if (!own) return { bar: 0, fans: 0, opens: 0 }
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const [row] = await db
      .select({
        bar: sql<number>`count(*) filter (where ${shareLink.role} = 'bar')::int`,
        fans: sql<number>`count(*) filter (where ${shareLink.role} = 'fan')::int`,
        opens: sql<number>`coalesce(sum(${shareLink.opens}), 0)::int`
      })
      .from(shareLink)
      .where(and(eq(shareLink.barId, own.id), gte(shareLink.createdAt, since)))
    return row ?? { bar: 0, fans: 0, opens: 0 }
  })
})
