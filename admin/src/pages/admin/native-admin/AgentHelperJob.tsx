import type { AgentSpecialistGraph } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOutcomeDetails } from '../../../components/features/channels/OutcomeJobMessage'
import { runTimingLines } from '../../../components/features/usage/run-timing-presentation'
import { useTimingRecord } from '../../../components/features/usage/RunTimingSection'
import { useRunToolCalls } from '../../../facades/agents/hooks'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { useIsSuperAdmin } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useGoalControl } from '../../../facades/outcome-jobs/goal-hooks'
import { useCancelRun } from '../../../facades/runs/hooks'
import { useRunStartedBy } from '../../../facades/runs/useRunStartedBy'
import { openExternalUrl } from '../../../lib/open-external-url'
import { runStatusSentence } from '../../../lib/status-sentences'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { type AccountFrame, useAccountSection } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { useToolLog } from './AgentActivity'
import { useSourceLabels } from './AgentSchedule'

type Run = { agentId: string; runId: string; name: string }
type Props = { graph: AgentSpecialistGraph; frame: AccountFrame; outcome: string | null; refresh: () => void }

export function HelperJob({ graph, frame, outcome, refresh }: Props) {
  const { t } = useTranslation('specialistTeams')
  const cancel = useCancelRun()
  const [run, select] = useState<Run>()
  const root = graph.rootRunId
  const job = graph.jobs.find(row => row.rootRunId === root)
  const items = [...frame.items]
  const panel = useAccountSection({ ...frame, items })
  if (root && job && ['running', 'pending', 'waiting_approval', 'waiting_input'].includes(job.status)) {
    const requested = cancel.isPending || cancel.isSuccess
    items.push({ id: 'stop-job', kind: 'row', danger: true, label: t(requested ? 'stopRequested' : 'stopJob'),
      detail: t('stopHint'), run: requested ? undefined : () => cancel.mutate(root, { onSuccess: refresh }) })
  }
  if (cancel.isError) items.push({ id: 'stop-failed', kind: 'notice', tone: 'danger', label: formErrorMessage(cancel.error, t('stopFailed')) })
  graph.assignments.forEach((row, index) => {
    const node = graph.nodes.find(candidate => candidate.agentId === row.agentId)
    const parent = graph.nodes.find(candidate => candidate.agentId === row.coordinatorAgentId)
    if (!node || !parent) return
    const { runId, worker, status } = row
    const state = worker?.resultState ? t('workerOutcome.' + worker.resultState)
      : ['queued', 'working', 'awaiting_input', 'completed', 'failed', 'cancelled'].includes(status)
        ? t('jobStatus.' + status) : runStatusSentence(status).sentence
    items.push({ id: 'assignment-' + index, kind: 'row', label: worker ? parent.name : parent.name + ' → ' + node.name,
      meta: state, detail: [worker?.task ?? t('assignment', { number: index + 1 }), (worker || node.temporary) && t('temporary'),
        runId && t('runDetails')].filter(Boolean).join(' · '),
      run: runId ? () => select({ agentId: node.agentId, runId, name: node.name }) : undefined })
  })
  if (run && graph.assignments.some(row => row.runId === run.runId && row.agentId === run.agentId)) {
    return <RunDetails frame={panel(t('runFor', { name: run.name }), () => select(undefined))} run={run} />
  }
  if (outcome) return <Outcome key={outcome} frame={{ ...frame, items }} id={outcome} />
  return <AdminContent {...frame} items={items} />
}

function RunDetails({ frame, run }: { frame: AccountFrame; run: Run }) {
  const { t } = useTranslation('specialistTeams')
  const { t: channels } = useTranslation('channels')
  const { t: triggers } = useTranslation('triggers')
  const { t: agents } = useTranslation('agents')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const superuser = useIsSuperAdmin()
  const query = useRunToolCalls(run.agentId, run.runId)
  const sources = useRunStartedBy(run.runId)
  const labels = useSourceLabels()
  const toolLog = useToolLog()
  const items = state(query, t('runUnavailable')) ?? (query.data?.length ? toolLog(query.data)
    : [{ id: 'empty', kind: 'empty' as const, label: agents('tools.noCalls') }])
  if (!sources.isError && !sources.isFetching) sources.data?.forEach((entry, index) => {
    const managed = 'managedSource' in entry
    const label = managed ? labels[entry.managedSource.kind] : entry.privateManualStart ? triggers('detail.privateManualStart')
      : entry.name || channels('child.thoughtProcess.trigger')
    const href = managed ? entry.managedSource.href : triggerUrl(entry.triggerId)
    items.push({ id: 'source-' + index, kind: 'row', label, detail: channels('child.thoughtProcess.startedBy'),
      run: () => void open(href) })
  })
  if (superuser) return <Timing frame={{ ...frame, items }} id={run.runId} />
  return <AdminContent {...frame} items={items} />
}

function Timing({ frame, id }: { frame: AccountFrame; id: string }) {
  const { query, duration, text, format, t: operations } = useTimingRecord(id)
  const { state } = useAdminList()
  const items = [...frame.items]
  const pending = state(query, operations('runTiming.loadFailed'), 'timing-')
  const stages = query.data?.stages
  if (pending) items.push(...pending)
  else if (!stages) items.push({ id: 'no-timing', kind: 'notice', label: operations('runTiming.unavailable') })
  else {
    items.push({ id: 'total', kind: 'row', label: operations('runTiming.total', { total: duration(Math.max(0, stages.deliveredMs)) }) })
    for (const row of runTimingLines(stages, format)) {
      const details = row.details.map(text)
      if (row.group) details.push(text(row.group.label), ...row.group.rows.map(text))
      items.push({ id: 'stage-' + row.id, kind: 'row', label: text(row.label), meta: duration(row.durationMs),
        detail: details.join('\n') })
    }
  }
  return <AdminContent {...frame} items={items} />
}

