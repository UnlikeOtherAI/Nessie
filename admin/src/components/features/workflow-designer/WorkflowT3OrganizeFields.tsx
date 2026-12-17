import { useTranslation } from 'react-i18next'
import { T3ThreadGroupSchema } from '@nessie/schemas'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { fromLocalInput, toLocalInput } from '../../../lib/local-datetime'
import { collectT3Sessions } from '../../../lib/recent-t3-sessions'
import { knownT3ThreadGroups } from '../../../lib/t3-thread-groups'

const actions = [
  ['pin', 'pin'], ['unpin', 'unpin'], ['snooze', 'snooze'], ['unsnooze', 'wake'],
  ['settle', 'settle'], ['unsettle', 'unsettle'], ['archive', 'archive'], ['unarchive', 'restore'],
] as const
const grouping = [['group', 'group'], ['create_group', 'newGroup'], ['ungroup', 'noGroup']] as const

export function WorkflowT3OrganizeFields({ tool, args, onChange }: {
  tool: string; args: Record<string, unknown>; onChange: (args: Record<string, unknown>) => void
}) {
  const { t, i18n } = useTranslation('dev')
  const { t: workflow } = useTranslation('workflows')
  const modes = tool === 'dev_thread_group' ? grouping : actions
  const action = modes.some(([id]) => id === args.action) ? String(args.action) : ''
  const group = T3ThreadGroupSchema.safeParse(args.group).data
  const { query } = useLocalT3Sessions(undefined, action === 'group')
  const groups = knownT3ThreadGroups(collectT3Sessions(query.data ?? []), i18n.resolvedLanguage ?? i18n.language)
  if (group && !groups.some(candidate => candidate.id === group.id)) groups.push(group)
  const timestamp = typeof args.snoozedUntil === 'string' ? args.snoozedUntil : ''
  return <>
    <label>{workflow('tool')}
      <select value={action} onChange={event => onChange({ action: event.target.value })}>
        <option value="" />
        {modes.map(([key, label]) => <option value={key} key={key}>{t(`t3Organize.${label}`)}</option>)}
      </select>
    </label>
    {action === 'snooze' ? <label>{t('t3Organize.snoozeDialog.when')}
      <input type="datetime-local" value={timestamp && Number.isFinite(Date.parse(timestamp)) ? toLocalInput(timestamp) : ''}
        onChange={event => onChange({ ...args, snoozedUntil: fromLocalInput(event.target.value) ?? '' })} />
    </label> : null}
    {action === 'group' ? <label>{t('t3Organize.group')}
      <select data-nessie-private="t3-groups" value={group?.id ?? ''} onChange={event => {
        const selected = groups.find(candidate => candidate.id === event.target.value)
        onChange(selected ? { action, group: selected } : { action })
      }}>
        <option value="" />
        {groups.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
      </select>
    </label> : null}
    {action === 'create_group' ? <label>{t('t3Organize.groupDialog.name')}
      <input value={typeof args.name === 'string' ? args.name : ''} maxLength={80}
        onChange={event => onChange({ ...args, name: event.target.value })} />
    </label> : null}
  </>
}
