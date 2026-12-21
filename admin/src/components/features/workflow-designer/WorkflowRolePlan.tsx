import { defaultScenarioPlan, type ScenarioModelPlan } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

export function WorkflowRolePlan({ plan, onChange, upstream }: {
  plan?: ScenarioModelPlan
  onChange: (plan: ScenarioModelPlan) => void
  upstream: { id: string; title: string }[]
}) {
  const { t } = useTranslation('workflows')
  if (!plan) return <button type="button" onClick={() => {
    const next = defaultScenarioPlan()
    next.scenarios[0]!.name = t('editorV2.scenario')
    onChange(next)
  }}>{t('v2.scenarios')}</button>
  const { guardRails: policy, scenarios } = plan
  const edit = (fn: (next: ScenarioModelPlan) => void) => {
    const next = structuredClone(plan)
    fn(next)
    onChange(next)
  }
  return <fieldset>
    <legend>{t('v2.scenarios')}</legend>
    {scenarios.map((scenario, i) => <details key={scenario.id} open={i === 0}>
      <summary>{i + 1} · {scenario.name}</summary>
      <input aria-label={t('stepName')} value={scenario.name}
        onChange={e => edit(p => { p.scenarios[i]!.name = e.target.value })} />
      {!scenario.isDefault && <>
        <label>{t('editorV2.jmes')}<input value={scenario.match} onChange={e => edit(p => { p.scenarios[i]!.match = e.target.value })} /></label>
        <button type="button" disabled={!i} onClick={() => edit(p => {
          p.scenarios.splice(i - 1, 0, ...p.scenarios.splice(i, 1))
        })}>↑ {t('v2.priority')}</button>
        <button type="button" onClick={() => edit(p => p.scenarios.splice(i, 1))}>{t('v2.remove')}</button>
      </>}
      {scenario.participants.map((participant, j) => <fieldset key={j}>
        {[participant, ...participant.fallbacks].map((model, k) => {
          const target = (p: ScenarioModelPlan) => {
            const row = p.scenarios[i]!.participants[j]!
            return k === 0 ? row : row.fallbacks[k - 1]!
          }
          return <div className="flex items-end gap-1" key={k}>
            <label>{t(k ? 'v2.fallback' : 'v2.model')}<input value={model.model}
              onChange={e => edit(p => { target(p).model = e.target.value })} /></label>
            <label>{t('v2.effort')}<select value={model.effort}
              onChange={e => edit(p => { target(p).effort = e.target.value as typeof model.effort })}>
              {['inherit', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map(value =>
                <option key={value} value={value}>{t('v2.' + value)}</option>)}
            </select></label>
            {k > 0 && <button type="button" aria-label={t('v2.remove')} onClick={() =>
              edit(p => p.scenarios[i]!.participants[j]!.fallbacks.splice(k - 1, 1))}>×</button>}
          </div>
        })}
        <button type="button" onClick={() => edit(p => p.scenarios[i]!.participants[j]!.fallbacks
          .push({ model: '', effort: 'inherit' }))}>+ {t('v2.fallback')}</button>
        {scenario.participants.length > 1 && <button type="button" onClick={() =>
          edit(p => p.scenarios[i]!.participants.splice(j, 1))}>{t('v2.remove')}</button>}
      </fieldset>)}
      <button type="button" onClick={() => edit(p => p.scenarios[i]!.participants
        .push({ model: '', effort: 'inherit', fallbacks: [] }))}>+ {t('v2.model')}</button>
    </details>)}
    <button type="button" onClick={() => edit(p => p.scenarios.splice(-1, 0, {
      id: crypto.randomUUID(), name: t('v2.scenario'), match: '', participants: [{ model: 'inherit', effort: 'inherit', fallbacks: [] }],
    }))}>+ {t('v2.scenario')}</button>
    <label>{t('v2.quorum')}<input min={1} type="number" value={plan.quorum}
      onChange={e => edit(p => { p.quorum = Number(e.target.value) })} /></label>
    <label>{t('v2.minimum')}<input min={1} type="number" value={policy.minParticipants}
      onChange={e => edit(p => { p.guardRails.minParticipants = Number(e.target.value) })} /></label>
    <label><input type="checkbox" checked={policy.requireDistinctModels}
      onChange={e => edit(p => { p.guardRails.requireDistinctModels = e.target.checked })} /> {t('v2.distinct')}</label>
    <label>{t('v2.family')}
      <select multiple value={policy.crossFamilyAgainstStepIds}
        onChange={e => edit(p => {
          p.guardRails.crossFamilyAgainstStepIds = Array.from(e.target.selectedOptions, o => o.value)
        })}>
        {upstream.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
      </select>
    </label>
    <select aria-label={t('v2.family')} value={policy.mode}
      onChange={e => edit(p => { p.guardRails.mode = e.target.value as 'warn' | 'block' })}>
      <option value="warn">{t('v2.warn')}</option><option value="block">{t('v2.block')}</option>
    </select>
  </fieldset>
}