function Outcome({ id, frame }: { id: string; frame: AccountFrame }) {
  const { t, query, finish, save, stop, resume, actionError, setActionError, job, safeGoal, graphHref, originHref,
    waitingAccess } = useOutcomeDetails(id, false)
  const control = useGoalControl()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items = [...frame.items]
  function link(key: string, label: string, href?: string | null, detail?: string) {
    if (href?.startsWith('/api/attachments/')) {
      items.push({ id: key, kind: 'mailFile', fileId: href.split('/')[3]!, mime: 'application/octet-stream', label, sizeBytes: '-1' })
      if (detail) items.push({ id: key + '-info', kind: 'notice', label: detail })
      return
    }
    items.push({ id: key, kind: 'row', label, detail, run: href?.startsWith('/') && !href.startsWith('//')
      ? () => void open(href) : href?.startsWith('https://') ? () => void openExternalUrl(href) : undefined })
  }
  const pending = state(query, t('outcome.unavailable'), 'job-')
  if (pending) items.push(...pending)
  const goal = query.isError ? safeGoal.data : query.isSuccess ? job?.goal : undefined
  const failed = (key: string) => (error: unknown) => setActionError(formErrorMessage(error, t(key)))
  if (!pending && job) items.push({ id: 'job-title', kind: 'row', label: job.title, detail: job.goal?.objective ?? job.outcome,
    meta: t('outcome.status.' + job.status) })
  if (goal) {
    items.push({ id: 'goal', kind: 'row', label: t('goal.state.' + goal.state),
      detail: [goal.blocker, ...goal.criteria.map(row => row.requirement)].filter(Boolean).join('\n') })
    for (const [action, allowed] of [['pause', goal.canPause], ['resume', goal.canResume], ['stop', goal.canStop]] as const) {
      if (allowed) items.push({ id: 'goal-' + action, kind: 'button', disabled: control.isPending, label: t('goal.' + action),
        danger: action === 'stop', run: () => {
          setActionError(null)
          control.mutate({ action, owner: goal.owner, revision: goal.revision }, { onError: failed('goal.failed') })
        } })
    }
    if (goal.canStop && goal.criteria.length) items.push({ id: 'amend', kind: 'notice', label: t('goal.amendHint') })
  }
  if (actionError) items.push({ id: 'job-error', kind: 'notice', tone: 'danger', label: actionError })
  if (pending || !job) return <AdminContent {...frame} items={items} />
  if (job.setup) {
    const { proposal, status } = job.setup
    const { scope } = proposal
    items.push({ id: 'job-setup', kind: 'row', label: t('outcome.setup', { status: t('outcome.setupStatus.' + status) }),
      detail: [t('outcome.specialists', { count: proposal.members.length }), scope.allowedActions.join(', ') || t('outcome.noActions'),
        t('outcome.audience', { kind: t(scope.audience.kind === 'private' ? 'outcome.audiencePrivate' : 'outcome.audienceProject') })]
        .join(' · ') })
    if (proposal.deliverables.length) items.push({ id: 'deliverables', kind: 'row',
      label: t('outcome.deliverables'), detail: proposal.deliverables.join('\n') })
    job.profileDetails.forEach(profile => items.push({ id: 'model-' + profile.profileId, kind: 'row', label: profile.label,
      detail: [t('outcome.profileRoute', { provider: profile.provider, model: profile.model, revision: profile.revisionId.slice(0, 8) }),
        profile.guidance].filter(Boolean).join('\n') }))
    if (status !== 'approved') {
      items.push({ id: 'review', kind: 'notice', label: t('outcome.review') })
      if (originHref) link('revise', t('outcome.changeInConversation'), originHref)
    } else if (originHref) link('conversation', t('outcome.openConversation'), originHref)
  }
  for (const block of waitingAccess) {
    link('setup-' + block.id, block.operation + ' · ' + block.resourceRef, block.setupHref,
      [block.status, block.setupHref && t('outcome.openSetup')].filter(Boolean).join(' · '))
    if (block.status === 'waiting') items.push({ id: 'resume-' + block.id, kind: 'button', disabled: resume.isPending,
      label: t(resume.isPending ? 'outcome.resuming' : 'outcome.resume'), run: () => {
        setActionError(null)
        resume.mutate({ jobId: id, blockId: block.id }, { onError: failed('outcome.resumeError') })
      } })
  }
  for (const row of job.artifacts) link('artifact-' + row.id, row.summary || row.kind, row.href,
    t(row.verifiedAt ? 'outcome.verified' : 'outcome.awaitingVerification'))
  if (graphHref) link('graph', t('outcome.openTeamWork'), graphHref)
  if (job.canSaveTeam) items.push({ id: 'save-team', kind: 'button', disabled: save.isPending,
    label: t(save.isPending ? 'outcome.saving' : 'outcome.saveTeam'), run: () => {
      setActionError(null)
      save.mutate(id, { onError: failed('outcome.saveError') })
    } })
  if (job.canFinish) items.push({ id: 'finish', kind: 'button', disabled: finish.isPending,
    label: t(finish.isPending ? 'outcome.finishing' : 'outcome.finish'), run: () => {
      setActionError(null)
      finish.mutate(id, { onError: failed('outcome.finishError') })
    } })
  if (job.canStop && !job.goal) items.push({ id: 'stop-outcome', kind: 'button', danger: true, disabled: stop.isPending,
    label: t(stop.isPending ? 'outcome.stopping' : 'outcome.stop'), run: () => {
      setActionError(null)
      stop.mutate(id, { onError: failed('outcome.stopError'), onSuccess: () => void query.refetch() })
    } })
  return <AdminContent {...frame} items={items} />
}
