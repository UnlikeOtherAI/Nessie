import { useState } from 'react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../components/primitives/TabBar'
import { EmptyState } from '../components/shared/EmptyState'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  ChannelsInboxMailSection,
  ChannelsInboxPreviewPane,
  ChannelsInboxUnreadGroups,
  type UnreadChannelRow,
} from '../components/features/channels/ChannelsInboxTriagePanels'
import {
  useChannelsInboxUnread,
  useMarkChannelsInboxRead,
} from '../facades/channels/hooks'
import {
  useConnectedMailAccounts,
  useConnectedMailSummary,
} from '../facades/mail/hooks'
import { usePhoneLayout } from '../navigation/mobile-shell'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useTabParam } from '../navigation/useTabParam'
import { formErrorMessage } from '../facades/forms/form-errors'
import { notifyMutationError } from '../providers/ToastProvider'
import { useSectionFeatures } from '../providers/useSectionFeatures'
import { UnreadMessagesPage } from './UnreadMessagesPage'

const UNREAD_SECTIONS = ['all', 'projects', 'direct', 'shared'] as const
type UnreadSection = (typeof UNREAD_SECTIONS)[number]

export const ChannelsInboxTriagePage = () => {
  const { t } = useTranslation(['inbox', 'mailConnections', 'shell'])
  const { pathname, key } = useLocation()
  const { projectId } = useParams<{ projectId?: string }>()
  const [searchParams] = useSearchParams()
  const single = usePhoneLayout()
  const openRoute = useOpenRoute()

  const isUnreadOnlyPage = pathname === '/channels/inbox/unread'
  const channelIdFilter = searchParams.get('channelId')
  const [section, setSection] = useTabParam<UnreadSection>('section', UNREAD_SECTIONS, 'all')

  const inboxUnreadQuery = useChannelsInboxUnread()
  const markRead = useMarkChannelsInboxRead()
  // Mail belongs to Clients; someone without that section has no mailboxes here.
  const mailAllowed = useSectionFeatures().enabled('comms')
  const mailAccountsQuery = useConnectedMailAccounts(mailAllowed)
  const mailSummaryQuery = useConnectedMailSummary(mailAllowed)

  const [selectedChannelId, setSelectedChannelId] = useState<string>()

  const isOverviewPage = pathname === '/channels/inbox'
  const isDirectPage = pathname === '/channels/inbox/direct'
  const isSharedPage = pathname === '/channels/inbox/shared'
  const scopedProjectId = projectId ? decodeURIComponent(projectId) : undefined
  const activeSection: UnreadSection = isDirectPage
    ? 'direct'
    : isSharedPage
      ? 'shared'
      : scopedProjectId
        ? 'projects'
        : section

  const mailAccounts = mailAccountsQuery.data ?? []
  const mailSummary = mailSummaryQuery.data
  const unread = inboxUnreadQuery.isError ? undefined : inboxUnreadQuery.data

  if (isUnreadOnlyPage && channelIdFilter) {
    return <UnreadMessagesPage />
  }

  const openOrPreviewChannel = (item: UnreadChannelRow) => {
    if (single) {
      void openRoute(item.href, { state: { interfaceChatOriginKey: key } })
      return
    }
    setSelectedChannelId(item.channelId)
  }

  const runMarkRead = (input: Parameters<typeof markRead.mutate>[0]) => {
    markRead.mutate(input, {
      onError: (cause) => notifyMutationError(formErrorMessage(cause, t('inbox:markAllReadFailed'))),
    })
  }

  const showProjects = activeSection === 'all' || activeSection === 'projects'
  const showDirect = activeSection === 'all' || activeSection === 'direct'
  const showShared = activeSection === 'all' || activeSection === 'shared'

  const visibleProjects = showProjects
    ? (unread?.projects ?? []).filter((entry) => !scopedProjectId || entry.projectId === scopedProjectId)
    : []
  const visibleDirect = showDirect ? (unread?.direct ?? []) : []
  const visibleShared = showShared ? (unread?.shared ?? []) : []
  const hasVisibleUnreadChannels =
    visibleProjects.length > 0 || visibleDirect.length > 0 || visibleShared.length > 0

  const pageTitle = scopedProjectId
    ? (visibleProjects[0]?.name ?? t('mailConnections:inbox.projects'))
    : isDirectPage
      ? t('mailConnections:inbox.direct')
      : isSharedPage
        ? t('mailConnections:inbox.shared')
        : isUnreadOnlyPage
          ? t('inbox:unread.title')
          : t('shell:sidebar.inbox')

  const scopedProjectUnread = scopedProjectId ? (visibleProjects[0]?.unreadCount ?? 0) : 0
  // Only the selection belongs to this page. A refresh can change the
  // message and its destination, or remove the entire row.
  const selectedChannel = (() => {
    if (single || !selectedChannelId) return null
    for (const group of [
      ...visibleProjects,
      { channels: visibleDirect, name: t('mailConnections:inbox.direct') },
      { channels: visibleShared, name: t('mailConnections:inbox.shared') },
    ]) {
      const row = group.channels.find((channel) => channel.channelId === selectedChannelId)
      if (row) return { ...row, groupLabel: group.name }
    }
    return null
  })()

  return (
    <section className="flex h-full min-h-0 flex-col bg-[color:var(--main)]">
      <ScreenHeader
        actions={[
          ...(unread?.threadsUnreadTotal
            ? [{
                collapse: 'never' as const,
                id: 'open-threads',
                label: t('shell:sidebar.threads'),
                onSelect: () => void openRoute('/channels/inbox/threads'),
                priority: 60,
              }]
            : []),
          ...(scopedProjectId && scopedProjectUnread > 0
            ? [{
                collapse: 'never' as const,
                disabled: markRead.isPending,
                id: 'mark-project-read',
                label: t('markAllRead'),
                onSelect: () => runMarkRead({ projectId: scopedProjectId, scope: 'project' }),
                priority: 70,
              }]
            : !isOverviewPage && !scopedProjectId && hasVisibleUnreadChannels && (activeSection === 'direct' || activeSection === 'shared')
              ? [{
                  collapse: 'never' as const,
                  disabled: markRead.isPending,
                  id: 'mark-section-read',
                  label: t('markAllRead'),
                  onSelect: () => runMarkRead({ scope: activeSection }),
                  priority: 70,
                }]
              : []),
        ]}
        title={pageTitle}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className={`min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5 ${
          selectedChannel ? 'md:border-r md:border-[color:var(--sep)]' : ''
        }`}>
          <div className="flex flex-col gap-6">
            {isOverviewPage && mailAllowed ? (
              <ChannelsInboxMailSection
                mailAccounts={mailAccounts}
                mailAccountsError={mailAccountsQuery.isError}
                mailAccountsPending={mailAccountsQuery.isPending}
                mailSummary={mailSummary}
                threadsUnreadTotal={unread?.threadsUnreadTotal}
              />
            ) : null}

            <section className="grid grid-cols-1 gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-[color:var(--tx3)]">
                  {t('inbox:unread.channelsHeading')}
                </h2>
                {isUnreadOnlyPage ? (
                  <TabBar
                    ariaLabel={t('inbox:unread.filterBySection')}
                    items={[
                      { label: t('mailConnections:mail.filters.all'), value: 'all' },
                      { label: t('mailConnections:inbox.projects'), value: 'projects' },
                      { label: t('mailConnections:inbox.direct'), value: 'direct' },
                      { label: t('mailConnections:inbox.shared'), value: 'shared' },
                    ]}
                    onChange={setSection}
                    size="sm"
                    value={section}
                  />
                ) : (
                  <button
                    className="text-xs font-medium text-[color:var(--lnk)] hover:underline"
                    onClick={() => void openRoute('/channels/inbox/unread', { state: { interfaceChatOriginKey: key } })}
                    type="button"
                  >
                    {t('inbox:unread.openTriage')}
                  </button>
                )}
              </div>

              <QueryState
                errorLabel={t('inbox:unread.loadError')}
                loadingLabel={t('inbox:unread.loading')}
                query={inboxUnreadQuery}
              >
                {() =>
                  !hasVisibleUnreadChannels ? (
                    <EmptyState title={t('inbox:unread.allCaughtUp')}>
                      {t('inbox:unread.emptyDescription')}
                    </EmptyState>
                  ) : (
                    <ChannelsInboxUnreadGroups
                      directUnreadTotal={unread?.directUnreadTotal}
                      markPending={markRead.isPending}
                      onMarkChannelRead={(channelId) => runMarkRead({ channelId, scope: 'channel' })}
                      onMarkProjectRead={(id) => runMarkRead({ projectId: id, scope: 'project' })}
                      onMarkScopeRead={(target) => runMarkRead({ scope: target })}
                      onOpenOrPreview={openOrPreviewChannel}
                      selectedChannelId={selectedChannel?.channelId}
                      sharedUnreadTotal={unread?.sharedUnreadTotal}
                      visibleDirect={visibleDirect}
                      visibleProjects={visibleProjects}
                      visibleShared={visibleShared}
                    />
                  )
                }
              </QueryState>
            </section>
          </div>
        </div>

        {selectedChannel ? (
          <ChannelsInboxPreviewPane
            markPending={markRead.isPending}
            onMarkChannelRead={(channelId) => runMarkRead({ channelId, scope: 'channel' })}
            selectedChannel={selectedChannel}
          />
        ) : null}
      </div>
    </section>
  )
}
