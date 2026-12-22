import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ORGANISATION_ACCOUNTS, teamAccountsScope, useAccounts } from '../../../facades/accounts/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { useAdministratorContacts } from '../../../facades/users/administrator-contacts'
import { appText } from '../../../i18n/apps'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAdministratorContact } from '../../../components/shared/AdministratorContact'
import { lockedAppRow } from '../../../components/features/apps/app-lock-presentation'
import { useAppLocks } from '../../../components/features/apps/LockedAppsList'
import type { CloudBrowserLevel } from '../../../components/features/browser-cloud/CloudBrowserPanel'
import { useAccountRows } from './AccountRows'
import { AdminContent, useAdminList } from './AdminContent'
import { BrowserHome } from './BrowserHome'
import { ConnectMailbox } from './ConnectMailbox'

export default function CompanyConnections({ publish }: AdminPublisher) {
  const { t: operations } = useTranslation('operations')
  const { t } = useTranslation('settingsConnections')
  const { me } = useAuthSession()
  const canManage = useIsOrganizationAdmin()
  const names = useAdministratorContacts(!canManage)
  const contact = useAdministratorContact({ names })
  const title = operations('adminPages.companyConnections')
  if (!canManage) return <AdminContent publish={publish} title={title} items={[
    { id: 'contact', kind: 'notice', label: t('accountPage.companyConnectionsOnlyAdmins') + ' ' + contact },
  ]} />
  return <Connections key={[me?.user.id, me?.context.organizationId, me?.context.teamId].join('/')}
    publish={publish} title={title} teamId={me?.context.teamId ?? null} />
}

function Connections({ title, teamId, publish }: AdminPublisher & { title: string; teamId: string | null }) {
  const { t } = useTranslation('settingsConnections')
  const { t: mail } = useTranslation('mailConnections')
  const { state } = useAdminList()
  const rows = useAccountRows()
  const selected = useSessionTeam()
  const team = selected?.id === teamId ? selected : null
  const company = useAccounts(ORGANISATION_ACCOUNTS, true)
  const shared = useAccounts(teamId ? teamAccountsScope(teamId) : '', Boolean(teamId))
  const [adding, show] = useState(false)
  const [connected, done] = useState(false)
  const locked = useLockedItems()
  const items: AdminItem[] = []
  if (connected) items.push({ id: 'connected', kind: 'notice', tone: 'success',
    label: t('accountPage.mailboxConnectedNotice') })
  items.push({ id: 'accounts', kind: 'row', label: t('accountPage.accountsTitle'),
    detail: team ? t('accountPage.companySubtitle', { team: team.name }) : undefined })
  const pending = state({
    isPending: company.isPending || (!!teamId && shared.isPending),
    isError: company.isError || (!!teamId && shared.isError),
    refetch: () => { void company.refetch(); if (teamId) void shared.refetch() },
  }, t('accountPage.accountsLoadError'))
  const teamAccounts = teamId ? shared.data?.accounts ?? [] : []
  const organisation = company.data?.accounts ?? []
  if (pending) items.push(...pending)
  else if (!teamAccounts.length && !organisation.length) {
    items.push({ id: 'empty', kind: 'empty', label: t('accountPage.companyEmpty') })
  } else items.push(...rows([...teamAccounts, ...organisation]))
  if (team) items.push({ id: 'mailboxes', kind: 'row', label: t('accountPage.sharedMailboxesFor', { team: team.name }),
    detail: t('accountPage.sharedMailboxDescription') },
  { id: 'connect', kind: 'button', label: mail('setup.connectEmail'), run: () => { done(false); show(true) } })
  items.push(...locked)
  const levels: CloudBrowserLevel[] = []
  if (company.isSuccess && !organisation.some(account => account.kind === 'browser')) {
    levels.push({ scope: 'organization', label: t('accountPage.homepageOrganisation') })
  }
  if (team && shared.isSuccess && !teamAccounts.some(account => account.kind === 'browser')) {
    levels.push({ scope: 'team', teamId: team.id, label: t('accountPage.homepageTeam', { team: team.name }) })
  }
  if (team && adding) {
    const close = () => show(false)
    return <ConnectMailbox scope="team" teamId={team.id} onConnected={() => done(true)} onClose={close}
      publish={screen => publish({ title, items, sheet: { title: screen.title, items: screen.items, close } })} />
  }
  if (levels.length) return <BrowserHome publish={publish} levels={levels} title={title} items={items} />
  return <AdminContent publish={publish} title={title} items={items} />
}

function useLockedItems() {
  const { locked, setLocked, nameOf, error, unlock } = useAppLocks()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items: AdminItem[] = [{ id: 'locks', kind: 'row', label: appText('locks.list.title'),
    detail: appText('locks.list.description') }]
  if (error) items.push({ id: 'lock-error', kind: 'notice', tone: 'danger', label: error })
  const pending = state(locked, appText('locks.list.loadError'), 'locks-')
  if (pending) return items.concat(pending)
  const apps = locked.data?.apps ?? []
  if (!apps.length) items.push({ id: 'browse', kind: 'row', label: appText('catalogue.browseAll'),
    detail: appText('locks.list.empty'), run: () => void open('/admin/apps?tier=all') })
  for (const app of apps) {
    const row = lockedAppRow(app, nameOf)
    const id = 'app-' + app.id
    items.push({ id, kind: 'row', label: row.title, detail: row.lines.join('\n'), run: () => void open(row.href) })
    for (const held of row.held) items.push({ id: id + held.scope, kind: 'row', label: held.label, detail: held.reason })
    for (const action of row.unlock) items.push({ id: id + action.scope, kind: 'button', label: action.label,
      disabled: setLocked.isPending, run: () => unlock(app, action.scope) })
  }
  return items
}
