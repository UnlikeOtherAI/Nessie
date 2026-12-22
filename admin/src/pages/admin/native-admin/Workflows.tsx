import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkflowPage, workflowsPath, WORKFLOW_DESIGNER_PATH } from '../../WorkflowsPage'
import { useDeleteWorkflowTemplate } from '../../../facades/workflows/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { WorkflowTemplateRecord } from '../../../lib/api-client'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { saveDownloadBlob } from '../../../lib/uploads'
import { buildWorkflowExport } from '../../../components/features/workflows/workflow-transfer'
import { useWorkflowImport } from '../../../components/features/workflows/WorkflowImportButton'
import { summarizeInstallations } from '../../../components/features/workflows/WorkflowsListColumn'
import { formatRelativeTime, formatTimestamp, getWorkflowStatusLabel,
  workflowReasonText } from '../../../components/features/workflows/presentation'
import { AdminContent, useAdminList } from './AdminContent'
import { readAdminFile } from './AdminFile'
import type { AccountFrame } from './AccountSection'
import { Installation, WorkflowRun } from './WorkflowRun'
import { textField } from './AdminFields'

export type WorkflowView = { frame: AccountFrame; state: ReturnType<typeof useWorkflowPage> }

export function Workflows(frame: AccountFrame) {
  const state = useWorkflowPage()
  const { t, isWorkflowAdmin, selectedRunId, selectedInstallationId, selectedInstallation, selectedTemplateId,
    selectedTemplate, updateParams, showFailedRuns, exactTemplate, exactInstallation } = state
  const { state: query } = useAdminList()
  const { t: common } = useTranslation('common')
  const items = [...frame.items]
  const back = (run: () => void) => items.push({ id: 'return', kind: 'button', label: common('back'), run })
  const view = { frame: { ...frame, items }, state }
  if (selectedRunId) {
    back(() => state.setSelectedRunId(undefined))
    return <WorkflowRun {...view} key={selectedRunId} runId={selectedRunId} />
  }
  if (selectedInstallationId) {
    back(() => updateParams({ installation: null, run: null }))
    if (selectedInstallation?.id === selectedInstallationId) {
      return <Installation {...view} key={selectedInstallation.id} installation={selectedInstallation} />
    }
  } else if (selectedTemplateId && isWorkflowAdmin) {
    back(() => updateParams({ template: null }))
    if (selectedTemplate) return <Template {...view} key={selectedTemplate.id} template={selectedTemplate} />
  } else if (showFailedRuns) {
    back(() => updateParams({ failedRuns: null, run: null }))
    return <Failures {...view} />
  } else return <Catalogue {...view} />
  items.push(...query(selectedInstallationId ? exactInstallation : exactTemplate, t('loadWorkflowsError'))
    ?? [{ id: 'missing', kind: 'empty' as const, label: t('loadWorkflowsError') }])
  return <AdminContent {...frame} items={items} />
}

function Catalogue({ frame, state }: WorkflowView) {
  const { t: common } = useTranslation('common')
  const { t, failureCount, failedRuns, setShowFailedRuns, filteredTemplates, templatesList, sortedTemplates,
    searchQuery, setSearchQuery, selectTemplate, isWorkflowAdmin, designerAvailable, openNewWorkflow } = state
  const { state: query, footer } = useAdminList()
  const [importing, show] = useState(false)
  const items = [...frame.items]
  items.push({ id: 'failed', kind: 'row', label: t('failedToggle'), run: () => setShowFailedRuns(true),
    detail: failureCount.isError ? t('failedRunsError') : t('failedCount', { count: failureCount.data ?? failedRuns.length }) })
  if (isWorkflowAdmin) {
    if (designerAvailable) items.push({ id: 'new-workflow', kind: 'button', label: t('newWorkflow'),
      primary: true, run: openNewWorkflow })
    items.push({ id: 'import', kind: 'button', label: t('import'), run: () => show(true) },
      textField('workflow-search', t('searchWorkflows'), searchQuery, setSearchQuery, { limit: 512 }))
    const loading = query(templatesList.query, t('loadWorkflowsError'))
    if (loading) items.push(...loading)
    else if (!filteredTemplates.length) items.push({ id: 'empty', kind: 'empty',
      label: t(sortedTemplates.length ? 'noSearchResults' : 'noWorkflows') })
    for (const template of loading ? [] : filteredTemplates) {
      const count = template.installationSummary?.total
      const detail = ['v' + template.version, t('stepCount', { count: template.graph.steps.length }),
        count ? t('installationCount', { count }) : null, formatRelativeTime(template.updatedAt) ?? formatTimestamp(template.updatedAt)]
        .filter(Boolean).join(' · ')
      items.push({ id: template.id, kind: 'row', label: template.name, detail,
        meta: summarizeInstallations(template.installationSummary, t)?.label, run: () => selectTemplate(template) })
    }
    items.push(...footer(templatesList, true))
    if (importing) return <ImportWorkflow frame={{ ...frame, items }}
      close={() => show(false)} select={selectTemplate} />
  } else items.push({ id: 'denied', kind: 'empty', label: common('adminAccessRequired') })
  return <AdminContent {...frame} items={items} />
}

