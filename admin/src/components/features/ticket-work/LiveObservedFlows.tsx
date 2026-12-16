import { useState } from 'react'
import type { LiveVerificationFlow } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'

type Outcome = LiveVerificationFlow['outcome']
type Reason = LiveVerificationFlow['reason']
type Observation = Omit<LiveVerificationFlow, 'title'>
export type ObservedFlow = { id: string; title: string; possibleBlock?: Reason }

export function LiveObservedFlows({ flows, pending, submit }: {
  flows: ObservedFlow[]
  pending: boolean
  submit: (observations: Observation[]) => void
}) {
  const { t } = useTranslation('projects')
  const [drafts, setDrafts] = useState<Record<string, { outcome: Outcome; detail: string }>>({})
  const observations = flows.flatMap(flow => {
    const draft = drafts[flow.id]
    return draft?.detail.trim() ? [{
      evalId: flow.id, ...draft, ...(draft.outcome === 'blocked' ? { reason: flow.possibleBlock } : {}),
    }] : []
  })
  return <form className="grid gap-4" onSubmit={event => { event.preventDefault(); submit(observations) }}>
    {flows.map(flow => {
      const draft = drafts[flow.id] ?? { outcome: 'passed', detail: '' }
      return <div key={flow.id} className="grid gap-2">
        <FormField label={flow.title}>
          <Select value={draft.outcome} onChange={event =>
            setDrafts({ ...drafts, [flow.id]: { ...draft, outcome: event.target.value as Outcome } })}>
            <option value="passed">{t('verification.outcomes.passed')}</option>
            <option value="failed">{t('verification.outcomes.failed')}</option>
            {flow.possibleBlock ? <option value="blocked">{t(`verification.reasons.${flow.possibleBlock}`)}</option> : null}
          </Select>
        </FormField>
        <FormField label={t('verification.observedResult')}>
          <Textarea maxLength={4000} rows={2} value={draft.detail}
            onChange={event => setDrafts({ ...drafts, [flow.id]: { ...draft, detail: event.target.value } })} />
        </FormField>
      </div>
    })}
    <div><button className="admin-button admin-button-secondary" disabled={pending || observations.length !== flows.length}>
      {t('verification.recordResult')}
    </button></div>
  </form>
}
