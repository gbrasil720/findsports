import { expect, describe as group, it } from 'bun:test'

import { describe, diffRows, type GrimorioEntry } from './grimorio'

const entry = (over: Partial<GrimorioEntry>): GrimorioEntry => ({
  id: 'x',
  createdAt: new Date('2026-12-03T17:02:00.000Z'),
  actorId: 'a',
  actorName: 'Ana',
  kind: 'user.unban',
  targetType: 'user',
  targetId: 't',
  targetLabel: 'alvo',
  before: null,
  after: null,
  detail: null,
  ...over
})

group('frases do Grimório', () => {
  it('interruptor com prazo diz ligou ou desligou, o nome e a volta', () => {
    const d = describe(
      entry({
        kind: 'config.set',
        targetType: 'config',
        targetId: 'search.tiered_plan_query',
        targetLabel: 'search.tiered_plan_query',
        before: { padrao: true },
        after: { value: false },
        detail: { expiresInMinutes: 60 }
      })
    )
    expect(d.text).toBe('desligou Busca pelo plano guardado no bar por 1 h')
    expect(d.detail).toBe('ligado → desligado · volta às 15:02')
    expect(d.danger).toBe(false)
  })

  it('vermelho só no que tira do ar ou some com conta', () => {
    expect(describe(entry({ kind: 'user.ban' })).danger).toBe(true)
    expect(describe(entry({ kind: 'bar.take_off_air' })).danger).toBe(true)
    expect(describe(entry({ kind: 'bar.photo_reject' })).danger).toBe(false)
    expect(describe(entry({ kind: 'event.delete' })).danger).toBe(false)
  })

  it('pontuação depois do alvo cola nele', () => {
    const d = describe(
      entry({
        kind: 'config.expire',
        targetType: 'config',
        targetLabel: 'rating.public_display',
        before: { value: true }
      })
    )
    expect(d.text).toBe('desfez Nota pública dos bares: o prazo acabou')
  })
})

group('antes e depois', () => {
  it('feitiço de vários valores abre um campo por linha, com o padrão', () => {
    expect(
      diffRows(
        entry({
          kind: 'config.set',
          targetType: 'config',
          targetId: 'weekly_games.config',
          before: { padrao: true },
          after: { value: { enabled: true, monthlyBudgetUsd: 5 } }
        })
      )
    ).toEqual([
      { label: 'Cron', before: 'não', after: 'sim' },
      { label: 'Teto do mês (US$)', before: '5', after: '5' }
    ])
  })

  it('papel sai em português', () => {
    expect(
      diffRows(entry({ before: { role: 'fan' }, after: { role: 'pub' } }))
    ).toEqual([{ label: 'Papel', before: 'torcedor', after: 'dono de bar' }])
  })
})
