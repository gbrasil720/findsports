import { relations, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex
} from 'drizzle-orm/pg-core'
import {
  LEGACY_GALLERY_MAX_PHOTOS,
  PHOTO_CAPTION_MAX,
  PHOTO_CATEGORY_IDS,
  REVIEW_REASON_MAX
} from '../bar-gallery'
import { AVERAGE_SPEND_MAX_CENTS, MENU_URL_MAX_LENGTH } from '../bar-menu'
import { EVENT_CHANNEL_MAX_LENGTH } from '../event-limits'
import { HOUSE_OFFER_MAX_LENGTH } from '../house-offer'
import type { ProfileAlert } from '../profile-alerts'
import { user } from './auth'
import { barRating } from './rating'
import { reviewStatusEnum } from './review-status'

export { reviewStatusEnum }

/**
 * PostGIS `geography(Point,4326)`. Requer a extensão `postgis` — criada na
 * migration 0013, que não é expressável no schema do Drizzle.
 */
const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'geography(Point,4326)'
  }
})

export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'trialing',
  'active',
  'inactive',
  'past_due',
  'cancelled'
])

export const subscriptionPlanEnum = pgEnum('subscription_plan', [
  'starter',
  'pro',
  'elite'
])

export type SubscriptionPlan = (typeof subscriptionPlanEnum.enumValues)[number]

/**
 * WEB-381: quem o torcedor acompanha é um time (clube, seleção) ou um atleta
 * (lutador, tenista). WEB-520: na F1, um GP (`race`), um por corrida do
 * calendário, no lugar de piloto e escuderia. A interface diz "time",
 * "atleta" ou "GP"; o resto do sistema (favoritos, participantes do jogo,
 * busca) trata todos pela mesma tabela.
 */
export const teamKindEnum = pgEnum('team_kind', ['team', 'athlete', 'race'])

/** As categorias da foto do bar (design 28c), em `bar-gallery.ts`. */
export const barPhotoCategoryEnum = pgEnum(
  'bar_photo_category',
  PHOTO_CATEGORY_IDS
)

export type TeamKind = (typeof teamKindEnum.enumValues)[number]

