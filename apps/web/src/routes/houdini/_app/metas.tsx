import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { PageHead } from '@/components/houdini/shell'
import { getUserFacingMessage } from '@/lib/user-facing-error'
import { useTRPC } from '@/utils/trpc'

export const Route = createFileRoute('/houdini/_app/metas')({
  head: () => ({ meta: [{ title: 'Metas · Houdini' }] }),
  component: MetasPage
})

type GoalKey =
  | 'weeklyProspecting'
  | 'weeklyCalls'
  | 'monthlyProspecting'
  | 'monthlyNewLeads'
  | 'monthlyMeetings'
  | 'monthlyClosed'
  | 'monthlyNewRevenueReais'

const FIELDS: ReadonlyArray<{
  key: GoalKey
  label: string
  period: 'Semanal' | 'Mensal'
  money?: true
}> = [
  { key: 'weeklyProspecting', label: 'Prospecções', period: 'Semanal' },
  { key: 'weeklyCalls', label: 'Ligações', period: 'Semanal' },
  { key: 'monthlyProspecting', label: 'Prospecções', period: 'Mensal' },
  { key: 'monthlyNewLeads', label: 'Novos leads', period: 'Mensal' },
  { key: 'monthlyMeetings', label: 'Reuniões agendadas', period: 'Mensal' },
  { key: 'monthlyClosed', label: 'Negócios fechados', period: 'Mensal' },
  {
    key: 'monthlyNewRevenueReais',
    label: 'Faturamento novo (R$)',
    period: 'Mensal',
    money: true
  }
]

type Goals = Record<GoalKey, number>
type Draft = Record<GoalKey, string>

const toDraft = (g: Goals) =>
  Object.fromEntries(FIELDS.map((f) => [f.key, String(g[f.key])])) as Draft

/** Só dígitos: "1.500" e "1500" valem 1500. Vazio ou outra coisa, `NaN`. */
const parse = (v: string) => {
  const digits = v.replace(/[.\s]/g, '')
  return /^\d+$/.test(digits) ? Number(digits) : Number.NaN
}

function MetasPage() {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const config = useQuery({
    ...trpc.houdiniCrm.config.get.queryOptions(),
    meta: { errorToast: false }
  })
  const goals = config.data?.values['crm.goals']
  const server = JSON.stringify(goals ?? null)
  const [draft, setDraft] = useState<Draft | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `server` é o valor serializado
  useEffect(() => {
    if (goals) setDraft(toDraft(goals))
  }, [server])

  const save = useMutation(
    trpc.houdiniCrm.config.set.mutationOptions({
      onSuccess: async () => {
        toast.success('Metas salvas. Anotado no Grimório.')
        await Promise.all(
          [trpc.houdiniCrm.config.get, trpc.houdiniCrmPanel].map((r) =>
            queryClient.invalidateQueries({ queryKey: r.pathKey() })
          )
        )
      },
      onError: (error) =>
        toast.error(
          getUserFacingMessage(error, 'Não foi possível salvar as metas.')
        )
    })
  )

  const next =
    draft &&
    (Object.fromEntries(
      FIELDS.map((f) => [f.key, parse(draft[f.key])])
    ) as Goals)
  const valid = next && FIELDS.every((f) => Number.isFinite(next[f.key]))
  const changed =
    goals && next && FIELDS.some((f) => next[f.key] !== goals[f.key])

  return (
    <div className="hd-page">
      <PageHead
        title="Metas"
        summary="Os números do time. O Painel mede cada um contra a meta."
      />
      {config.isError ? (
        <div
          className="hd-card"
          role="alert"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <span>Não foi possível ler as metas.</span>
          <button
            type="button"
            className="hd-btn is-sm"
            onClick={() => void config.refetch()}
          >
            Tentar de novo
          </button>
        </div>
      ) : !draft || !goals ? (
        <div className="hd-skeleton" style={{ height: 360 }} />
      ) : (
        <form
          method="post"
          className="hd-card hd-cm-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (next && valid && changed)
              save.mutate({ key: 'crm.goals', value: next })
          }}
        >
          <div className="hd-cm-fields">
            {FIELDS.map((f) => {
              const bad = !Number.isFinite(parse(draft[f.key]))
              return (
                <label key={f.key} className="hd-label">
                  <span>
                    {f.label} <span className="hd-cm-period">{f.period}</span>
                  </span>
                  <input
                    className="hd-input hd-mono"
                    inputMode="numeric"
                    autoComplete="off"
                    enterKeyHint="done"
                    aria-invalid={bad || undefined}
                    aria-describedby={bad ? `${f.key}-err` : undefined}
                    value={draft[f.key]}
                    onChange={(e) =>
                      setDraft({ ...draft, [f.key]: e.target.value })
                    }
                  />
                  {bad ? (
                    <span id={`${f.key}-err`} className="hd-cm-err">
                      Use um número inteiro, 0 para nenhum.
                    </span>
                  ) : null}
                </label>
              )
            })}
          </div>
          <p className="hd-small" style={{ margin: 0 }}>
            Prospecção é toda interação registrada num lead (nota, ligação,
            e-mail, reunião), sem a troca de etapa. Ligações somam as das
            sessões de chamada. Faturamento novo é o das assinaturas dos bares
            ligados que começaram a pagar no mês.
          </p>
          <div className="hd-cm-foot">
            <button
              type="button"
              className="hd-btn"
              disabled={!changed || save.isPending}
              onClick={() => setDraft(toDraft(goals))}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="hd-btn hd-btn-ink"
              disabled={!changed || !valid || save.isPending}
            >
              {save.isPending ? 'Salvando…' : 'Salvar metas'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
