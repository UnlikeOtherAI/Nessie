import type { AppCustomAudience } from '@nessie/schemas'
import { useId } from 'react'
import { useChannels } from '../../../facades/channels/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { useUsers } from '../../../facades/users/hooks'
import { appText } from '../../../i18n/apps'
import { TabBar } from '../../primitives/TabBar'
import { TokenInput } from '../../shared/TokenInput'
import { appConnectScopeCopy, type AppConnectScopeChoice } from './app-connect-scope'

export type AudienceDraft = { choice: AppConnectScopeChoice; scopeId: string; recipients: AppCustomAudience }

export function audienceDraft(choice: AppConnectScopeChoice = 'user', scopeId = '', recipients?: AppCustomAudience): AudienceDraft {
  return { choice, scopeId, recipients: recipients ?? { userIds: [], projectIds: [], allProjects: false } }
}

export function audienceReady({ choice, scopeId, recipients }: AudienceDraft) {
  if (choice === 'custom') return recipients.userIds.length + recipients.projectIds.length > 0 || recipients.allProjects
  return choice === 'user' || choice === 'team' || Boolean(scopeId)
}

type RecipientsProps = { value: AppCustomAudience; set: (value: AppCustomAudience) => void }

export function useCustomRecipients({ value, set }: RecipientsProps) {
  const users = useUsers()
  const projects = useProjects(true)
  const options = [{ id: 'all', label: appText('audience.allProjects') },
    ...(users.data ?? []).filter(user => !user.deactivatedAt).map(user => ({
      id: 'user:' + user.id, label: user.displayName || user.email || appText('audience.memberReference', { id: user.id }),
    })),
    ...(projects.data ?? []).map(project => ({ id: 'project:' + project.id, label: appText('audience.projectName', { name: project.name }) })),
  ]
  const selected = [...value.userIds.map(id => 'user:' + id), ...value.projectIds.map(id => 'project:' + id), ...(value.allProjects ? ['all'] : [])]
  const choose = (keys: string[]) => set({
    userIds: keys.filter(key => key.startsWith('user:')).map(key => key.slice(5)),
    projectIds: keys.filter(key => key.startsWith('project:')).map(key => key.slice(8)), allProjects: keys.includes('all'),
  })
  return { options, selected, choose, users, projects }
}

function CustomRecipients(props: RecipientsProps & { disabled: boolean }) {
  const { options, selected, choose, users, projects } = useCustomRecipients(props)
  const id = useId()
  return <div className="grid gap-1">
    <label htmlFor={id}>{appText('audience.address')}</label>
    <TokenInput id={id} ariaLabel={appText('audience.address')} disabled={props.disabled} options={options}
      placeholder={appText('audience.search')}
      tokens={selected.map(key => options.find(option => option.id === key) ?? { id: key, label: appText('audience.unavailable') })}
      onAdd={key => choose([...new Set([...selected, key])])}
      onRemove={key => choose(selected.filter(item => item !== key))} />
    {(users.isError || projects.isError) && <p role="alert">{appText('audience.loadError')}</p>}
  </div>
}

export function useAudienceTarget(choice: AppConnectScopeChoice) {
  const channels = useChannels({ enabled: choice === 'channel' })
  const projects = useProjects(choice === 'project')
  const target = (choice === 'channel' ? channels.data?.map(c => ({ id: c.id, name: c.label })) : projects.data) ?? []
  return { channels, projects, target }
}

export function AppAudienceField({ disabled = false, value, onChange }: {
  disabled?: boolean; value: AudienceDraft; onChange: (value: AudienceDraft) => void
}) {
  const { choice, scopeId } = value
  const { channels, projects, target } = useAudienceTarget(choice)
  const id = useId()
  return <fieldset className="grid min-w-0 gap-3 text-[color:var(--tx2)]" disabled={disabled}>
    <TabBar<AppConnectScopeChoice> ariaLabel={appText('connect.chooseAudience')} role="radiogroup" size="sm"
      value={choice} menuLayer="modal" onChange={next => {
        if (!disabled && next !== choice) onChange({ ...value, choice: next, scopeId: '' })
      }}
      items={[
        { value: 'user', label: appText('connect.justYou'), testId: 'app-connect-scope-user' },
        { value: 'team', label: appText('connect.team') },
        { value: 'channel', label: appText('connect.channel'), testId: 'app-connect-scope-channel' },
        { value: 'project', label: appText('connect.project'), testId: 'app-connect-scope-project' },
        { value: 'custom', label: appText('audience.custom'), testId: 'app-connect-scope-custom' },
      ]} />
    {(choice === 'project' || choice === 'channel') && <label className="grid gap-1.5">
      {choice === 'project' ? appText('connect.project') : appText('connect.channel')}
      <select aria-describedby={id} className="admin-input" data-testid={'app-connect-' + choice + '-picker'}
        value={scopeId} onChange={event => onChange({ ...value, scopeId: event.target.value })}>
        <option value="">{choice === 'project' ? appText('connect.chooseProject') : appText('connect.chooseChannel')}</option>
        {target.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
      {(choice === 'project' ? projects.isError : channels.isError) && <span role="alert">
        {choice === 'project' ? appText('connect.projectError') : appText('connect.channelError')}
      </span>}
    </label>}
    {choice === 'custom' && <CustomRecipients disabled={disabled} value={value.recipients}
      set={recipients => onChange({ ...value, recipients })} />}
    <span data-testid="app-connect-scope-copy" id={id}>{appConnectScopeCopy(choice, target.find(row => row.id === scopeId)?.name)}</span>
  </fieldset>
}