export const bar = pgTable(
  'bar',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // A descrição PUBLICADA: a última que a Onside aprovou (WEB-478). Quem
    // escreve aqui é a revisão do Houdini; o dono escreve em
    // `description_pending`. Nula em bar novo até a primeira aprovação.
    description: text('description'),
    // O texto que o dono mandou e espera revisão, ou que foi recusado
    // (`description_review`). Nulo quando não há nada além do publicado.
    descriptionPending: text('description_pending'),
    descriptionReview: reviewStatusEnum('description_review'),
    descriptionRejectionReason: text('description_rejection_reason'),
    descriptionSubmittedAt: timestamp('description_submitted_at'),
    phone: text('phone'),
    phoneAcceptsWhatsapp: boolean('phone_accepts_whatsapp')
      .default(false)
      .notNull(),
    address: text('address').notNull(),
    neighborhood: text('neighborhood').notNull(),
    city: text('city').notNull(),
    // Sigla da UF (WEB-270). Anulável: bar cadastrado antes do campo fica sem,
    // e o geocoding dele segue só com rua e cidade. Quem valida a sigla é a
    // API (`UFS` em `packages/api/src/lib/bar-profile-validation.ts`).
    uf: text('uf'),
    latitude: numeric('latitude', { precision: 10, scale: 8 }).notNull(),
    longitude: numeric('longitude', { precision: 11, scale: 8 }).notNull(),
    // Derivada de latitude/longitude pelo próprio Postgres. Existe para que a
    // busca por proximidade use `ST_DWithin` + índice GiST em vez de calcular
    // haversine linha a linha (ESC-01).
    geo: geographyPoint('geo').generatedAlwaysAs(
      sql`ST_SetSRID(ST_MakePoint(longitude::double precision, latitude::double precision), 4326)::geography`
    ),
    photoUrl: text('photo_url'),
    // Galeria antiga (WEB-439). Copiada para `bar_photo` pela migration do
    // WEB-462, que é de onde tudo lê; a coluna sai num contract depois.
    galleryPhotos: text('gallery_photos').array().default(sql`'{}'`).notNull(),
    // Ids do vocabulário de `packages/api/src/lib/amenities.ts`. Array em vez
    // de tabela de junção porque o filtro da busca é `@>` — contém todos, que
    // é exatamente o AND que a tela oferece — e o índice GIN entra no mesmo
    // BitmapAnd dos índices GiST de geo, cortando candidatos antes do LATERAL
    // que calcula o próximo jogo. Migration 0021 registra a medição.
    amenities: integer('amenities').array().default(sql`'{}'`).notNull(),
    // Só exibição. A busca não filtra por número de telas.
    screenCount: smallint('screen_count'),
    // Oferta da casa (WEB-120). Guardada independente do plano: perder o
    // Elite ou desligar o recebimento de reservas esconde o texto do perfil
    // público, mas não o apaga. Quem decide se aparece é `pubs.getById`,
    // pela regra de `packages/api/src/lib/reservation-intake.ts`. Fica fora de
    // `PUBLIC_BAR_COLUMNS` de propósito. A reserva copia o valor em
    // `reservation.offer_snapshot` e nunca volta a ler esta coluna.
    houseOffer: text('house_offer'),
    // Bar sem celular no balcão (WEB-412): a equipe anota o código na comanda
    // e o dono lança no dia seguinte, até 48 h depois do jogo. Desligado por
    // padrão: o normal é validar na hora. Fica fora de `PUBLIC_BAR_COLUMNS`;
    // o torcedor só vê o efeito (o recado ao garçom na tela do código).
    confirmsCodesLater: boolean('confirms_codes_later')
      .default(false)
      .notNull(),
    // Cardápio e gasto médio por pessoa (WEB-39), declarados pelo bar. Mesma
    // regra da oferta: perder Pro/Elite esconde do perfil sem apagar, quem
    // decide é `packages/api/src/lib/bar-menu.ts`, e as colunas ficam fora de
    // `PUBLIC_BAR_COLUMNS`. Gasto em centavos inteiros, nunca `float`.
    menuUrl: text('menu_url'),
    averageSpendCents: integer('average_spend_cents'),
    // Avisos por e-mail ao dono (WEB-441), ligados e desligados em
    // Configurações → Avisos. Os padrões são os do design (2b): resumo da
    // semana e jogo lotando ligados, grade vazia desligada. Regras e envio em
    // `packages/api/src/lib/bar-notices.ts`.
    noticeWeeklySummary: boolean('notice_weekly_summary')
      .default(true)
      .notNull(),
    noticeGameFilling: boolean('notice_game_filling').default(true).notNull(),
    noticeEmptySchedule: boolean('notice_empty_schedule')
      .default(false)
      .notNull(),
    // Dados da nota (WEB-444), editados em Plano e cobrança e enviados ao
    // cliente do Stripe: razão social como empresa, CNPJ como `br_cnpj` e o
    // e-mail como o das faturas (`packages/auth/src/stripe-sync.ts`). Nulos
    // até o dono preencher. CNPJ só com letras e números, maiúsculas,
    // conferido pela API (`@findsports_oficial/db/cnpj`). Fora de
    // `PUBLIC_BAR_COLUMNS`.
    legalName: text('legal_name'),
    cnpj: text('cnpj'),
    invoiceEmail: text('invoice_email'),
    // Horário de funcionamento (WEB-397): sete faixas, a 0 no domingo, no
    // relógio de Brasília; dia nulo é fechado e a coluna nula é "não
    // informado". Validação e "aberto agora" em
    // `packages/api/src/lib/opening-hours.ts`.
    openingHours:
      jsonb('opening_hours').$type<
        ({ opens: string; closes: string } | null)[]
      >(),
    // "Sua rotina" do cadastro (jogos por mês, gasto por cliente e o que o
    // dono espera): o plano do teste recomendado sai dela, aqui e no passo
    // "Plano do teste", que pode abrir em outro aparelho. Nula em bar de
    // antes do campo. Nunca aparece no perfil. Forma e regra em
    // `packages/api/src/lib/pub-routine.ts`.
    routine: jsonb('routine').$type<{
      games: number
      spend: number
      wants: string[]
    }>(),
    // Quando o dono escolheu o plano do teste (`pub.changeTrialPlan`). Nulo
    // é o bar que acabou de ir ao ar e ainda não escolheu: o painel o leva à
    // escolha. O padrão `now()` conta como escolhido o bar de antes da
    // coluna e o que o código anterior cria; só o `completePub` novo grava
    // nulo.
    trialPlanChosenAt: timestamp('trial_plan_chosen_at').defaultNow(),
    // Contadores de avaliação, mantidos por trigger a partir de `bar_rating`
    // (migration 0022). A busca precisa ordenar por nota sem agregar por
    // candidato — que é o mesmo motivo de `plan` viver aqui. Contam só a
    // avaliação verificada (WEB-408): código validado ou check-in.
    ratingCount: integer('rating_count').default(0).notNull(),
    ratingPositive: integer('rating_positive').default(0).notNull(),
    // Estrelas das verificadas que deram estrelas (WEB-451): a média pública
    // é `ratingStarsSum / ratingStarsCount`. Mesmo trigger.
    ratingStarsCount: integer('rating_stars_count').default(0).notNull(),
    ratingStarsSum: integer('rating_stars_sum').default(0).notNull(),
    // Limite inferior de Wilson, DERIVADO pelo próprio Postgres a partir dos
    // dois contadores acima. Coluna gerada, não trigger: a fórmula é
    // aritmética imutável, então não há o que dessincronizar. A mesma conta
    // vive em `packages/api/src/lib/rating.ts` para o cliente exibir.
    ratingScore: doublePrecision('rating_score').generatedAlwaysAs(
      sql`CASE WHEN rating_count <= 0 THEN 0 ELSE (((rating_positive::double precision / rating_count) + (1.96 * 1.96) / (2 * rating_count)) - 1.96 * sqrt((((rating_positive::double precision / rating_count) * (1 - rating_positive::double precision / rating_count)) + (1.96 * 1.96) / (4 * rating_count)) / rating_count)) / (1 + (1.96 * 1.96) / rating_count) END`
    ),
    // Plano VIGENTE da assinatura — `starter` quando ela está parada —,
    // mantido por trigger e reconciliação diária (ESC-09, WEB-129). A busca
    // ordena por plano antes de qualquer outra chave; ler o plano da própria
    // linha do bar evita um lookup em `subscription` por candidato do raio.
    // `starter` é o mesmo default do `COALESCE` que existia na query.
    plan: subscriptionPlanEnum('plan').default('starter').notNull(),
    isActive: boolean('is_active').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull()
  },
  (table) => [
    index('bar_userId_idx').on(table.userId),
    // Casado com `amenities @> ARRAY[...]`. Não é parcial em `is_active`
    // porque quem traz esse predicado é o índice de geo do outro lado do
    // BitmapAnd, que já é parcial.
    index('bar_amenities_gin_idx').using('gin', table.amenities),
    // Ordenação do modo "melhor avaliados". Parcial em `rating_count > 0` e
    // não no piso público: subir o piso é editar `RATING_PUBLIC_FLOOR`, sem
    // migration.
    index('bar_rating_score_idx')
      .on(table.ratingScore.desc(), table.id)
      .where(sql`is_active AND rating_count > 0`),
    index('bar_isActive_idx').on(table.isActive),
    // Índice parcial: a busca sempre filtra por bares ativos.
    index('bar_geo_active_idx').using('gist', table.geo).where(sql`is_active`),
    // ESC-09: `search` avalia os planos em camadas (elite, depois pro, depois
    // starter) porque o plano é a primeira chave de ordenação. Um índice por
    // plano deixa cada camada varrer só a sua fatia — a de elite tem 5% das
    // linhas — em vez dos 100% de `bar_geo_active_idx`.
    index('bar_geo_elite_idx')
      .using('gist', table.geo)
      .where(sql`is_active AND plan = 'elite'`),
    index('bar_geo_pro_idx')
      .using('gist', table.geo)
      .where(sql`is_active AND plan = 'pro'`),
    index('bar_geo_starter_idx')
      .using('gist', table.geo)
      .where(sql`is_active AND plan = 'starter'`),
    // WEB-539: a busca com texto também casa pelo nome do bar. Sem índice, o
    // texto raro obrigava a ler todo bar do raio só para testar o nome; com
    // ele, `texto_candidatos` (pub-search) acha esses bares direto. A
    // expressão é a mesma da consulta.
    index('bar_name_search_trgm_idx')
      .using('gin', sql`search_normalize(${table.name}) gin_trgm_ops`)
      .where(sql`is_active`),
    // Mesma regra de `normalizeHouseOffer`: vazio é `null`, nunca string
    // vazia, e o limite é o do formulário.
    check(
      'bar_house_offer_length',
      sql`${table.houseOffer} IS NULL OR char_length(${table.houseOffer}) BETWEEN 1 AND ${sql.raw(String(HOUSE_OFFER_MAX_LENGTH))}` // sql-raw-permitido: constante de limite em CHECK
    ),
    // Última barreira de `parseMenuUrl`: só http(s), nunca vazio, com teto.
    check(
      'bar_menu_url_valid',
      sql`${table.menuUrl} IS NULL OR (${table.menuUrl} ~ '^https?://' AND char_length(${table.menuUrl}) <= ${sql.raw(String(MENU_URL_MAX_LENGTH))})` // sql-raw-permitido: constante de limite em CHECK
    ),
    check(
      'bar_gallery_photos_max',
      sql`cardinality(${table.galleryPhotos}) <= ${sql.raw(String(LEGACY_GALLERY_MAX_PHOTOS))}` // sql-raw-permitido: constante de limite em CHECK
    ),
    check(
      'bar_average_spend_cents_range',
      sql`${table.averageSpendCents} IS NULL OR ${table.averageSpendCents} BETWEEN 1 AND ${sql.raw(String(AVERAGE_SPEND_MAX_CENTS))}` // sql-raw-permitido: constante de limite em CHECK
    ),
    check(
      'bar_description_pending_length',
      sql`${table.descriptionPending} IS NULL OR char_length(${table.descriptionPending}) BETWEEN 1 AND 500`
    )
  ]
)

