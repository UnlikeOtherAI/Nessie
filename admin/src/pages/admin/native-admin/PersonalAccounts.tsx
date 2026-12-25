import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { PROVIDER_LABEL } from '../../../facades/board-sources/hooks'
import { CONNECTION_TABS } from '../../../facades/connections/connection-tabs'
import { useCalendarVisibility, useSetCalendarVisibility } from '../../../facades/team-calendar/hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { RedirectRoute } from '../../../navigation/RedirectRoute'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { TAB_COPY, useConnectedAccounts } from '../../settings/ConnectionsPage'
import { useProjectConnections } from '../../settings/connections/ProjectToolConnections'
import { useCalendarSharing } from '../../../components/features/calendar-sharing/CalendarSharingPanel'
import { CHOICES } from '../../../components/features/calendar-sharing/CalendarVisibilityChoice'
import { useAccountRows } from './AccountRows'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { ConnectMailbox } from './ConnectMailbox'
import { useTransferItems } from './Google'
import { PersonalBrowsers } from './PersonalBrowsers'
import { PersonalPlans } from './PersonalPlans'

export default function PersonalAccounts({ publish }: AdminPublisher) {
  const { search } = useLocation()
  const settingsPath = usePersonalSettingsPath()
  const params = new URLSearchParams(search)
  if (params.get('connected') === 'google' || params.get('provider') === 'google') {
    return <RedirectRoute to={settingsPath('/settings/google' + search)} />
  }
  return <Accounts publish={publish} />
}

function Accounts({ publish }: AdminPublisher) {
  const model = useConnectedAccounts()
  const { t, accounts, tab, setTab, notice, pagination, rows, connectSlack, start, me } = model
  const { state, footer } = useAdminList()
  const list = useAccountRows()
  const open = useOpenRoute()
  const items: AdminItem[] = [{ id: 'tab', kind: 'tabs', label: t('page.sectionsLabel'), selected: tab,
    choices: CONNECTION_TABS.map(id => ({ id, label: t('page.' + TAB_COPY[id].label),
      run: () => { setTab(id); pagination.resetPage() } })) },
  { id: 'description', kind: 'notice', label: t('page.' + TAB_COPY[tab].description) }]
  if (notice && (!notice.tab || notice.tab === tab)) items.push({ id: 'notice', kind: 'notice', label: notice.message })
  const frame = { title: t('page.title'), items, publish }
  const pending = state(accounts, t('page.accountListError'), 'accounts-')
  if (tab === 'browsers') return <PersonalBrowsers {...frame} teamId={me?.context.teamId ?? null}
    accounts={pending ?? list(rows)} />
  if (tab === 'tickets') return <ProjectTools {...frame} accounts={pending ?? list(rows)} />
  if (tab === 'ai') return <PersonalPlans {...frame} accounts={pending ?? list(rows)} />
  const empty = tab === 'mail' ? 'emailEmpty' : tab === 'chat' ? 'slackEmpty' : 'appsEmpty'
  const accountItems: AdminItem[] = pending ?? (rows.length ? [...list(pagination.pageRows), ...footer({
    ...pagination, onPageChange: pagination.setPage, onPageSizeChange: pagination.setPageSize,
    label: t('page.rangeLabel', { start: pagination.rangeStart, end: pagination.rangeEnd, total: pagination.total }),
  })] : [{ id: 'empty', kind: 'empty', label: t('page.' + empty) }])
  if (tab === 'mail') return <Mail {...frame} accounts={accountItems}
    connected={() => model.showNotice({ message: t('page.mailboxConnectedNotice'), tab: 'mail' })} />
  if (tab === 'chat') items.push({ id: 'slack', kind: 'button', primary: true, disabled: start.isPending,
    label: t('page.connectSlackAction'), run: () => void connectSlack() })
  items.push(...accountItems)
  if (tab === 'apps') items.push({ id: 'browse', kind: 'row', label: t('page.browseApps'),
    detail: t('page.browseAppsText'), run: () => void open('/admin/apps') })
  return <AdminContent {...frame} />
}

type Section = AccountFrame & { accounts: AdminItem[] }

