import { sql } from 'drizzle-orm'
import {
  check,
  integer,
  numeric,
  pgTable,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { user } from './auth'

/**
 * "Avisar quando tiver" do Explorar do web (WEB-578): um e-mail, uma vez,
 * quando um bar até `radius_km` do ponto publicar um jogo. Um por pessoa:
 * ligar em outro lugar ou raio troca o anterior, e desligar apaga a linha. O
 * ponto é arredondado a duas casas (~1 km): basta para o aviso e não guarda
 * onde a pessoa está. `sent_at` reserva o envio; o e-mail saiu, a linha é apagada.
 */
export const areaAlert = pgTable(
  'area_alert',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    latitude: numeric('latitude', {
      precision: 4,
      scale: 2,
      mode: 'number'
    }).notNull(),
    longitude: numeric('longitude', {
      precision: 5,
      scale: 2,
      mode: 'number'
    }).notNull(),
    radiusKm: integer('radius_km').notNull(),
    // Só vale jogo publicado depois daqui.
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true })
  },
  (table) => [
    check('area_alert_radius', sql`${table.radiusKm} between 1 and 50`)
  ]
)