/**
 * Aviso por e-mail já mandado ao bar (WEB-441): uma linha por bar, tipo e
 * referência, que é a semana (a segunda-feira, "2026-10-26") no resumo e na
 * grade vazia e o id do jogo no jogo lotando e no jogo que saiu do ar (este
 * vai a quem tinha marcado, `event-called-off.ts`). Quem envia grava a linha antes
 * e só manda se ela entrou: cron repetido ou duas marcações ao mesmo tempo não
 * mandam duas vezes. Envio que falha apaga a linha.
 */
export const barNotice = pgTable(
  'bar_notice',
  {
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    kind: text('kind', {
      enum: [
        'weekly_summary',
        'empty_schedule',
        'game_filling',
        'pix_trial_end',
        'trial_end',
        'game_called_off'
      ]
    }).notNull(),
    ref: text('ref').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [primaryKey({ columns: [table.barId, table.kind, table.ref] })]
)

/**
 * Fotos do bar (WEB-462): a capa e a galeria do ambiente, com categoria,
 * legenda, ordem e a revisão da Onside. O torcedor só vê `approved`; o dono vê
 * tudo, com o motivo da recusa. Regras em `packages/api/src/lib/bar-photos.ts`.
 *
 * A capa pública continua sendo `bar.photo_url`, que todas as listas leem:
 * a revisão a escreve quando aprova a foto pedida como capa
 * (`cover_requested`), e escolher uma foto já aprovada a escreve na hora.
 */
export const barPhoto = pgTable(
  'bar_photo',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    category: barPhotoCategoryEnum('category').notNull(),
    caption: text('caption'),
    /** Ordem do dono; a página agrupa por categoria e ordena por ela. */
    position: integer('position').notNull(),
    /** O dono pediu esta foto como capa: vira `bar.photo_url` ao ser aprovada. */
    coverRequested: boolean('cover_requested').default(false).notNull(),
    status: reviewStatusEnum('status').default('pending').notNull(),
    rejectionReason: text('rejection_reason'),
    reviewedAt: timestamp('reviewed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('bar_photo_bar_idx').on(table.barId, table.position),
    unique('bar_photo_bar_url_unique').on(table.barId, table.url),
    // Um pedido de capa por bar.
    uniqueIndex('bar_photo_cover_requested_idx')
      .on(table.barId)
      .where(sql`cover_requested`),
    // A fila do Houdini, da mais antiga para a mais nova.
    index('bar_photo_pending_idx')
      .on(table.createdAt)
      .where(sql`status = 'pending'`),
    check(
      'bar_photo_caption_length',
      sql`${table.caption} IS NULL OR char_length(${table.caption}) BETWEEN 1 AND ${sql.raw(String(PHOTO_CAPTION_MAX))}` // sql-raw-permitido: constante de limite em CHECK
    ),
    check(
      'bar_photo_rejection_reason',
      sql`(${table.status} = 'rejected') = (${table.rejectionReason} IS NOT NULL) AND (${table.rejectionReason} IS NULL OR char_length(${table.rejectionReason}) BETWEEN 1 AND ${sql.raw(String(REVIEW_REASON_MAX))})` // sql-raw-permitido: constante de limite em CHECK
    )
  ]
)

export const sport = pgTable('sport', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  iconUrl: text('icon_url'),
  createdAt: timestamp('created_at').defaultNow().notNull()
})

