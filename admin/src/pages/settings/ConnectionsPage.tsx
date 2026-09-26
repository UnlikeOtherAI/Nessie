import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'

import {
  useCommsConnections,
  useStartCommsConnection,
} from '../../facades/connections/hooks'
import {
  MailboxConnectionForm,
} from '../../components/features/mailbox-connections/MailboxConnectionForm'
import {
  MailboxConnectionsPanel,
} from '../../components/features/mailbox-connections/MailboxConnectionsPanel'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { createListPageStore } from '../../components/shared/list-page-state'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { ConnectionsTable } from './connections/ConnectionsTable'
import { GoogleWorkspaceConnectDialog } from './connections/GoogleWorkspaceConnectDialog'
import { ModelSubscriptionSection } from './connections/ModelSubscriptionSection'
import { LocalOllamaSection } from './connections/LocalOllamaSection'
import { ProjectToolConnections } from './connections/ProjectToolConnections'
import { SendAuthorizationSection } from './connections/SendAuthorizationSection'

const accountsListStore = createListPageStore()

const callbackErrorCopy: Record<string, string> = {
  access_denied: 'page.callbackIncomplete',
  account_mismatch: 'page.accountMismatch',
  connect_failed: 'page.providerFailed',
  connector_unavailable: 'page.connectorUnavailable',
  invalid_callback: 'page.callbackRetry',
  provider_access_blocked: 'page.orgBlocked',
  reauthorization_required: 'page.reauthorization',
  state_invalid: 'page.linkExpired',
}

const callbackMessage = (connected: string | null, error: string | null): string | null => {
  if (connected) return connected === 'slack' ? 'page.slackConnected' : 'page.emailConnected'
  return error ? callbackErrorCopy[error] ?? 'page.callbackRetry' : null
}

/**
 * Connected accounts — one screen, five lanes.
 *
 * It was five stacked sections separated by hairlines, so the model provider a
 * person came to change sat four scroll-lengths below a Slack panel they were
 * not looking for. The sections are tabs in the one header now, in the order
 * they are actually used: the mailboxes first, the inference provider second.
 *
 * Slack remains its own communications lane. Email is one user-facing surface:
 * Google/Microsoft use native sync while generic IMAP mail stays live and is
 * never imported, so one email doorway must not promise either behaviour for
 * every provider.
 */
const CONNECTION_TABS = ['email', 'inference', 'slack', 'calendar', 'tools'] as const
type ConnectionTab = (typeof CONNECTION_TABS)[number]

const TAB_META: Record<ConnectionTab, { description: string; label: string }> = {
  calendar: { description: 'page.calendarDescription', label: 'page.calendarTab' },
  email: { description: 'page.emailDescription', label: 'page.emailTab' },
  inference: { description: 'page.inferenceDescription', label: 'page.inferenceTab' },
  slack: { description: 'page.slackDescription', label: 'page.slackTab' },
  tools: { description: 'page.toolsDescription', label: 'page.toolsTab' },
}

