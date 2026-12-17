import { useTranslation } from 'react-i18next'
import type { WorkflowGraphV2, WorkflowTicketPlan } from '@nessie/schemas'

export type UnitEditor = { plan: WorkflowTicketPlan; change: (plan: WorkflowTicketPlan) => void }

/** Only the shared canvas needs ports and edge IDs. The stored plan keeps the
 * actual work units, never synthetic steps or a second executable workflow. */
export function unitDiagram(plan: WorkflowTicketPlan, untitled: string): WorkflowGraphV2 {
  return {
    schemaVersion: 2, monitors: [], loops: [], layout: plan.unitLayout,
    nodes: plan.workUnits.map(unit => ({
      type: 't3_session', id: unit.id, title: [unit.repository, unit.branch].filter(Boolean).join(' · ') || untitled,
      access: 'writer', prompt: '',
    })),
    edges: plan.dependencies.map(edge => ({ ...edge, id: edge.from + '_' + edge.to })),
  }
}

export function updateUnitDiagram(plan: WorkflowTicketPlan, graph: WorkflowGraphV2): WorkflowTicketPlan {
  return { ...plan, unitLayout: graph.layout,
    workUnits: graph.nodes.map(node => plan.workUnits.find(u => u.id === node.id) ??
      { id: node.id, repository: '', branch: '', workspace: '' }),
    dependencies: graph.edges.map(({ from, to, requiredState }) => ({ from, to, requiredState: requiredState ?? 'completed' })),
  }
}

export function WorkflowUnitInspector({ editor, id, connect, remove }: {
  editor: UnitEditor; id: string; remove: () => void
  connect: (from: string, to: string, state: 'completed') => void
}) {
  const { t } = useTranslation('workflows')
  const { plan, change } = editor
  const unit = plan.workUnits.find(u => u.id === id)
  if (!unit) return null
  const incoming = plan.dependencies.filter(d => d.to === id)
  const label = (from: string) => plan.workUnits.find(u => u.id === from)?.branch || from
  return <>
    {(['repository', 'branch', 'workspace'] as const).map(field => <label key={field}>
      {t('v2.' + field)}
      <input value={unit[field]} onChange={e => change({ ...plan,
        workUnits: plan.workUnits.map(u => u === unit ? { ...u, [field]: e.target.value } : u) })} />
    </label>)}
    <fieldset>
      <legend>{t('v2.waits')}</legend>
      {incoming.map(edge => <label key={edge.from}>{label(edge.from)}
        <select aria-label={t('v2.requiredState')} value={edge.requiredState} onChange={e => change({ ...plan,
          dependencies: plan.dependencies.map(d => d === edge
            ? { ...d, requiredState: e.target.value as typeof edge.requiredState } : d) })}>
          {['completed', 'merged', 'approved', 'deployed'].map(value =>
            <option key={value} value={value}>{t(`v2.state_${value}`)}</option>)}
        </select>
        <button type="button" onClick={() => change({ ...plan, dependencies: plan.dependencies.filter(d => d !== edge) })}>
          {t('v2.remove')}
        </button>
      </label>)}
      <select value="" aria-label={t('v2.waits')} onChange={e => connect(e.target.value, id, 'completed')}>
        <option value="">{t('v2.waits')}</option>
        {plan.workUnits.filter(u => u !== unit && !incoming.some(d => d.from === u.id)).map(u =>
          <option key={u.id} value={u.id}>{label(u.id)}</option>)}
      </select>
    </fieldset>
    <button type="button" onClick={remove}>{t('v2.remove')}</button>
  </>
}
