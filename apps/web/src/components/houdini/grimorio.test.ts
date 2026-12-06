import { expect, describe as group, it } from 'bun:test'

import { describe, diffRows, type GrimorioEntry } from './grimorio'

const entry = (over: Partial<GrimorioEntry>): GrimorioEntry => ({
  id: 'x',
  createdAt: '2026-12-03T17:02:00.000Z',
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

  it('Comercial: etapa, interação e o token sem valor', () => {
    const lead = { targetType: 'crm', targetLabel: 'Bar do Zé · José' }
    const moved = describe(
      entry({
        ...lead,
        kind: 'crm.lead_update',
        before: { status: 'lead' },
        after: { status: 'negotiation' }
      })
    )
    expect(moved.text).toBe('moveu o lead Bar do Zé · José')
    expect(moved.detail).toBe('Lead → Em negociação')
    expect(
      describe(
        entry({
          ...lead,
          kind: 'crm.interaction_add',
          detail: { kind: 'call' }
        })
      ).text
    ).toBe('registrou uma ligação com Bar do Zé · José')
    expect(
      describe(
        entry({
          kind: 'crm.config_set',
          targetType: 'crm',
          targetLabel: 'crm.ics_token',
          detail: { rotated: true }
        })
      ).text
    ).toBe('trocou o link da agenda do Comercial')
    const session = describe(
      entry({
        kind: 'crm.call_session',
        targetType: 'crm',
        targetLabel: 'Sessão de chamada',
        detail: { calls: 12, durationSeconds: 1830 }
      })
    )
    expect(session.text).toBe('salvou uma sessão de chamada')
    expect(session.detail).toBe('12 ligações · 31 min')
  })

  it('Comercial: imposto com o antes e o depois', () => {
    const d = describe(
      entry({
        kind: 'crm.config_set',
        targetType: 'crm',
        targetLabel: 'crm.tax_rate',
        before: { value: 6 },
        after: { value: 8.5 }
      })
    )
    expect(d.text).toBe('mudou o imposto do Comercial')
    expect(d.detail).toBe('6% → 8,5%')
  })

  it('Comercial: tarefas', () => {
    const task = { targetType: 'crm', targetLabel: 'Ligar para a Márcia' }
    expect(describe(entry({ ...task, kind: 'crm.task_create' })).text).toBe(
      'criou a tarefa Ligar para a Márcia'
    )
    expect(describe(entry({ ...task, kind: 'crm.task_complete' })).text).toBe(
      'concluiu a tarefa Ligar para a Márcia'
    )
  })

  it('Comercial: compromisso e tarefa da agenda', () => {
    const base = { targetType: 'crm', targetLabel: 'Reunião com a Rita' }
    expect(describe(entry({ ...base, kind: 'crm.event_create' })).text).toBe(
      'marcou o compromisso Reunião com a Rita'
    )
    expect(describe(entry({ ...base, kind: 'crm.task_reopen' })).text).toBe(
      'reabriu a tarefa Reunião com a Rita'
    )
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

  it('exceção da IA: fixar, desligar e remover', () => {
    const fixed = describe(
      entry({
        kind: 'ai.override',
        targetLabel: 'Camila Rocha',
        after: {
          feature: 'chat',
          rule: 'variant',
          variant: 'a',
          expiresAt: null
        },
        detail: { reason: 'lenta' }
      })
    )
    expect(fixed.text).toBe('fixou o modelo de Camila Rocha no chat')
    expect(fixed.detail).toBe(
      'sempre A · Gemini 2.5 Flash · sem prazo · motivo: lenta'
    )

    const off = describe(
      entry({
        kind: 'ai.override',
        targetLabel: 'Camila Rocha',
        after: {
          feature: 'recommender',
          rule: 'off',
          variant: null,
          expiresAt: null
        }
      })
    )
    expect(off.text).toBe('desligou a IA de Camila Rocha no recomendador')
    expect(off.danger).toBe(true)

    const removed = describe(
      entry({
        kind: 'ai.override',
        targetLabel: 'Camila Rocha',
        before: { feature: 'recommender', rule: 'variant', variant: 'c' }
      })
    )
    expect(removed.text).toBe(
      'removeu a exceção da IA de Camila Rocha no recomendador'
    )
    expect(removed.detail).toBe('era sempre C · Clef-flash')
  })
})
