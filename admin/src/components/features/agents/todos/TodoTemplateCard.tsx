import type { AgentTodoTemplateRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Pill } from '../../../primitives/Pill'
import { ExpandableTable } from '../../../shared/ExpandableTable'
import type { ApprovalRequest } from '../../../../facades/approvals/hooks'
import { templateStatusTone } from './todo-presentation'
import { ScheduledTodoTemplate } from './ScheduledTodoTemplate'
import type { AgentRecord, AgentTriggerRecord, ChannelRecord } from '../../../../lib/api-client'

type TodoTemplateCardProps = {
  canManageTemplates: boolean
  canSchedule: boolean
  agent: AgentRecord
  channels: ChannelRecord[]
  onArchive: (template: AgentTodoTemplateRecord) => void
  onEdit: (template: AgentTodoTemplateRecord) => void
  onRefuseOwnerAction: () => void
  proposal?: ApprovalRequest
  template: AgentTodoTemplateRecord
  trigger?: AgentTriggerRecord
}

/**
 * One template as a dense table, matching the instance rows: a summary line,
 * then one row per step with its instructions as a clamped second line. The
 * full text stays reachable through the row's title attribute and the editor.
 */
export const TodoTemplateCard = ({
  canManageTemplates,
  canSchedule,
  agent,
  channels,
  onArchive,
  onEdit,
  onRefuseOwnerAction,
  proposal,
  template,
  trigger,
}: TodoTemplateCardProps) => {
  const { t } = useTranslation('agents')
  const ownerAction = (action: () => void) => {
    if (canManageTemplates) action()
    else onRefuseOwnerAction()
  }

  return (
    <article className="admin-card overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
        <h3 className="truncate text-sm font-semibold text-[color:var(--tx)]">{template.name}</h3>
        <Pill size="sm" tone={templateStatusTone(template.status)}>{t(`todos.templateStatus.${template.status}`)}</Pill>
        {template.authorType === 'agent' ? (
          <Pill size="sm" tone="warning">{t('todos.templates.proposedByAgent')}</Pill>
        ) : null}
        {proposal?.status === 'rejected' ? <Pill size="sm" tone="danger">{t('todos.templates.rejected')}</Pill> : null}
        <span className="truncate text-xs text-[color:var(--tx3)]" title={template.description ?? ''}>
          {t('todos.templates.stepCount', { count: template.steps.length })}
          {template.description ? ` · ${template.description}` : ''}
        </span>
        <div className="ml-auto flex shrink-0 gap-2">
          <button
            className="admin-button admin-button-secondary"
            onClick={() => ownerAction(() => onEdit(template))}
            type="button"
          >
            {t('todos.templates.edit')}
          </button>
          {template.status !== 'archived' ? (
            <button
              className="admin-button admin-button-danger"
              onClick={() => ownerAction(() => onArchive(template))}
              type="button"
            >
              {t('todos.templates.archive')}
            </button>
          ) : null}
          {/* Deliberately status, not a decision. An approval is answered on
              its card in the conversation the agent proposed it in, and the
              same question offered in two places is two places to keep in
              step — the reason the approvals page went away. */}
          {proposal?.status === 'pending' ? (
            <Pill size="sm" tone="warning">{t('todos.templates.awaitingApproval')}</Pill>
          ) : null}
        </div>
      </div>

      <ExpandableTable expandable={false} label={t('todos.templates.stepsFor', { name: template.name })}>
        <table className="admin-table w-full border-collapse border-t border-[color:var(--sep)]">
          <tbody>
            {template.steps.map((step, index) => (
              <tr className="border-t border-[color:var(--sep)]" key={step.key}>
                <td className="w-8 py-2 pl-4 pr-0 align-top text-xs text-[color:var(--tx3)]">
                  {index + 1}
                </td>
                <td className="min-w-0 px-2 py-2 pr-4">
                  <div className="truncate text-sm font-medium text-[color:var(--tx)]" title={step.title}>
                    {step.title}
                  </div>
                  <div className="truncate text-xs leading-5 text-[color:var(--tx2)]" title={step.instructions}>
                    {step.instructions}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ExpandableTable>

      {template.status === 'active' && canSchedule ? (
        <div className="border-t border-[color:var(--sep)] px-4 py-2.5">
          <ScheduledTodoTemplate agent={agent} channels={channels} templateId={template.id} trigger={trigger} />
        </div>
      ) : null}
    </article>
  )
}