function ImportWorkflow({ frame, close, select }: {
  frame: AccountFrame; close: () => void; select: (template: WorkflowTemplateRecord) => void
}) {
  const { t, importFile, error, setError, createWorkflowTemplate } = useWorkflowImport({ onImported: select })
  const [attempt, read] = useState<string>()
  const [picked, pick] = useState(false)
  const [reading, setReading] = useState(false)
  const busy = reading || createWorkflowTemplate.isPending || !!attempt
  const cancel = () => { if (!busy) close() }
  const items: AdminItem[] = [
    { id: 'workflow-file', kind: 'workflowFile', label: t('workflowFile'), detail: '.workflow.json', disabled: busy,
      selected: attempt, error: t('couldNotReadFile'), run: receipt => {
        if (!receipt || typeof receipt !== 'object') return
        if ('picked' in receipt && !busy) {
          setError(undefined)
          pick(receipt.picked === true)
        }
        if (!attempt || !('attempt' in receipt) || receipt.attempt !== attempt) return
        read(undefined)
        const file = readAdminFile(receipt, 'workflowFile')
        if (!file) { setError(t('couldNotReadFile')); return }
        setReading(true)
        void importFile(file).finally(() => setReading(false))
      } },
  ]
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  items.push({ id: 'import-file', kind: 'button', disabled: !picked || busy, primary: true,
    label: t(busy ? 'importing' : 'import'), run: () => read(crypto.randomUUID()) },
  { id: 'cancel', kind: 'button', disabled: busy, label: t('cancel'), run: cancel })
  return <AdminContent {...frame} sheet={{ title: t('importWorkflow'), close: cancel, items }} />
}

function Failures({ frame, state }: WorkflowView) {
  const { state: query, footer } = useAdminList()
  const { t, failedRuns, failedRunsList, updateParams } = state
  const items: AdminItem[] = [...frame.items, { id: 'failures', kind: 'row', label: t('failedRuns') }]
  const loading = query(failedRunsList.query, t('failedRunsError'))
  if (loading) items.push(...loading)
  else if (!failedRuns.length) items.push({ id: 'empty', kind: 'empty', label: t('noFailedRuns') })
  else for (const run of failedRuns) items.push({ id: run.id, kind: 'row', label: t('runTitle', { id: run.id.slice(0, 8) }),
    detail: workflowReasonText(run.errorMessage ?? run.summary, t) ?? t('failedRuns'),
    meta: formatRelativeTime(run.finishedAt ?? run.updatedAt) ?? formatTimestamp(run.updatedAt),
    run: () => updateParams({ failedRuns: '1', installation: null, run: run.id }) })
  return <AdminContent {...frame} items={[...items, ...footer(failedRunsList, true)]} />
}

