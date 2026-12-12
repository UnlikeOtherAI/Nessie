import { lazyDoorway } from '../../lib/lazy-doorway'
import { usePageSizePreference } from '../../facades/pagination/usePageSizePreference'
import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { readIntentValues } from '../../navigation/intent'
import { RedirectRoute } from '../../navigation/RedirectRoute'
import type { AccountRecord } from '@nessie/schemas'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { AccountsList } from '../../components/features/accounts/AccountsList'
import { MailboxConnectionForm } from '../../components/features/mailbox-connections/MailboxConnectionForm'
import { TabBar } from '../../components/primitives/TabBar'
import { EmptyState } from '../../components/shared/EmptyState'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { QueryState } from '../../components/shared/QueryState'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { createListPageStore } from '../../components/shared/list-page-state'
import { useAccounts } from '../../facades/accounts/hooks'
import { useAuthorizeCommsConnection } from '../../facades/connections/authorization'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  CONNECTION_TABS,
  DEFAULT_CONNECTION_TAB,
  type ConnectionTab,
} from '../../facades/connections/connection-tabs'
import { useConnectionLanding } from './connections/useConnectionLanding'

const GmailTransferRequests = lazyDoorway(
  () => import('../../components/features/mailbox-connections/GmailTransferRequests')
    .then((module) => ({ default: module.GmailTransferRequests })),
)
const CalendarSharingPanel = lazyDoorway(
  () => import('../../components/features/calendar-sharing/CalendarSharingPanel')
    .then((module) => ({ default: module.CalendarSharingPanel })),
)
const CloudBrowserPanel = lazyDoorway(
  () => import('../../components/features/browser-cloud/CloudBrowserPanel')
    .then((module) => ({ default: module.CloudBrowserPanel })),
)
const KelpiePanel = lazyDoorway(
  () => import('../../components/features/kelpie/KelpiePanel')
    .then((module) => ({ default: module.KelpiePanel })),
)
const MyBrowserLoginsPanel = lazyDoorway(
  () => import('../../components/features/browser-cloud/MyBrowserLoginsPanel')
    .then((module) => ({ default: module.MyBrowserLoginsPanel })),
)
const LocalOllamaSection = lazyDoorway(
  () => import('../../components/features/local-inference/LocalOllamaSection')
    .then((module) => ({ default: module.LocalOllamaSection })),
)
const ModelSubscriptionSection = lazyDoorway(
  () => import('./connections/ModelSubscriptionSection')
    .then((module) => ({ default: module.ModelSubscriptionSection })),
)
const PersonalChatgptSection = lazyDoorway(
  () => import('../../components/features/local-inference/PersonalChatgptSection')
    .then((module) => ({ default: module.PersonalChatgptSection })),
)
const ProjectToolConnections = lazyDoorway(
  () => import('./connections/ProjectToolConnections')
    .then((module) => ({ default: module.ProjectToolConnections })),
)

const accountsListStore = createListPageStore()

/** Which rows each tab lists: its purpose in the one accounts read. */
const PURPOSE_OF_TAB: Record<ConnectionTab, AccountRecord['purpose']> = {
  ai: 'ai',
  apps: 'apps',
  browsers: 'browsers',
  chat: 'chat',
  mail: 'mail',
  tickets: 'tickets',
}

const TAB_COPY: Record<ConnectionTab, { description: string; label: string }> = {
  ai: { description: 'inferenceDescription', label: 'inferenceTab' },
  apps: { description: 'appsDescription', label: 'appsTab' },
  browsers: { description: 'browsersDescription', label: 'browsersTab' },
  chat: { description: 'chatDescription', label: 'chatTab' },
  mail: { description: 'emailDescription', label: 'emailTab' },
  tickets: { description: 'ticketsDescription', label: 'toolsTab' },
}

/**
 * Connected accounts — every login a person holds at another service, in one
 * list with one status vocabulary (`GET /api/accounts?scope=me`), grouped into
 * tabs by what an account is for (`connections/connection-tabs.ts`). Each row
 * opens the account's own page, where its controls, Agents with access, Check
 * access and Used in live; each tab keeps its own ways to connect one.
 *
 * Google authorization lives on Personal → Google; Mail and calendar links
 * there and lists other mail accounts. Browsers is the cloud browser your agents borrow for the
 * runs you start, and the sign-ins you gave them there. AI plans holds the
 * plans the agents you own run on, and the local models on your own computer,
 * present whether or not a computer is paired. Apps is what you connected for
 * yourself from the catalogue.
 */
