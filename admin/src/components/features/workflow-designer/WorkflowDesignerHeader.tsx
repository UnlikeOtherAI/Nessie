import { useTranslation } from 'react-i18next'

import { DEFAULT_WORKFLOW_NAME } from '../../../lib/workflow-designer/constants'
import type { StepMenuGroup, StepMenuItem } from '../../../lib/workflow-designer/types'
import type { WorkflowTestRunState } from './useWorkflowTestRun'
import { ScreenHeader } from '../../shared/ScreenHeader'
import type { PageHeaderAction, PageHeaderMenuAction, PageHeaderMenuItem } from '../../shared/page-header-action-types'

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
  stepMenu: PageHeaderMenuAction
  testRunState: WorkflowTestRunState
  // A save the server refused as stale. The two answers replace Save in place —
  // never a blocking dialog (docs/navigation/overview.md → "Drafts").
  versionConflict: boolean
  onKeepMine: () => void
  onTakeTheirs: () => void
}

/**
 * The one Add step menu (docs/standards/workflow-designer.md → "Adding a
 * step"): every trigger kind, every tool the runner can execute, the
 * converter and every top-level agent, in four groups under one button. A
 * row places that step in the middle of the view; New agent is the one
 * doorway out and comes back here. Built once here so the header and the
 * empty canvas's own button open exactly the same menu.
 */
export const buildStepMenu = (
  groups: StepMenuGroup[],
  onSelect: (item: StepMenuItem) => void,
  t: (key: string, options?: Record<string, unknown>) => string,
): PageHeaderMenuAction => {
  const items: PageHeaderMenuItem[] = []
  groups.forEach((group, index) => {
    if (index > 0) items.push({ id: `${group.key}:separator`, kind: 'separator' })
    items.push({ id: `${group.key}:heading`, kind: 'note', label: group.label })
    for (const item of group.items) {
      const detail =
        group.key === 'tools'
          ? item.meta === 'restricted' || item.meta === t('restricted') ? t('restricted') : undefined
          : group.key === 'transform'
            ? t('transformMeta')
            : group.key === 'agents'
              ? item.meta
              : undefined
      items.push({
        detail,
        icon: item.icon,
        id: `${group.key}:${item.key}`,
        label: group.key === 'trigger' ? t(`triggerType.${item.key}`, { defaultValue: item.label }) : item.label,
        onSelect: () => onSelect(item),
      })
    }
    if (group.items.length === 0 && group.emptyLabel) {
      items.push({ id: `${group.key}:empty`, kind: 'note', label: group.emptyLabel })
    }
    if (group.createItem) {
      const createItem = group.createItem
      items.push({
        icon: createItem.icon,
        id: `${group.key}:${createItem.key}`,
        label: createItem.label,
        onSelect: () => onSelect(createItem),
      })
    }
  })
  return {
    icon: 'plus',
    id: 'add-step',
    items,
    kind: 'menu',
    label: t('addStep'),
    priority: 80,
  }
}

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
  stepMenu,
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
    stepMenu,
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
