import { useTranslation } from 'react-i18next'

import { DEFAULT_WORKFLOW_NAME } from '../../../lib/workflow-designer/constants'
import type { WorkflowTestRunState } from './useWorkflowTestRun'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { ScreenHeader } from '../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../shared/page-header-action-types'

type WorkflowDesignerHeaderProps = {
  workflowName: string
  onWorkflowNameChange: (value: string) => void
  isWorkflowTemplateLoading: boolean
  saveError: string | null
  saveMessage: string | null
  workflowTemplateId?: string
  hasWorkflowToSave: boolean
  isSavingWorkflow: boolean
  onBack: () => void
  /** Creates a workflow that does not exist yet; an existing one saves itself as it changes. */
  onCreate: () => void
  onRetrySave?: () => void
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
 * and what is done to the whole workflow — running it once, and creating it
 * while it does not exist yet. A saved workflow saves itself as it changes
 * (docs/standards/design-system.md → "Settings save as they change"), so it
 * has no Save. Adding a step is done on the canvas, where the step goes
 * (docs/standards/workflow-designer.md → "Adding a step").
 */
export const WorkflowDesignerHeader = ({
  workflowName,
  onWorkflowNameChange,
  isWorkflowTemplateLoading,
  saveError,
  saveMessage,
  workflowTemplateId,
  hasWorkflowToSave,
  isSavingWorkflow,
  onBack,
  onCreate,
  onRetrySave,
  onKeepMine,
  onTakeTheirs,
  onTestRun,
  testRunState,
  versionConflict,
}: WorkflowDesignerHeaderProps) => {
  const { t } = useTranslation('workflows')
  const { t: common } = useTranslation('common')
  const isTestRunBusy = testRunState === 'starting' || testRunState === 'running'
  const status = versionConflict ? undefined
    : isWorkflowTemplateLoading ? t('loadingWorkflow')
      : isSavingWorkflow ? t('saving')
        : onRetrySave ? common('autosave.failed')
          : saveMessage ?? (workflowTemplateId ? t('savedWorkflow') : t('newWorkflow'))
  const choosing = isSavingWorkflow || isWorkflowTemplateLoading
  const actions: PageHeaderAction[] = [
    {
      disabled: !hasWorkflowToSave || isTestRunBusy || isSavingWorkflow || versionConflict,
      icon: 'play',
      id: 'test-run',
      label: ['running','starting'].includes(testRunState) ? t(testRunState) : t('testRun'),
      onSelect: onTestRun,
      priority: 70,
    },
    ...(workflowTemplateId || versionConflict ? [] : [
      {
        disabled: !hasWorkflowToSave || isSavingWorkflow,
        id: 'create',
        label: isSavingWorkflow ? t('creating') : t('createWorkflow'),
        onSelect: onCreate,
        primary: true,
        priority: 100,
      },
    ]),
  ]

  return (
    <ScreenHeader
      actions={actions}
      below={versionConflict || saveError ? (
        <>
          {versionConflict ? (
            <Notice className="flex flex-wrap items-center justify-between gap-2" data-testid="workflow-designer-conflict"
              role="alert" size="sm" tone="warning">
              <span>{t('staleWorkflow')}</span>
              <div className="flex flex-wrap gap-2">
                <Button compact disabled={choosing} onClick={onTakeTheirs}>{t('takeTheirs')}</Button>
                <Button compact disabled={choosing} onClick={onKeepMine} variant="primary">
                  {isSavingWorkflow ? t('saving') : t('keepMine')}
                </Button>
              </div>
            </Notice>
          ) : null}
          {saveError ? (
            <Notice className="flex flex-wrap items-center justify-between gap-2" data-testid="workflow-designer-error"
              role="alert" size="sm" tone="danger">
              <span>{saveError}</span>
              {onRetrySave ? <Button compact disabled={isSavingWorkflow} onClick={onRetrySave}>
                {common('autosave.retry')}
              </Button> : null}
            </Notice>
          ) : null}
        </>
      ) : undefined}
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