const ConnectedAccounts = () => {
  const settingsPath = usePersonalSettingsPath()
  const { t } = useTranslation('settingsConnections')
  const { t: settingsT } = useTranslation('settings')
  const { me } = useAuthSession()
  const accounts = useAccounts('me')
  const start = useAuthorizeCommsConnection()
  const [tab, setTab] = useTabParam('tab', CONNECTION_TABS, DEFAULT_CONNECTION_TAB)
  const { notice, showNotice } = useConnectionLanding(tab, setTab)

  const all = accounts.data?.accounts
  const rows = useMemo(
    () => (all ?? []).filter((account) => account.purpose === PURPOSE_OF_TAB[tab] && !(account.kind === 'comms' && account.service === 'google')),
    [all, tab],
  )

  const connectSlack = async () => {
    try {
      await start.authorize({ provider: 'slack' })
    } catch {
      showNotice({ message: t('page.slackConnectFailed'), tab: 'chat' })
    }
  }

  const [initialState] = useState(accountsListStore.load)
  const [pageSize, setPageSize] = usePageSizePreference('connections')
  const [requestedPage, setRequestedPage] = useState(initialState.page)
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageRows = rows.slice(page * pageSize, page * pageSize + pageSize)
  const rangeStart = rows.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, rows.length)

  useEffect(() => {
    accountsListStore.save({ page })
  }, [page])

  // Each lane brings its own ways in, so the header's actions are the ones
  // that belong to what is on screen rather than a row of every connect button.
  const actions: PageHeaderAction[] = tab === 'chat'
    ? [{
        disabled: start.isPending,
        id: 'connect-slack',
        label: t('page.connectSlackAction'),
        onSelect: () => void connectSlack(),
        primary: true,
        priority: 100,
      }]
    : tab === 'mail'
      ? [
          {
            id: 'connect-mailbox',
            kind: 'custom',
            label: t('page.connectMailboxAction'),
            collapse: 'never',
            priority: 100,
            render: () => (
              <MailboxConnectionForm
                onConnected={() => showNotice({
                  message: t('page.mailboxConnectedNotice'),
                  tab: 'mail',
                })}
                scope="user"
              />
            ),
          },
        ]
      : []

  const list = (label: string, empty: string) => (
    <QueryState errorLabel={t('page.accountListError')} loadingLabel={t('page.accountListLoading')} query={accounts}>
      {() => <AccountsList accounts={pageRows} empty={<EmptyState>{empty}</EmptyState>} label={label} />}
    </QueryState>
  )

  return (
    <SettingsPanel
      actions={actions}
      eyebrow={settingsT('security.yourSettings')}
      footer={rows.length > 0 && (tab === 'mail' || tab === 'chat' || tab === 'apps') ? (
        <PaginationFooter
          canNext={page < totalPages - 1}
          canPrevious={page > 0}
          label={t('page.rangeLabel', { start: rangeStart, end: rangeEnd, total: rows.length })}
          onPageChange={setRequestedPage}
          onPageSizeChange={(next) => {
            setPageSize(next)
            setRequestedPage(0)
          }}
          page={page}
          pageCount={totalPages}
          pageSize={pageSize}
        />
      ) : null}
      subtitle={<p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t(`page.${TAB_COPY[tab].description}`)}</p>}
      tabs={(
        <TabBar
          ariaLabel={t('page.sectionsLabel')}
          items={CONNECTION_TABS.map((value) => ({ label: t(`page.${TAB_COPY[value].label}`), value }))}
          onChange={(next) => {
            setTab(next)
            setRequestedPage(0)
          }}
          value={tab}
        />
      )}
      title={t('page.title')}
    >
      <div className="flex flex-col gap-4">
        {notice && (notice.tab === null || notice.tab === tab) ? (
          <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">{notice.message}</p>
        ) : null}

        {tab === 'mail' ? (
          <>
            <GmailTransferRequests />
            {list(t('page.mailAccountsLabel'), t('page.emailEmpty'))}
            <p className="max-w-3xl text-sm text-[color:var(--tx2)]">
              <Link className="text-[color:var(--lnk)] hover:underline" to={settingsPath('/settings/google')}>{t('googlePage.manage')}</Link>
            </p>
            <CalendarSharingPanel />
          </>
        ) : null}

        {tab === 'chat'
          ? list(t('page.chatAccountsLabel'), t('page.slackEmpty'))
          : null}

        {tab === 'tickets' ? <ProjectToolConnections accounts={rows} loading={accounts.isLoading} /> : null}

        {/* The session's team is passed down so a lock set by the team — not
            only one set by the organisation — greys the control and says so.
            Once a personal account exists, its row opens its own page, where
            the key, the home page and Disconnect live. */}
        {tab === 'browsers' ? (
          <>
            <KelpiePanel />
            {accounts.isLoading || accounts.isError || rows.length > 0
              ? list(t('page.browserAccountLabel'), '')
              : <CloudBrowserPanel levels={[{ scope: 'user', teamId: me?.context.teamId ?? null }]} />}
            <MyBrowserLoginsPanel />
          </>
        ) : null}

        {tab === 'ai' ? (
          <>
            <ModelSubscriptionSection accounts={rows} loading={accounts.isLoading} />
            <PersonalChatgptSection />
            <LocalOllamaSection />
          </>
        ) : null}

        {tab === 'apps' ? (
          <>
            {list(t('page.appsAccountLabel'), t('page.appsEmpty'))}
            <p className="text-sm text-[color:var(--tx2)]">
              <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/apps">{t('page.browseApps')}</Link>
              {' '}{t('page.browseAppsText')}
            </p>
          </>
        ) : null}

      </div>
    </SettingsPanel>
  )
}

/** Preserve provider callbacks and saved links while Google owns its own surface. */
export const ConnectionsPage = () => {
  const location = useLocation()
  const settingsPath = usePersonalSettingsPath()
  const params = readIntentValues(location.search, ['connected', 'provider'])
  return params.connected === 'google' || params.provider === 'google'
    ? <RedirectRoute to={settingsPath(`/settings/google${location.search}`)} />
    : <ConnectedAccounts />
}