export const team = pgTable(
  'team',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sportId: text('sport_id')
      .notNull()
      .references(() => sport.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    country: text('country'),
    // Seleção nacional, e não clube (WEB-284). Dado, não heurística: "Brasil"
    // e "Flamengo" têm o mesmo `country`. Quem agrupa é a tela de escolha.
    isNationalTeam: boolean('is_national_team').default(false).notNull(),
    kind: teamKindEnum('kind').default('team').notNull(),
    logoUrl: text('logo_url'),
    // WEB-381: o catálogo vem de `packages/db/src/catalog/data` (Wikidata,
    // Jolpica-F1 ou lista à mão) e é gravado por `db:catalog:sync`. A chave
    // liga a linha à entrada do catálogo; nula só em time criado fora dele.
    catalogKey: text('catalog_key').unique(),
    // Aparece sem busca na tela de escolha. O resto do catálogo só pela busca.
    featured: boolean('featured').default(false).notNull(),
    // Ordem da busca: número de artigos na Wikipédia sobre o item.
    relevance: integer('relevance').default(0).notNull(),
    // Nome, nome oficial e apelidos sem acento e em minúsculas.
    searchText: text('search_text').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [index('team_sportId_idx').on(table.sportId)]
)

export const event = pgTable(
  'event',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    sportId: text('sport_id')
      .notNull()
      .references(() => sport.id),
    championship: text('championship').notNull(),
    startsAt: timestamp('starts_at').notNull(),
    endsAt: timestamp('ends_at'),
    participantFreeText: text('participant_free_text'),
    // Telão e som do jogo, por jogo (WEB-399). Nulo herda das características
    // do bar (`bar.amenities`); o painel grava o que o dono marcou no "Novo
    // evento". Quem resolve é `packages/api/src/lib/event-screen.ts`.
    onBigScreen: boolean('on_big_screen'),
    withSound: boolean('with_sound'),
    // Onde passa ("Premiere"), como o dono confirmou no painel. Só o painel lê.
    channel: text('channel'),
    // Quando o jogo foi publicado (WEB-436). Nulo é rascunho: só o painel do
    // bar vê; fica fora do app, das buscas, do "Vou assistir" e das
    // analytics. O limite do Starter conta por esta data, não pela criação.
    // O padrão `now()` mantém publicado o jogo que o código anterior cria.
    publishedAt: timestamp('published_at').defaultNow(),
    // "Lista de quem vai" deste jogo (WEB-437, design 1p). Desligada, o app
    // não mostra "Vou assistir aqui" a quem ainda não marcou, o servidor
    // recusa marcação nova e o painel não lista quem vai. Quem já marcou
    // continua marcado, com o código valendo. Regra em `lib/attendance.ts`.
    attendanceEnabled: boolean('attendance_enabled').default(true).notNull(),
    // Oferta da casa deste jogo (WEB-422). Nula herda a do bar
    // (`bar.house_offer`); escrita, substitui a do bar neste jogo.
    // `no_house_offer` é o "sem oferta neste jogo": desliga a do bar só aqui.
    // Duas colunas, e não um texto vazio como sinal: vazio continua proibido,
    // como na do bar, e "herda" e "desligada" ficam distintos no banco.
    // Quem resolve é `effectiveHouseOffer` (`packages/api/src/lib/house-offer.ts`).
    houseOffer: text('house_offer'),
    noHouseOffer: boolean('no_house_offer').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('event_barId_idx').on(table.barId),
    index('event_sportId_idx').on(table.sportId),
    index('event_startsAt_idx').on(table.startsAt),
    // Padrão real de acesso da busca: próximo jogo de um bar específico.
    index('event_barId_startsAt_idx').on(table.barId, table.startsAt),
    // Busca com texto raro: acha os jogos que casam sem ir bar a bar
    // (`texto_jogos` em pub-search). A expressão é a mesma da consulta.
    // `fastupdate` desligado: cada gravação paga o índice na hora (+0,08 ms)
    // em vez de uma fila que, ao esvaziar, segurava uma gravação por 16 ms.
    index('event_search_text_trgm_idx')
      .using(
        'gin',
        sql`search_normalize(coalesce(${table.championship}, '') || ' ' || coalesce(${table.participantFreeText}, '')) gin_trgm_ops`
      )
      .where(sql`published_at IS NOT NULL`)
      .with({ fastupdate: false }),
    // WEB-43: invariante de intervalo — fim efetivo sempre após o início.
    // `ends_at` é opcional, então a restrição só vale quando ele existe.
    check(
      'event_ends_at_after_starts_at',
      sql`${table.endsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`
    ),
    // Mesma regra de `bar_house_offer_length`.
    check(
      'event_house_offer_length',
      sql`${table.houseOffer} IS NULL OR char_length(${table.houseOffer}) BETWEEN 1 AND ${sql.raw(String(HOUSE_OFFER_MAX_LENGTH))}` // sql-raw-permitido: constante de limite em CHECK
    ),
    check(
      'event_channel_length',
      sql`${table.channel} IS NULL OR char_length(${table.channel}) BETWEEN 1 AND ${sql.raw(String(EVENT_CHANNEL_MAX_LENGTH))}` // sql-raw-permitido: constante de limite em CHECK
    ),
    // "Sem oferta neste jogo" não guarda texto: os dois estados se excluem.
    check(
      'event_no_house_offer_without_text',
      sql`NOT ${table.noHouseOffer} OR ${table.houseOffer} IS NULL`
    )
  ]
)

