import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  WorkflowInstallationRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'
import { useDeleteWorkflowTemplate } from '../../../facades/workflows/hooks'
import { ConfirmMutationDialog } from '../../shared/ConfirmMutationDialog'
import { EmptyState } from '../../shared/EmptyState'
import { Row, RowList } from '../../shared/RowList'
import { Icon, type IconName } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import {
  formatRelativeTime,
  formatTimestamp,
  getInstallationTone,
} from './presentation'
import { downloadWorkflowExport } from './workflow-transfer'

/**
 * Template detail: what the workflow does (step chain), then where it runs
 * (installations, drill-down). "Install" is the primary action — it turns the
 * saved definition into something that can actually fire.
 */

type WorkflowTemplateDetailProps = {
  /** Whether the visual designer can open here; a phone offers no way into it. */
  canEdit: boolean
  installations: WorkflowInstallationRecord[]
  isInstalling: boolean
  onDeleted?: () => void
  onInstall: () => void
  onEdit: () => void
  onSelectInstallation: (installationId: string) => void
  selectedInstallationId?: string
  template: WorkflowTemplateRecord
}

const STEP_TYPE_ICONS: Record<string, IconName> = {
  agent: 'bot',
  agent_task: 'bot',
  environment_launch: 'server',
  tool: 'tools',
  tool_call: 'tools',
  trigger: 'zap',
}

export const WorkflowTemplateDetail = ({
  canEdit,
  installations,
  isInstalling,
  onDeleted,
  onInstall,
  onEdit,
  onSelectInstallation,
  selectedInstallationId,
  template,
}: WorkflowTemplateDetailProps) => {
  const { t } = useTranslation('workflows')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const deleteWorkflowTemplate = useDeleteWorkflowTemplate()
  const steps = template.graph.steps
  const installationCount = Math.max(
    installations.length,
    template.installationSummary?.total ?? 0,
  )
  const hasInstallations = installationCount > 0

  return (
    <div className="grid max-w-3xl gap-5">
      <div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-lg font-semibold text-[var(--tx)]">
                {template.name}
              </h2>
              <Pill tone={hasInstallations ? 'accent' : 'muted'}>
                {hasInstallations ? t('installed') : t('draft')}
              </Pill>
            </div>
            <div className="mt-0.5 text-xs text-[color:var(--tx3)]">
              {t('templateSummary', { version: template.version, count: steps.length, date: formatRelativeTime(template.updatedAt) ?? formatTimestamp(template.updatedAt) })}
            </div>
          </div>
          <div className="flex flex-shrink-0 flex-wrap items-center justify-end gap-2">
            <button
              className="admin-button admin-button-primary"
              disabled={isInstalling}
              onClick={onInstall}
              type="button"
            >
              {isInstalling ? t('installing') : t('install')}
            </button>
            {canEdit ? (
              <button
                className="admin-button admin-button-secondary"
                onClick={onEdit}
                type="button"
              >
                {t('openDesigner')}
              </button>
            ) : null}
            <button
              className="admin-button admin-button-secondary"
              onClick={() => downloadWorkflowExport(template)}
              type="button"
            >
              {t('export')}
            </button>
            <button
              className="admin-button admin-button-danger"
              data-testid="workflow-template-delete"
              disabled={hasInstallations || deleteWorkflowTemplate.isPending}
              onClick={() => setConfirmDelete(true)}
              title={hasInstallations ? t('deleteInstalledDisabled') : undefined}
              type="button"
            >
              {t('delete')}
            </button>
          </div>
        </div>
        {template.description ? (
          <p className="mt-3 text-sm leading-6 text-[color:var(--tx2)]">
            {template.description}
          </p>
        ) : null}
      </div>

      <section>
        <SectionLabel>{t('steps')}</SectionLabel>
        {steps.length === 0 ? (
          <EmptyState className="mt-3">
            {t('noStepsDefined')}
          </EmptyState>
        ) : (
          <RowList className="mt-3" label={t('steps')}>
            {steps.map((step, index) => (
              <Row
                key={step.id}
                leading={
                  <span className="flex items-center gap-2">
                    <span className="w-5 text-right text-xs tabular-nums text-[color:var(--tx3)]">
                      {index + 1}
                    </span>
                    <Icon
                      className="text-[color:var(--tx3)]"
                      name={STEP_TYPE_ICONS[step.type] ?? 'settings'}
                      size="sm"
                    />
                  </span>
                }
                title={step.title ?? step.type}
                trailing={
                  <span className="text-xs text-[color:var(--tx3)]">{t(`stepType.${step.type}`, { defaultValue: step.type })}</span>
                }
              />
            ))}
          </RowList>
        )}
      </section>

      <section>
        <div className="flex items-baseline justify-between gap-3">
          <SectionLabel>{t('installations')}</SectionLabel>
          <div className="text-xs text-[color:var(--tx3)]">
            {t('total', { count: installations.length })}
          </div>
        </div>
        {installations.length === 0 ? (
          <EmptyState className="mt-3">
            {t('notInstalled')}
          </EmptyState>
        ) : (
          <RowList className="mt-3" label={t('installations')}>
            {installations.map((installation) => (
              <Row
                key={installation.id}
                onClick={() => onSelectInstallation(installation.id)}
                selected={installation.id === selectedInstallationId}
                subtitle={
                  t('installationUpdated', { version: installation.workflowTemplateVersion, date: formatRelativeTime(installation.updatedAt) ?? formatTimestamp(installation.updatedAt) })
                }
                title={t('installationTitle', { id: installation.id.slice(0, 8) })}
                trailing={
                  <Pill height="control" tone={getInstallationTone(installation.status)}>
                    {t(`installationStatus.${installation.status}`, { defaultValue: installation.status })}
                  </Pill>
                }
              />
            ))}
          </RowList>
        )}
      </section>

      <ConfirmMutationDialog
        body={t('deleteWorkflowBody')}
        cancelLabel={t('cancel')}
        confirmLabel={t('delete')}
        destructive
        errorFallback={t('deleteWorkflowError')}
        mutation={deleteWorkflowTemplate}
        onClose={() => setConfirmDelete(false)}
        onSuccess={onDeleted}
        open={confirmDelete}
        pendingLabel={t('deleting')}
        title={t('deleteWorkflowQuestion', { name: template.name })}
        variables={confirmDelete ? template.id : null}
      />
    </div>
  )
}
