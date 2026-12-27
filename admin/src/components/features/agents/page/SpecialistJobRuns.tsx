import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentSpecialistGraph } from '@nessie/schemas'
import { useRunToolCalls } from '../../../../facades/agents/hooks'
import { useCancelRun } from '../../../../facades/runs/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { claimError } from '../../../../lib/claimed-errors'
import { runStatusSentence } from '../../../../lib/status-sentences'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { RunTimingSection } from '../../usage/RunTimingSection'
import { RunStartedBy } from '../RunStartedBy'
import { ToolExecutionLog } from '../ToolExecutionLog'

type SelectedRun = { agentId: string; runId: string; name: string }

const RunDetails = ({ run }: { run: SelectedRun }) => {
  const { t } = useTranslation('specialistTeams')
  const query = useRunToolCalls(run.agentId, run.runId)
  return <div className="grid gap-5">
    <QueryState query={query} loadingLabel={t('loadingRun')} errorLabel={t('runUnavailable')}>
      {() => <ToolExecutionLog entries={query.data ?? []} />}
    </QueryState>
    <RunStartedBy runId={run.runId} />
    <RunTimingSection runId={run.runId} />
  </div>
}

const DELEGATION_STATES = ['queued', 'working', 'awaiting_input', 'completed', 'failed', 'cancelled']

/** Selected-job state lives beside its actual branches, never in the saved roster. */
export const SpecialistJobRuns = ({ graph, refresh }: { graph: AgentSpecialistGraph; refresh: () => unknown }) => {
  const { t } = useTranslation('specialistTeams')
  const cancel = useCancelRun()
  const [selected, setSelected] = useState<SelectedRun | null>(null)
  const job = graph.jobs.find((candidate) => candidate.rootRunId === graph.rootRunId)
  const active = job && ['running', 'pending', 'waiting_approval', 'waiting_input'].includes(job.status)
  return <div className="grid gap-3" data-testid="specialist-job-runs">
    {active && graph.rootRunId ? (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="admin-button admin-button-secondary admin-button-compact"
          disabled={cancel.isPending || cancel.isSuccess}
          onClick={() => cancel.mutate(graph.rootRunId!, { onError: claimError, onSuccess: () => { refresh() } })}>
          {cancel.isPending || cancel.isSuccess ? t('stopRequested') : t('stopJob')}
        </button>
        <span className="text-xs text-[color:var(--tx2)]">{t('stopHint')}</span>
      </div>
    ) : null}
    {cancel.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
      {formErrorMessage(cancel.error, t('stopFailed'))}
    </p> : null}
    <ul className="divide-y divide-[color:var(--sep)]">
      {graph.assignments.map((assignment, index) => {
        const node = graph.nodes.find((candidate) => candidate.agentId === assignment.agentId)
        const coordinator = graph.nodes.find((candidate) => candidate.agentId === assignment.coordinatorAgentId)
        if (!node || !coordinator) return null
        return <li key={assignment.invocationId} data-testid="specialist-assignment"
          className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div className="grid gap-1">
            <span>
              {assignment.worker ? coordinator.name : `${coordinator.name} → ${node.name}`}
              {assignment.worker || node.temporary ? ` · ${t('temporary')}` : ''}
            </span>
            <span className="text-xs text-[color:var(--tx2)]">
              {assignment.worker?.task ?? t('assignment', { number: index + 1 })}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[color:var(--tx2)]">
              {assignment.worker?.resultState ? t(`workerOutcome.${assignment.worker.resultState}`)
                : DELEGATION_STATES.includes(assignment.status)
                  ? t(`jobStatus.${assignment.status}`) : runStatusSentence(assignment.status).sentence}
            </span>
            {assignment.runId ? (
              <button type="button" className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setSelected({ agentId: node.agentId, name: node.name, runId: assignment.runId! })}>
                {t('runDetails')}
              </button>
            ) : null}
          </div>
        </li>
      })}
    </ul>
    <Dialog open={Boolean(selected)} onClose={() => setSelected(null)} size="lg"
      title={selected ? t('runFor', { name: selected.name }) : t('runDetails')}>
      {selected ? <RunDetails key={selected.runId} run={selected} /> : null}
    </Dialog>
  </div>
}