export const eventParticipants = pgTable(
  'event_participants',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => event.id, { onDelete: 'cascade' }),
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    // Ordem do confronto, como o bar informou: 0 = mandante, 1 = visitante.
    // Nula nos jogos anteriores à coluna, que saem por nome do time
    // (`game-participants`).
    position: smallint('position')
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.teamId] }),
    // A PK composta começa por event_id; buscar (ou cascatear) por time
    // precisa deste.
    index('event_participants_teamId_idx').on(table.teamId)
  ]
)

export const userPreferenceSports = pgTable(
  'user_preference_sports',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    sportId: text('sport_id')
      .notNull()
      .references(() => sport.id, { onDelete: 'cascade' })
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.sportId] }),
    // Mesma razão: a PK composta começa por user_id.
    index('user_preference_sports_sportId_idx').on(table.sportId)
  ]
)

/**
 * WEB-68: quem o torcedor acompanha, dentro dos esportes que ele marcou.
 *
 * `sport_id` é copiado do time pelo servidor e existe para a FK composta:
 * ela obriga o esporte do time a estar em `user_preference_sports` e, ao
 * desmarcar o esporte, leva os times junto na mesma transação.
 */
export const userFavoriteTeams = pgTable(
  'user_favorite_teams',
  {
    userId: text('user_id').notNull(),
    sportId: text('sport_id').notNull(),
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' })
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.teamId] }),
    foreignKey({
      // O nome gerado passaria dos 63 caracteres do Postgres.
      name: 'user_favorite_teams_user_sport_fk',
      columns: [table.userId, table.sportId],
      foreignColumns: [
        userPreferenceSports.userId,
        userPreferenceSports.sportId
      ]
    }).onDelete('cascade'),
    // A PK composta começa por user_id; cascatear a remoção de um time
    // precisa deste.
    index('user_favorite_teams_teamId_idx').on(table.teamId)
  ]
)

