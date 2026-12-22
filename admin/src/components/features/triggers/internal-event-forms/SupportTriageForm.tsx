import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useProjectBoards } from '../../../../facades/boards/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { useProjects } from '../../../../facades/projects/hooks'
import { fieldLabelClass } from '../trigger-config'
import { TriggerFieldError, triggerFieldErrorAria } from '../TriggerFieldParts'
import type { InternalEventFormProps } from './index'
import { InternalEventInstructionsField, instructionsOf, withInstructions } from './InternalEventInstructionsField'

export function useSupportTriage(values: InternalEventFormProps['values']) {
  const { t } = useTranslation('triggers')
  const endpoints = useCommsEndpoints()
  const projects = useProjects()
  const projectId = String(values['projectId'] ?? '')
  const boards = useProjectBoards(projectId || undefined)
  const native = (boards.data ?? []).filter(board => !board.managedSourceId)
  const channels = (endpoints.data?.endpoints ?? []).filter(row =>
    row.canManageAgents && row.status === 'active' && row.audience !== 'personal')
  const none = projectId && !boards.isLoading && !native.length
  return { t, endpoints, projects, projectId, boards, native, channels, none }
}

export const SupportTriageForm = ({ values, errors, onChange }: InternalEventFormProps) => {
  const { t, endpoints, projects, projectId, boards, native, channels, none } = useSupportTriage(values)
  const field = (key: string, label: string, placeholder: string, options: { id: string; name: string }[],
    disabled: boolean, help?: string) => <div className="grid gap-1.5">
    <label className={fieldLabelClass} htmlFor={'support-' + key}>{label}</label>
    <select className="admin-input" id={'support-' + key} value={String(values[key] ?? '')}
      {...triggerFieldErrorAria(key, errors[key])} disabled={disabled}
      onChange={event => onChange({ ...values, [key]: event.target.value,
        ...(key === 'projectId' ? { boardId: '' } : {}) })}>
      <option value="">{placeholder}</option>
      {options.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
    </select>
    {help && <span className="text-xs text-[color:var(--tx3)]">{help}</span>}
    <TriggerFieldError field={key} message={errors[key]} />
  </div>
  return <div className="grid gap-4">
    {field('endpointId', t('fields.channel'), t('support.chooseChannel'),
      channels.map(row => ({ id: row.id, name: row.label })), endpoints.isLoading || !channels.length,
      t(!endpoints.isLoading && !channels.length ? 'support.noChannel' : 'support.channelHelp'))}
    {field('projectId', t('fields.issueProject'), t('fields.issueProjectPlaceholder'),
      projects.data ?? [], projects.isLoading)}
    {field('boardId', t('ticket.board'), t('support.chooseBoard'), native,
      !projectId || boards.isLoading || !native.length, t(none ? 'support.noBoard' : 'support.boardHelp'))}
    {none && <Link className="text-sm underline" to={'/projects/' + projectId + '/board'} target="_blank"
      rel="noreferrer">{t('fields.issueOpenBoard')}</Link>}
    <InternalEventInstructionsField error={errors['instructions']} id="support-instructions" rows={4}
      placeholder={t('support.example')} onChange={general => onChange(withInstructions(values, general))}
      value={instructionsOf(values)} />
  </div>
}