function ProjectTools({ accounts, ...frame }: Section) {
  const { t, error, startConnection, connect, signInProviders, keyOnly } = useProjectConnections()
  const items: AdminItem[] = [...frame.items, { id: 'tools', kind: 'row', label: t('projectTools.title'),
    detail: t('projectTools.description') }]
  if (keyOnly.length) items.push({ id: 'keys', kind: 'notice', label: t('projectTools.keyOnly', {
    providers: keyOnly.map(row => PROVIDER_LABEL[row.provider]).join(', '),
  }) })
  for (const { provider } of signInProviders) items.push({ id: 'connect-' + provider, kind: 'button',
    label: t('projectTools.connect', { provider: PROVIDER_LABEL[provider] }),
    disabled: startConnection.isPending, run: () => connect(provider) })
  if (error) items.push({ id: 'tool-error', kind: 'notice', tone: 'danger', label: error })
  if (!accounts.length) items.push({ id: 'empty', kind: 'empty', label: t('projectTools.emptyTitle'),
    detail: t('projectTools.emptyBody') })
  return <AdminContent {...frame} items={[...items, ...accounts]} />
}

function Mail({ accounts, connected, ...frame }: Section & { connected: () => void }) {
  const { t, openRoute, calendar, connections, needsCalendar, refused, readOnly } = useCalendarSharing()
  const { state } = useAdminList()
  const settingsPath = usePersonalSettingsPath()
  const current = useCalendarVisibility()
  const save = useSetCalendarVisibility()
  const [adding, show] = useState(false)
  const [denied, reject] = useState(false)
  const close = () => show(false)
  const items: AdminItem[] = [...frame.items, { id: 'connect', kind: 'button', label: t('page.connectMailboxAction'),
    primary: true, run: () => show(true) }, ...useTransferItems(), ...accounts,
  { id: 'google', kind: 'row', label: t('googlePage.manage'),
    run: () => void openRoute(settingsPath('/settings/google')) },
  { id: 'calendar', kind: 'row', label: t('calendarSharing.openTeamCalendar'), detail: t('calendarSharing.description'),
    run: () => void openRoute('/calendar?tab=team') }]
  if (current.isError) items.push({ id: 'visibility-error', kind: 'notice', tone: 'danger', label: t('page.accountListError') })
  else if (current.isLoading || save.isPending) items.push({ id: 'visibility', kind: 'loading' })
  else items.push({ id: 'visibility', kind: 'select', label: t('calendarSharing.title'), selected: current.value,
    choices: CHOICES.map(id => ({ id, label: t('calendarSharing.' + id), run: () => save.mutate(id) })) },
  { id: 'calendar-help', kind: 'notice', label: t('calendarSharing.' + current.value + 'Help') })
  if (save.isError) items.push({ id: 'calendar-failed', kind: 'notice', tone: 'danger', label: t('calendarSharing.saveFailed') })
  if (denied) items.push({ id: 'authorization-error', kind: 'notice', tone: 'danger', label: t('page.callbackRetry') })
  items.push(...(state(connections, t('page.accountListError'), 'calendar-') ?? []))
  for (const [key, entries] of [['microsoftNeedsCalendar', needsCalendar], ['calendarRefused', refused],
    ['microsoftReadOnly', readOnly]] as const) {
    const changes = key === 'microsoftReadOnly'
    for (const entry of entries) items.push({ id: key + '-' + entry.id, kind: 'row',
      label: t(changes ? 'calendarSharing.allowChanges' : 'calendarSharing.allowCalendar'),
      detail: t('calendarSharing.' + key, { account: entry.externalUserId }),
      run: calendar.isPending ? undefined : () => {
        reject(false)
        void calendar.connect({
          provider: entry.provider === 'google' ? 'google' : 'microsoft', connectionId: entry.id,
          ...(changes ? { allowChanges: true } : {}),
        }).catch(() => reject(true))
      } })
  }
  if (adding) return <ConnectMailbox scope="user" onClose={close} onConnected={connected}
    publish={screen => frame.publish({ title: frame.title, items,
      sheet: { title: screen.title, items: screen.items, close } })} />
  return <AdminContent {...frame} items={items} />
}