export const userFavoriteBars = pgTable(
  'user_favorite_bars',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.barId] }),
    // A PK composta só serve para busca começando por user_id; listar quem
    // favoritou um bar precisa deste.
    index('user_favorite_bars_barId_idx').on(table.barId)
  ]
)

/**
 * "Times da casa" (WEB-433): os times que o bar escolhe, opcional. Pesam
 * nas sugestões dos jogos da semana e dão o "Seu time" no card.
 */
export const barTeam = pgTable(
  'bar_team',
  {
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    primaryKey({ columns: [table.barId, table.teamId] }),
    // A PK começa por bar_id; cascatear a remoção de um time precisa deste.
    index('bar_team_teamId_idx').on(table.teamId)
  ]
)

/**
 * Alerta de perfil incompleto (painel do bar): uma linha por bar e assunto.
 * `dismissed_until` é o "Agora não" (3 dias); `shown_on` é o último dia de
 * Brasília em que o assunto foi mostrado, o que deixa o servidor perceber que
 * ele foi resolvido ou dispensado hoje sem mexer nas mutations de cada campo.
 */
export const barProfileAlert = pgTable(
  'bar_profile_alert',
  {
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    alert: text('alert').$type<ProfileAlert>().notNull(),
    dismissedUntil: timestamp('dismissed_until', { withTimezone: true }),
    shownOn: date('shown_on')
  },
  (table) => [primaryKey({ columns: [table.barId, table.alert] })]
)

