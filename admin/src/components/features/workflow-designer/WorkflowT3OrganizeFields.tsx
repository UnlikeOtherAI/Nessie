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
const grouping = [['group', 'group'], ['create_group', 'newGroup'], ['ungroup', 'clearGroup']] as const

export function WorkflowT3OrganizeFields({ tool, args, onChange }: {
  tool: string; args: Record<string, unknown>; onChange: (args: Record<string, unknown>) => void
}) {
  const { t, i18n } = useTranslation('dev')
  const modes = tool === 'dev_thread_group' ? grouping : actions
  const action = modes.some(([id]) => id === args.action) ? String(args.action) : ''
  const group = T3ThreadGroupSchema.safeParse(args.group).data
  const { query } = useLocalT3Sessions(undefined, action === 'group')
  const groups = knownT3ThreadGroups(collectT3Sessions(query.data ?? []), i18n.resolvedLanguage ?? i18n.language)
  if (group && !groups.some(candidate => candidate.id === group.id)) groups.push(group)
  const timestamp = typeof args.snoozedUntil === 'string' ? args.snoozedUntil : ''
  const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
  const retire = args.retire === true
  const retirementAction = action === 'settle' || action === 'archive'
  return <>
    <label>{t('t3Organize.action')}
      <select value={action} onChange={event => onChange({
        action: event.target.value, ...(sessionId ? { sessionId } : {}),
      })}>
        <option value="" />
        {modes.map(([key, label]) => <option value={key} key={key}>{t(`t3Organize.${label}`)}</option>)}
      </select>
    </label>
    {action ? <label>{t('t3Organize.sessionId')}
      <input value={sessionId} placeholder={t('t3Organize.currentSession')} onChange={event => {
        const rest = { ...args }
        delete rest.sessionId
        delete rest.retire
        onChange(event.target.value ? { ...rest, sessionId: event.target.value, ...(retire ? { retire } : {}) } : rest)
      }} />
    </label> : null}
    {retirementAction && sessionId ? <label>
      <input type="checkbox" checked={retire} onChange={event => {
        const rest = { ...args }
        delete rest.retire
        onChange(event.target.checked ? { ...rest, retire: true } : rest)
      }} />
      {t('t3Organize.retire')}
    </label> : null}
    {action === 'snooze' ? <>
      {typeof args.snoozedUntil === 'string' ? <label>{t('t3Organize.snoozeDialog.when')}
        <input type="datetime-local" value={timestamp && Number.isFinite(Date.parse(timestamp)) ? toLocalInput(timestamp) : ''}
          onChange={event => onChange({ ...args, snoozedUntil: fromLocalInput(event.target.value) ?? '' })} />
      </label> : null}
      <label>{t('t3Organize.snoozeMinutes')}
        <input type="number" min={1} max={43200}
          value={typeof args.snoozeMinutes === 'number' ? args.snoozeMinutes : ''}
          onChange={event => {
            const rest = { ...args }
            delete rest.snoozedUntil
            delete rest.snoozeMinutes
            onChange(event.target.value ? { ...rest, snoozeMinutes: event.target.valueAsNumber } : rest)
          }} />
      </label>
    </> : null}
    {action === 'group' ? <label>{t('t3Organize.group')}
      <select data-nessie-private="t3-groups" value={group?.id ?? ''} onChange={event => {
        const selected = groups.find(candidate => candidate.id === event.target.value)
        onChange({ action, ...(sessionId ? { sessionId } : {}), ...(selected ? { group: selected } : {}) })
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