function Template({ frame, state, template }: WorkflowView & { template: WorkflowTemplateRecord }) {
  const { t, installationsList, selectedTemplateInstallations: installations, updateParams, navigate,
    installWorkflowTemplate: install, designerAvailable, searchParams } = state
  const { t: common } = useTranslation('common')
  const { state: query, footer } = useAdminList()
  const content = useTeamContentContext()
  const remove = useDeleteWorkflowTemplate()
  const [confirm, show] = useState(false)
  const [exporting, wait] = useState(false)
  const [failed, fail] = useState(false)
  const download = async () => {
    fail(false)
    wait(true)
    try {
      const { fileName, json } = buildWorkflowExport(template)
      await saveDownloadBlob(new Blob([json], { type: 'application/json' }), fileName, content)
    } catch { fail(true) } finally { wait(false) }
  }
  const installed = !!(template.installationSummary?.total || installationsList.total || installations.length)
  const canDelete = !installed && !install.isPending && !installationsList.query.isFetching
    && !installationsList.query.isError && !installationsList.query.isPlaceholderData
  const items: AdminItem[] = [...frame.items, { id: 'template', kind: 'row', label: template.name, meta: t(installed ? 'installed' : 'draft'),
    detail: t('templateSummary', { version: template.version, count: template.graph.steps.length,
      date: formatRelativeTime(template.updatedAt) ?? formatTimestamp(template.updatedAt) }) }]
  if (template.description) items.push({ id: 'description', kind: 'notice', label: template.description })
  items.push({ id: 'install', kind: 'button', label: t(install.isPending ? 'installing' : 'install'),
    primary: true, disabled: install.isPending, run: () => install.mutate({ workflowTemplateId: template.id }, {
      onSuccess: row => updateParams({ installation: row.id, run: null }),
    }) })
  if (designerAvailable) items.push({ id: 'design', kind: 'button', label: t('openDesigner'),
    run: () => void navigate(WORKFLOW_DESIGNER_PATH + '/' + template.id, {
      state: { returnTo: workflowsPath(searchParams, template.id) },
    }) })
  items.push({ id: 'export', kind: 'button', disabled: exporting, label: t('export'), run: () => void download() },
    { id: 'delete', kind: 'button', danger: true, label: t('delete'), disabled: !canDelete, run: () => show(true) })
  if (installed) items.push({ id: 'installed', kind: 'notice', label: t('deleteInstalledDisabled') })
  if (failed || install.error) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
    label: formErrorMessage(install.error, common('forms.actionFailed')) })
  items.push({ id: 'steps', kind: 'row', label: t('stepsSection') })
  if (!template.graph.steps.length) items.push({ id: 'no-steps', kind: 'empty', label: t('noStepsDefined') })
  template.graph.steps.forEach((step, index) => {
    const type = step.type === 'agent' ? t('agent') : t('stepType.' + step.type, { defaultValue: step.type })
    const title = step.title?.trim()
    items.push({ id: 'step-' + index, kind: 'row', label: (index + 1) + '. ' + (title || type),
      detail: title && title !== type ? type : undefined })
  })
  items.push({ id: 'installations', kind: 'row', label: t('installations') })
  const loading = query(installationsList.query, t('loadWorkflowsError'))
  if (loading) items.push(...loading)
  else if (!installations.length) items.push({ id: 'empty', kind: 'empty', label: t('notInstalled') })
  else for (const row of installations) {
    if (row.workflowTemplateId !== template.id) continue
    items.push({ id: row.id, kind: 'row', label: t('installationTitle', { id: row.id.slice(0, 8) }),
      detail: t('installationUpdated', { version: row.workflowTemplateVersion,
        date: formatRelativeTime(row.updatedAt) ?? formatTimestamp(row.updatedAt) }),
      meta: getWorkflowStatusLabel('installationStatus', row.status), run: () => updateParams({ installation: row.id, run: null }) })
  }
  items.push(...footer(installationsList))
  let sheet: AdminSheet | undefined
  if (confirm && canDelete) {
    const close = () => { if (!remove.isPending) { remove.reset(); show(false) } }
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: t('deleteWorkflowBody') }]
    if (remove.error) body.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(remove.error, t('deleteWorkflowError')) })
    body.push({ id: 'confirm', kind: 'button', label: t(remove.isPending ? 'deleting' : 'delete'), disabled: remove.isPending,
      danger: true, run: () => remove.mutate(template.id, {
        onSuccess: () => updateParams({ installation: null, template: null, run: null }),
      }) }, { id: 'cancel', kind: 'button', label: t('cancel'), disabled: remove.isPending, run: close })
    sheet = { title: t('deleteWorkflowQuestion', { name: template.name }), items: body, close }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}