export const subscription = pgTable(
  'subscription',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    barId: text('bar_id')
      .notNull()
      .unique()
      .references(() => bar.id, { onDelete: 'cascade' }),
    plan: subscriptionPlanEnum('plan').notNull().default('starter'),
    status: subscriptionStatusEnum('status').notNull().default('trialing'),
    // Assinatura no provedor de cobrança. As duas nulas é o trial criado no
    // cadastro: o bar ainda não contratou nada. Genéricas de propósito, para um
    // segundo provedor (Pix) não pedir coluna nova.
    provider: text('provider', { enum: ['stripe', 'abacatepay', 'app_store'] }),
    externalSubscriptionId: text('external_subscription_id').unique(),
    /**
     * App Store: o `sequence` do último aviso do Superwall gravado. Os avisos
     * chegam repetidos e fora de ordem, e o de número menor não vale
     * (`packages/auth/src/app-store-webhook.ts`).
     */
    providerSequence: bigint('provider_sequence', { mode: 'number' }),
    /** Desconto fixo mensal em reais na assinatura do Stripe; null = desconhecido. */
    monthlyDiscountReais: integer('monthly_discount_reais'),
    currentPeriodEnd: timestamp('current_period_end'),
    /**
     * Quando o bar começou a pagar de verdade, gravada uma vez no primeiro
     * pagamento confirmado (`stripe-sync.ts`, `pix-sync.ts`) e nunca trocada:
     * cancelar e voltar não muda. Nula enquanto não pagou.
     */
    paidSince: timestamp('paid_since'),
    /**
     * Cancelamento agendado no Stripe (WEB-335): quando a assinatura acaba. Null
     * sem cancelamento marcado, e volta a null se o dono reativar. O status
     * segue `active` até lá.
     */
    cancelAt: timestamp('cancel_at'),
    /**
     * Quando o dono, no teste do cadastro, escolheu pagar com Pix no fim dele
     * (`pub.schedulePixAfterTrial`). A AbacatePay não agenda o primeiro débito,
     * então nada é criado lá: perto do fim, e-mail e painel pedem a
     * autorização. Só vale com `trialing` e sem `external_subscription_id`.
     */
    pixAfterTrialAt: timestamp('pix_after_trial_at'),
    /**
     * O checkout de Pix aberto e ainda não pago (`bill_...`). Abrir outro o
     * apaga na AbacatePay (`pub.startPixCheckout`), para duas abas não poderem
     * ser autorizadas e debitar duas vezes; o pagamento o limpa.
     */
    pixCheckoutId: text('pix_checkout_id'),
    /**
     * Mensal ou anual do Pix (WEB-536, Pix anual): o da assinatura paga ou o
     * escolhido no teste do cadastro (`pixAfterTrialAt`). O do cartão é o que o
     * plugin grava em `stripe_subscription.billing_interval`.
     */
    billingInterval: text('billing_interval', { enum: ['month', 'year'] })
      .notNull()
      .default('month'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull()
  },
  (table) => [
    check(
      'subscription_billing_interval_check',
      sql`${table.billingInterval} in ('month', 'year')`
    )
  ]
)

