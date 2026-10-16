import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Recipient } from '../../../../lib/channel-compose-recipients'
import type { UserRecord } from '../../../../lib/api-client'
import { RecipientBar } from '../../../shared/RecipientBar'
import { Switch } from '../../../primitives/Switch'
import { Section } from '../../../shared/PageBody'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'

type ComputerSharingTabProps = {
  actions: ComputerPageActions
  computer: ComputerDetail
  pending: boolean
  teamName: string
  users: UserRecord[]
}

type Role = 'admin' | 'use'

/**
 * Who can use it: the whole team with one switch, named people with Can use or
 * Admin, projects. Sharing with the team or a project also lets the team's
 * administrators manage the computer, and the page says so. Every change
 * applies at once.
 */
export const ComputerSharingTab = ({ actions, computer, pending, teamName, users }: ComputerSharingTabProps) => {
  const { t } = useTranslation(['computerPage', 'computersHome'])
  const { t: common } = useTranslation('common')
  const [adding, setAdding] = useState<Recipient[]>([])
  const [role, setRole] = useState<Role>('use')
  const [project, setProject] = useState('')
  const sharing = computer.sharing
  if (!sharing) {
    return <Section title={t('people.title')}><p className="text-sm text-[color:var(--tx2)]">{t('people.adminsOnly')}</p></Section>
  }
  const candidates = new Set(sharing.candidates.people.map((person) => person.id))
  const available = users.filter((user) => candidates.has(user.id))
  const roleSelect = (value: Role, label: string, onChange: (next: Role) => void) => (
    <select aria-label={label} className="admin-input" disabled={pending}
      onChange={(event) => onChange(event.target.value as Role)} value={value}>
      <option value="use">{t('people.canUse')}</option>
      <option value="admin">{t('people.admin')}</option>
    </select>
  )
  return (
    <div className="grid gap-8">
      <Section description={t('people.description')} title={t('people.title')}>
        <div className="grid gap-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[color:var(--sep)] px-4 py-3">
            <span className="grid gap-0.5">
              <span className="text-sm font-medium text-[color:var(--tx)]">{t('people.everyone', { team: teamName })}</span>
              <span className="text-xs text-[color:var(--tx3)]">{t('people.everyoneHint')}</span>
            </span>
            <Switch checked={sharing.everyoneInTeam} disabled={pending}
              label={t('people.everyoneLabel', { name: computer.name, team: teamName })}
              onChange={(enabled) => actions.onShare({ enabled, kind: 'team' })} />
          </div>
          <ul className="divide-y divide-[color:var(--sep)]">
            <li className="flex min-h-11 items-center gap-3 py-3">
              <span className="min-w-0 flex-1 text-sm text-[color:var(--tx)]">{sharing.owner}</span>
              <span className="text-xs text-[color:var(--tx3)]">{t('people.owner')}</span>
            </li>
            {sharing.people.map((entry) => (
              <li className="flex items-center gap-3 py-3" key={entry.id}>
                <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx)]">{entry.name ?? common('unknownUser')}</span>
                <span className="w-28 shrink-0">
                  {roleSelect(entry.role, t('people.accessFor', { name: entry.name ?? common('unknownUser') }),
                    (next) => actions.onShare({ kind: 'person', role: next, userId: entry.id }))}
                </span>
                <button className="admin-button admin-button-secondary" disabled={pending}
                  onClick={() => actions.onShare({ kind: 'person', role: null, userId: entry.id })} type="button">
                  {t('people.remove')}
                </button>
              </li>
            ))}
          </ul>
          {available.length ? (
            <form className="grid gap-3" onSubmit={(event) => {
              event.preventDefault()
              for (const recipient of adding) actions.onShare({ kind: 'person', role, userId: recipient.id })
              setAdding([])
            }}>
              <RecipientBar agents={[]} label={t('people.add')} onChange={setAdding} placeholder={t('people.search')}
                recipients={adding} token={null} users={available} />
              <div className="flex flex-wrap items-end gap-3">
                <label className="grid gap-1 text-xs font-medium text-[color:var(--tx2)]">{t('people.access')}
                  {roleSelect(role, t('people.access'), setRole)}
                </label>
                <button className="admin-button admin-button-primary" disabled={!adding.length || pending} type="submit">
                  {t('people.addCount', { count: Math.max(1, adding.length) })}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      </Section>
      <Section description={t('projects.description')} title={t('projects.title')}>
        {sharing.projects.length ? (
          <ul className="divide-y divide-[color:var(--sep)]">
            {sharing.projects.map((entry) => (
              <li className="flex items-center gap-3 py-3" key={entry.id}>
                <span className="min-w-0 flex-1 text-sm text-[color:var(--tx)]">
                  {entry.nameRedacted
                    ? t('computersHome:access.privateProject')
                    : entry.name ?? t('computersHome:access.projectUnavailable')}
                </span>
                <span className="text-xs text-[color:var(--tx3)]">{t('people.canUse')}</span>
                <button className="admin-button admin-button-secondary" disabled={pending}
                  onClick={() => actions.onShare({ enabled: false, kind: 'project', projectId: entry.id })} type="button">
                  {t('people.remove')}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-[color:var(--tx3)]">{t('projects.none')}</p>}
        {sharing.candidates.projects.length ? (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
            event.preventDefault()
            if (project) actions.onShare({ enabled: true, kind: 'project', projectId: project })
            setProject('')
          }}>
            <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-[color:var(--tx2)]">{t('projects.choose')}
              <select className="admin-input" disabled={pending} onChange={(event) => setProject(event.target.value)}
                value={project}>
                <option value="">{t('projects.placeholder')}</option>
                {sharing.candidates.projects.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.name ?? t('computersHome:access.projectUnavailable')}</option>
                ))}
              </select>
            </label>
            <button className="admin-button admin-button-secondary" disabled={!project || pending} type="submit">
              {t('projects.add')}
            </button>
          </form>
        ) : null}
      </Section>
    </div>
  )
}
