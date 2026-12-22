import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { triggerStateSentence } from '../../../lib/status-sentences'
import type { WorkflowInstallationRecord } from '../../../lib/api-client'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { getScheduleSummary } from '../../../components/features/triggers/trigger-presentation'
import { useInstallationDetail } from '../../../components/features/workflows/WorkflowInstallationDetail'
import { useRunDetail, stepActions } from '../../../components/features/workflows/WorkflowRunDetail'
import { formatRelativeTime, formatTimestamp, formatDuration, getWorkflowTemplateLabel, getWorkflowStatusLabel,
  isActiveRun, isTerminalRun, workflowReasonText } from '../../../components/features/workflows/presentation'
import { AdminContent, useAdminList } from './AdminContent'
import { TriggerEditor } from './TriggerEditor'
import type { WorkflowView } from './Workflows'

export function Installation({ frame, state, installation }: WorkflowView & {
  installation: WorkflowInstallationRecord
}) {
  const { t: common } = useTranslation('common')
  const { state: query, footer } = useAdminList()
  const { isWorkflowAdmin, installationRuns, selectedTemplate, sortedTemplates, navigate, setSelectedRunId } = state
  const { t, channels, agents, startRun, isTriggerDialogOpen, setTriggerDialogOpen, channelLabel,
    sortedRuns, sortedTriggers, canStartRun } = useInstallationDetail(installation, installationRuns)
  const template = selectedTemplate ?? sortedTemplates.find(row => row.id === installation.workflowTemplateId)
  const status = getWorkflowStatusLabel('installationStatus', installation.status)
  const items: AdminItem[] = [...frame.items, { id: 'installation', kind: 'row',
    label: getWorkflowTemplateLabel(template, installation), detail: t('installation', { id: installation.id.slice(0, 8) }), meta: status },
  { id: 'start', kind: 'button', primary: true, disabled: !canStartRun || startRun.isPending,
    label: t(startRun.isPending ? 'starting' : 'startRun'),
    run: () => startRun.mutate({ installationId: installation.id, input: {} }) }]
  if (!canStartRun) items.push({ id: 'blocked', kind: 'notice', label: t('installationBlocked', { status }) })
  if (startRun.error) items.push({ id: 'start-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(startRun.error, common('forms.actionFailed')) })
  items.push({ id: 'channel', kind: 'row', label: t('channel'), detail: channelLabel },
    { id: 'version', kind: 'row', label: t('templateVersion'), detail: 'v' + installation.workflowTemplateVersion },
    { id: 'created', kind: 'row', label: t('created'), detail: formatTimestamp(installation.createdAt) },
    { id: 'updated', kind: 'row', label: t('updated'), detail: formatTimestamp(installation.updatedAt) },
    { id: 'triggers', kind: 'row', label: t('triggers') })
  if (isWorkflowAdmin) items.push({ id: 'add-trigger', kind: 'button', label: t('addTrigger'), run: () => setTriggerDialogOpen(true) })
  if (!sortedTriggers.length) items.push({ id: 'no-triggers', kind: 'empty', label: t('noTriggers') })
  for (const trigger of sortedTriggers) items.push({ id: trigger.id, kind: 'row', label: trigger.name
    ?? t('triggerType.' + trigger.type, { defaultValue: trigger.type }), meta: triggerStateSentence(trigger).label,
    detail: [getScheduleSummary(trigger), formatRelativeTime(trigger.nextRunAt)].filter(Boolean).join(' · '),
    run: () => void navigate(triggerUrl(trigger.id)) })
  items.push({ id: 'runs', kind: 'row', label: t('runs') })
  const loading = query(installationRuns.query, t('runsError'))
  if (loading) items.push(...loading)
  else if (!sortedRuns.length) items.push({ id: 'no-runs', kind: 'empty', label: t('noRuns') })
  else for (const run of sortedRuns) {
    const start = run.startedAt ?? run.createdAt
    items.push({ id: run.id, kind: 'row', label: t('runTitle', { id: run.id.slice(0, 8) }),
      detail: [formatRelativeTime(start) ?? formatTimestamp(start), formatDuration(start, run.finishedAt),
        workflowReasonText(run.errorMessage ?? run.summary, t)].filter(Boolean).join(' · '),
      meta: getWorkflowStatusLabel('runStatus', run.status), run: () => setSelectedRunId(run.id) })
  }
  items.push(...footer(installationRuns, true))
  if (isWorkflowAdmin && isTriggerDialogOpen) {
    const close = () => setTriggerDialogOpen(false)
    return <TriggerEditor frame={{ ...frame, items }} agents={agents} channels={channels}
      defaultTarget={{ targetKind: 'workflow', workflowInstallationId: installation.id }} lockTarget
      draftId={'workflow:' + installation.id} onClose={close} onSaved={close}
      workflowInstallations={[installation]} workflowTemplates={sortedTemplates} />
  }
  return <AdminContent {...frame} items={items} />
}

export function WorkflowRun({ frame, state, runId }: WorkflowView & { runId: string }) {
  const { t: common } = useTranslation('common')
  const { state: query } = useAdminList()
  const { isWorkflowAdmin, navigate } = state
  const { t, triggerText, runQuery, cancelRun, retryRun, skipStep, blockStep, unblockStep } = useRunDetail(runId)
  const [opened, show] = useState<string>()
  const items = [...frame.items]
  const loading = query(runQuery, t('thisRunError'))
  if (loading || runQuery.data?.run.id !== runId) return <AdminContent {...frame}
    items={[...items, ...loading ?? [{ id: 'missing', kind: 'empty' as const, label: t('thisRunError') }]]} />
  const { run, steps } = runQuery.data
  const started = run.startedAt ?? run.createdAt
  const mutations = [cancelRun, retryRun, skipStep, blockStep, unblockStep]
  const busy = mutations.some(write => write.isPending) || runQuery.isFetching
  const error = mutations.find(write => write.isError)?.error
  const reset = () => mutations.forEach(write => write.reset())
  const json = (id: string, label: string, value: unknown) => {
    if (value == null || typeof value === 'object' && !Object.keys(value).length) return
    const expanded = opened === id
    items.push({ id, label, kind: 'row', run: () => show(expanded ? undefined : id),
      detail: expanded ? typeof value === 'string' ? value : JSON.stringify(value, null, 2) : undefined })
  }
  items.push({ id: 'run', kind: 'row', label: t('runTitle', { id: run.id.slice(0, 8) }),
    meta: getWorkflowStatusLabel('runStatus', run.status), detail: [t('started') + ' ' + formatTimestamp(started),
      run.finishedAt && t('finished') + ' ' + formatTimestamp(run.finishedAt),
      formatDuration(started, run.finishedAt)].filter(Boolean).join(' · ') })
  const trigger = run.privateManualStart && run.triggerId
  if (trigger) items.push({ id: 'trigger', kind: 'row', label: triggerText('detail.privateManualStart'),
    run: () => void navigate(triggerUrl(trigger)) })
  if (run.retriedFromWorkflowRunId) items.push({ id: 'retry-of', kind: 'row', label: t('retryOf'),
    detail: run.retriedFromWorkflowRunId.slice(0, 8) })
  if (isWorkflowAdmin && isActiveRun(run.status)) items.push({ id: 'cancel', kind: 'button', disabled: busy,
    danger: true, label: t(cancelRun.isPending ? 'cancelling' : 'cancel'),
    run: () => { reset(); cancelRun.mutate({ workflowRunId: run.id }) } })
  if (isWorkflowAdmin && isTerminalRun(run.status)) items.push({ id: 'retry-run', kind: 'button', disabled: busy,
    label: t(retryRun.isPending ? 'retrying' : 'retry'), run: () => { reset(); retryRun.mutate({ workflowRunId: run.id }) } })
  if (error) items.push({ id: 'action-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(error, common('forms.actionFailed')) })
  if (run.errorMessage) items.push({ id: 'run-error', kind: 'notice', tone: 'danger', label: run.errorMessage })
  json('run-input', t('runInput'), run.input)
  json('run-output', t('runOutput'), run.output)
  items.push({ id: 'steps', kind: 'row', label: t('steps') })
  if (!steps.length) items.push({ id: 'empty', kind: 'empty', label: t('noStepRuns') })
  for (const step of steps) {
    const { canSkip, canBlock, canUnblock } = stepActions(isWorkflowAdmin, run.status, step.status)
    const variables = { workflowStepRunId: step.id, workflowRunId: run.id }
    items.push({ id: step.id, kind: 'row', label: (step.sequence + 1) + '. ' + step.title,
      meta: getWorkflowStatusLabel('stepStatus', step.status),
      detail: [t('stepType.' + step.stepType, { defaultValue: step.stepType }), formatDuration(step.startedAt, step.finishedAt),
        step.agentRunId && t('agentRun', { id: step.agentRunId.slice(0, 8) }),
        step.taskId && t('task', { id: step.taskId.slice(0, 8) }),
        workflowReasonText(step.errorMessage, t)].filter(Boolean).join(' · ') })
    const commands = [{ name: 'skip', allowed: canSkip, write: skipStep }, { name: 'block', allowed: canBlock, write: blockStep },
      { name: 'unblock', allowed: canUnblock, write: unblockStep }]
    for (const { name, allowed, write } of commands) if (allowed) items.push({ id: name + '-' + step.id,
      kind: 'button', label: t(name), disabled: busy, run: () => { reset(); write.mutate(variables) } })
    json('input-' + step.id, t('input'), step.input)
    json('output-' + step.id, t('output'), step.output)
  }
  return <AdminContent {...frame} items={items} />
}