/**
 * Teste grátis do cadastro, um por e-mail (relatório de vulnerabilidades,
 * 20/11/2026). Uma linha por `completePub`: `granted` diz se aquele bar ganhou
 * o teste. Sem FK para `user` e com `bar_id` anulado na exclusão: a linha
 * sobrevive à conta, senão excluir e cadastrar de novo daria outro teste.
 * E-mail e endereço vão como HMAC com o `BETTER_AUTH_SECRET`
 * (`packages/api/src/lib/trial-grant.ts`), sem dado pessoal.
 */
export const trialGrant = pgTable(
  'trial_grant',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    emailHash: text('email_hash').notNull(),
    addressHash: text('address_hash'),
    barId: text('bar_id').references(() => bar.id, { onDelete: 'set null' }),
    granted: boolean('granted').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('trial_grant_email_hash_idx').on(table.emailHash),
    index('trial_grant_address_hash_idx').on(table.addressHash),
    index('trial_grant_bar_id_idx').on(table.barId)
  ]
)

/**
 * "Por que está cancelando?" (WEB-445, 3q): o motivo que o dono escolhe ao
 * confirmar "Cancelar mesmo assim", antes de o portal do Stripe abrir. É
 * intenção, não cancelamento feito: quem desiste no portal fica registrado
 * igual. O id vem de `CANCEL_REASONS` (`packages/db/src/cancel-reasons.ts`)
 * e nunca é reusado.
 */
export const subscriptionCancelReason = pgTable(
  'subscription_cancel_reason',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    barId: text('bar_id')
      .notNull()
      .references(() => bar.id, { onDelete: 'cascade' }),
    /** O plano que estava sendo cancelado. */
    plan: subscriptionPlanEnum('plan').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull()
  },
  (table) => [
    index('subscription_cancel_reason_bar_created_idx').on(
      table.barId,
      table.createdAt
    )
  ]
)

// Relations — idênticas ao original
export const barRelations = relations(bar, ({ one, many }) => ({
  user: one(user, { fields: [bar.userId], references: [user.id] }),
  events: many(event),
  subscription: one(subscription, {
    fields: [bar.id],
    references: [subscription.barId]
  }),
  favoritedBy: many(userFavoriteBars),
  ratings: many(barRating),
  photos: many(barPhoto)
}))

export const barPhotoRelations = relations(barPhoto, ({ one }) => ({
  bar: one(bar, { fields: [barPhoto.barId], references: [bar.id] })
}))

export const sportRelations = relations(sport, ({ many }) => ({
  teams: many(team),
  events: many(event),
  userPreferenceSports: many(userPreferenceSports)
}))

export const teamRelations = relations(team, ({ one, many }) => ({
  sport: one(sport, { fields: [team.sportId], references: [sport.id] }),
  eventParticipants: many(eventParticipants)
}))

export const eventRelations = relations(event, ({ one, many }) => ({
  bar: one(bar, { fields: [event.barId], references: [bar.id] }),
  sport: one(sport, { fields: [event.sportId], references: [sport.id] }),
  participants: many(eventParticipants)
}))

export const eventParticipantsRelations = relations(
  eventParticipants,
  ({ one }) => ({
    event: one(event, {
      fields: [eventParticipants.eventId],
      references: [event.id]
    }),
    team: one(team, {
      fields: [eventParticipants.teamId],
      references: [team.id]
    })
  })
)

export const userPreferenceSportsRelations = relations(
  userPreferenceSports,
  ({ one }) => ({
    user: one(user, {
      fields: [userPreferenceSports.userId],
      references: [user.id]
    }),
    sport: one(sport, {
      fields: [userPreferenceSports.sportId],
      references: [sport.id]
    })
  })
)

export const userFavoriteBarsRelations = relations(
  userFavoriteBars,
  ({ one }) => ({
    user: one(user, {
      fields: [userFavoriteBars.userId],
      references: [user.id]
    }),
    bar: one(bar, { fields: [userFavoriteBars.barId], references: [bar.id] })
  })
)

export const subscriptionRelations = relations(subscription, ({ one }) => ({
  bar: one(bar, { fields: [subscription.barId], references: [bar.id] })
}))
