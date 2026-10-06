import { useTranslation } from 'react-i18next'

import { DEFAULT_WORKFLOW_NAME } from '../../../lib/workflow-designer/constants'
import type { WorkflowTestRunState } from './useWorkflowTestRun'
import { ScreenHeader } from '../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../shared/page-header-action-types'

type WorkflowDesignerHeaderProps = {
  workflowName: string
  onWorkflowNameChange: (value: string) => void
  isWorkflowTemplateLoading: boolean
  saveError: string | null
  saveMessage: string | null
  workflowTemplateId?: string
  autoSaveDraft: boolean
  onToggleAutoSaveDraft: () => void
  hasWorkflowToSave: boolean
  isSavingWorkflow: boolean
  onBack: () => void
  onSave: () => void
  onTestRun: () => void
  testRunState: WorkflowTestRunState
  // A save the server refused as stale. The two answers replace Save in place —
  // never a blocking dialog (docs/navigation/overview.md → "Drafts").
  versionConflict: boolean
  onKeepMine: () => void
  onTakeTheirs: () => void
}

/**
 * The designer's one header: the workflow's name, where its saving stands,
 * and the three things done to the whole workflow — saving automatically,
 * running it once, saving it. Adding a step is done on the canvas, where the
 * step goes (docs/standards/workflow-designer.md → "Adding a step").
 */
export const WorkflowDesignerHeader = ({
  workflowName,
  onWorkflowNameChange,
  isWorkflowTemplateLoading,
  saveError,
  saveMessage,
  workflowTemplateId,
  autoSaveDraft,
  onToggleAutoSaveDraft,
  hasWorkflowToSave,
  isSavingWorkflow,
  onBack,
  onKeepMine,
  onSave,
  onTakeTheirs,
  onTestRun,
  testRunState,
  versionConflict,
}: WorkflowDesignerHeaderProps) => {
  const { t } = useTranslation('workflows')
  const isTestRunBusy = testRunState === 'starting' || testRunState === 'running'
  const status = isWorkflowTemplateLoading
    ? t('loadingWorkflow')
    : versionConflict
      ? t('staleWorkflow')
      : saveError
        ? saveError
        : saveMessage ?? (workflowTemplateId ? t('savedWorkflow') : t('newWorkflow'))
  const actions: PageHeaderAction[] = [
    {
      checked: autoSaveDraft,
      id: 'auto-save',
      kind: 'toggle',
      label: t('autoSave'),
      onChange: onToggleAutoSaveDraft,
      priority: 40,
    },
    {
      disabled: !hasWorkflowToSave || isTestRunBusy || isSavingWorkflow,
      icon: 'play',
      id: 'test-run',
      label: ['running','starting'].includes(testRunState) ? t(testRunState) : t('testRun'),
      onSelect: onTestRun,
      priority: 70,
    },
    ...(versionConflict
      ? [
        {
          id: 'take-theirs',
          label: t('takeTheirs'),
          onSelect: onTakeTheirs,
          priority: 90,
        },
        {
          disabled: isSavingWorkflow,
          id: 'keep-mine',
          label: isSavingWorkflow ? t('saving') : t('keepMine'),
          onSelect: onKeepMine,
          primary: true,
          priority: 100,
        },
      ]
      : [
        {
          disabled: !hasWorkflowToSave || isSavingWorkflow,
          id: 'save',
          label: isSavingWorkflow ? t('saving') : t('save'),
          onSelect: onSave,
          primary: true,
          priority: 100,
        },
      ]),
  ]

  return (
    <ScreenHeader
      actions={actions}
      eyebrow={status}
      // The designer's edit origin is not something the registry can name —
      // it is whichever workflow (or the list) sent the reader here, carried
      // as a return address — so it declares `flowOwnsBack` and keeps the one
      // control on every layout rather than growing a second doorway beside
      // the shared one (docs/navigation/deep-links-and-headers.md §9).
      flowOwnsBack
      onBack={onBack}
      title={t('designer')}
      titleInput={{
        ariaLabel: t('workflowName'),
        onChange: onWorkflowNameChange,
        placeholder: t('untitledWorkflow'),
        value: workflowName === DEFAULT_WORKFLOW_NAME ? t('untitledWorkflow') : workflowName,
      }}
    />
  )
}