export const ConnectionsPage = () => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useNavigate()
  const connections = useCommsConnections()
  const start = useStartCommsConnection()
  const [searchParams, setSearchParams] = useSearchParams()
  const [callbackNotice, setCallbackNotice] = useState<string | null>(null)
  const [googleWorkspaceOpen, setGoogleWorkspaceOpen] = useState(false)
  const [tab, setTab] = useTabParam('tab', CONNECTION_TABS, 'email')

  const connected = searchParams.get('connected')
  const callbackError = searchParams.get('error')
  const rows = connections.data?.connections ?? []
  const slackConnections = rows.filter((connection) => connection.provider === 'slack')
  const emailConnections = rows.filter((connection) => connection.provider !== 'slack')

  useEffect(() => {
    const message = callbackMessage(connected, callbackError) ? t(callbackMessage(connected, callbackError)!) : null
    if (!message) return
    setCallbackNotice(message)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('connected')
      next.delete('error')
      next.delete('provider')
      return next
    }, { replace: true })
  }, [callbackError, connected, setSearchParams, t])

  const connectSlack = async () => {
    try {
      const result = await start.mutateAsync('slack')
      window.location.assign(result.authorizeUrl)
    } catch {
      setCallbackNotice(t('page.slackConnectFailed'))
    }
  }

  // Only the two account lanes are lists, so only they page.
  const accountRows = tab === 'slack' ? slackConnections : emailConnections
  const paged = tab === 'slack' || tab === 'email'

  const [initialState] = useState(accountsListStore.load)
  const [pageSize, setPageSize] = useState(initialState.pageSize)
  const [requestedPage, setRequestedPage] = useState(initialState.page)

  const totalPages = Math.max(1, Math.ceil(accountRows.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageRows = accountRows.slice(page * pageSize, page * pageSize + pageSize)
  const rangeStart = accountRows.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, accountRows.length)

  useEffect(() => {
    accountsListStore.save({ page, pageSize })
  }, [page, pageSize])

  // Each lane brings its own way in, so the header's action is the one that
  // belongs to what is on screen rather than a row of five connect buttons.
  const actions: PageHeaderAction[] = tab === 'slack'
    ? [{
      disabled: start.isPending,
      id: 'connect-slack',
      label: t('page.connectSlackAction'),
      onSelect: () => void connectSlack(),
      primary: true,
      priority: 100,
    }]
    : tab === 'calendar'
      ? [{
        id: 'connect-google-workspace',
        label: t('page.connectCalendarAction'),
        onSelect: () => setGoogleWorkspaceOpen(true),
        primary: true,
        priority: 100,
      }]
      : tab === 'email'
        ? [{
          id: 'connect-mailbox',
          kind: 'custom',
          label: t('page.connectMailboxAction'),
          pinned: true,
          priority: 100,
          render: () => <MailboxConnectionForm scope="user" />,
        }]
        : []

  const openConnection = (connectionId: string) =>
    void navigate(`/settings/connections/${connectionId}`)

  return (
    <SettingsPanel
      actions={actions}
      eyebrow={t('page.eyebrow')}
      footer={paged ? (
        <PaginationFooter
          canNext={page < totalPages - 1}
          canPrevious={page > 0}
          label={
            accountRows.length === 0
              ? t('page.noAccounts')
              : t('page.rangeLabel', { start: rangeStart, end: rangeEnd, total: accountRows.length })
          }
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
      subtitle={
        <p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t(TAB_META[tab].description)}</p>
      }
      tabs={
        <TabBar
          ariaLabel={t('page.sectionsLabel')}
          items={CONNECTION_TABS.map((value) => ({ label: t(TAB_META[value].label), value }))}
          onChange={(next) => {
            setTab(next)
            setRequestedPage(0)
          }}
          value={tab}
        />
      }
      title={t('page.title')}
    >
      <div className="flex flex-col gap-4">
        {callbackNotice ? (
          <p aria-live="polite" className="text-sm text-[color:var(--tx2)]">{callbackNotice}</p>
        ) : null}

        {tab === 'email' ? (
          <>
            <QueryState
              errorLabel={t('page.emailLoadError')}
              loadingLabel={t('page.emailLoading')}
              query={connections}
            >
              {() => (
                <ConnectionsTable
                  connections={pageRows}
                  emptyMessage={t('page.emailEmpty')}
                  isLoading={false}
                  onOpen={openConnection}
                />
              )}
            </QueryState>
            {emailConnections.length > 0 ? <SendAuthorizationSection /> : null}
            <MailboxConnectionsPanel embedded scope="user" showConnectAction={false} />
          </>
        ) : null}

        {tab === 'inference' ? <><ModelSubscriptionSection /><LocalOllamaSection /></> : null}

        {tab === 'slack' ? (
          <QueryState
            errorLabel={t('page.slackLoadError')}
            loadingLabel={t('page.slackLoading')}
            query={connections}
          >
            {() => (
              <ConnectionsTable
                connections={pageRows}
                emptyMessage={t('page.slackEmpty')}
                isLoading={false}
                onOpen={openConnection}
              />
            )}
          </QueryState>
        ) : null}

        {tab === 'calendar' ? (
          <p className="max-w-3xl text-sm text-[color:var(--tx2)]">
            {t('page.calendarDescriptionBody')}
          </p>
        ) : null}

        {tab === 'tools' ? <ProjectToolConnections /> : null}

        <GoogleWorkspaceConnectDialog
          onClose={() => setGoogleWorkspaceOpen(false)}
          open={googleWorkspaceOpen}
        />
      </div>
    </SettingsPanel>
  )
}
