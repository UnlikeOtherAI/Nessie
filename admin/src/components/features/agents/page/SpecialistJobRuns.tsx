import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentSpecialistGraph, AgentSpecialistNode } from '@nessie/schemas'
import { useRunToolCalls } from '../../../../facades/agents/hooks'
import { useCancelRun } from '../../../../facades/runs/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { runStatusSentence } from '../../../../lib/status-sentences'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { ToolExecutionLog } from '../ToolExecutionLog'

const ToolDetails = ({ node }: { node: AgentSpecialistNode }) => {
  const { t } = useTranslation('specialistTeams')
  const query = useRunToolCalls(node.agentId, node.runId)
  return <QueryState query={query} loadingLabel={t('loadingRun')} errorLabel={t('runUnavailable')}>
    {() => <ToolExecutionLog entries={query.data ?? []} />}
  </QueryState>
}

const DELEGATION_STATES = ['queued', 'working', 'awaiting_input', 'completed', 'failed', 'cancelled']

/** Selected-job state lives beside its actual branches, never in the saved roster. */
export const SpecialistJobRuns = ({ graph, refresh }: { graph: AgentSpecialistGraph; refresh: () => unknown }) => {
  const { t } = useTranslation('specialistTeams')
  const cancel = useCancelRun()
  const [selected, setSelected] = useState<AgentSpecialistNode | null>(null)
  const job = graph.jobs.find((candidate) => candidate.rootRunId === graph.rootRunId)
  const active = job && ['running', 'pending', 'waiting_approval', 'waiting_input'].includes(job.status)
  return <div className="grid gap-3" data-testid="specialist-job-runs">
    {active && graph.rootRunId ? (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="admin-button admin-button-secondary admin-button-compact"
          disabled={cancel.isPending || cancel.isSuccess}
          onClick={() => cancel.mutate(graph.rootRunId!, { onSuccess: () => { refresh() } })}>
          {cancel.isPending || cancel.isSuccess ? t('stopRequested') : t('stopJob')}
        </button>
        <span className="text-xs text-[color:var(--tx2)]">{t('stopHint')}</span>
      </div>
    ) : null}
    {cancel.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
      {formErrorMessage(cancel.error, t('stopFailed'))}
    </p> : null}
    <ul className="divide-y divide-[color:var(--sep)]">
      {graph.nodes.filter((node) => node.runId).map((node) => (
        <li key={node.agentId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span>{node.name}{node.temporary ? ` · ${t('temporary')}` : ''}</span>
          <div className="flex items-center gap-3">
            <span className="text-[color:var(--tx2)]">
              {DELEGATION_STATES.includes(node.status) ? t(`jobStatus.${node.status}`) : runStatusSentence(node.status).sentence}
            </span>
            <button type="button" className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => setSelected(node)}>{t('runDetails')}</button>
          </div>
        </li>
      ))}
    </ul>
    <Dialog open={Boolean(selected)} onClose={() => setSelected(null)} size="lg"
      title={selected ? t('runFor', { name: selected.name }) : t('runDetails')}>
      {selected ? <ToolDetails key={selected.runId} node={selected} /> : null}
    </Dialog>
  </div>
}
