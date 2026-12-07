import { useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../components/primitives/TabBar'
import { EmptyState } from '../components/shared/EmptyState'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  ChannelsInboxMailSection,
  ChannelsInboxPreviewPane,
  ChannelsInboxUnreadGroups,
  type SelectedUnreadChannel,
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

const UNREAD_SECTIONS = ['all', 'projects', 'direct', 'shared'] as const
type UnreadSection = (typeof UNREAD_SECTIONS)[number]

export const ChannelsInboxTriagePage = () => {
  const { t } = useTranslation(['inbox', 'mailConnections', 'shell'])
  const { pathname } = useLocation()
  const single = usePhoneLayout()
  const openRoute = useOpenRoute()

  const isUnreadOnlyPage = pathname === '/channels/inbox/unread'
  const [section, setSection] = useTabParam<UnreadSection>('section', UNREAD_SECTIONS, 'all')

  const inboxUnreadQuery = useChannelsInboxUnread()
  const markRead = useMarkChannelsInboxRead()
  const mailAccountsQuery = useConnectedMailAccounts()
  const mailSummaryQuery = useConnectedMailSummary()

  const [selectedChannel, setSelectedChannel] = useState<SelectedUnreadChannel | null>(null)

  const mailAccounts = mailAccountsQuery.data ?? []
  const mailSummary = mailSummaryQuery.data
  const unread = inboxUnreadQuery.data

  const unreadItemsCount = useMemo(() => {
    if (!unread) return 0
    return unread.projectsUnreadTotal + unread.directUnreadTotal + unread.sharedUnreadTotal
  }, [unread])

  const openOrPreviewChannel = (item: SelectedUnreadChannel) => {
    if (single) {
      void openRoute(item.href)
      return
    }
    setSelectedChannel(item)
  }

  const showProjects = section === 'all' || section === 'projects'
  const showDirect = section === 'all' || section === 'direct'
  const showShared = section === 'all' || section === 'shared'

  const visibleProjects = showProjects ? (unread?.projects ?? []) : []
  const visibleDirect = showDirect ? (unread?.direct ?? []) : []
  const visibleShared = showShared ? (unread?.shared ?? []) : []
  const hasVisibleUnreadChannels =
    visibleProjects.length > 0 || visibleDirect.length > 0 || visibleShared.length > 0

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
          ...(unreadItemsCount > 0 && (section === 'direct' || section === 'shared')
            ? [{
                collapse: 'never' as const,
                disabled: markRead.isPending,
                id: 'mark-section-read',
                label: t('markAllRead'),
                onSelect: () => markRead.mutate({ scope: section }),
                priority: 70,
              }]
            : []),
        ]}
        title={isUnreadOnlyPage ? t('inbox:unread.title') : t('shell:sidebar.inbox')}
      />

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className={`min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5 ${
          !single ? 'md:border-r md:border-[color:var(--sep)]' : ''
        }`}>
          <div className="mx-auto flex max-w-4xl flex-col gap-6">
            {!isUnreadOnlyPage ? (
              <ChannelsInboxMailSection
                mailAccounts={mailAccounts}
                mailSummary={mailSummary}
                threadsUnreadTotal={unread?.threadsUnreadTotal}
              />
            ) : null}

            <section className="grid gap-3">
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
                    onClick={() => void openRoute('/channels/inbox/unread')}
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
                      markRead={markRead}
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

        {!single ? (
          <ChannelsInboxPreviewPane
            markPending={markRead.isPending}
            onClearSelection={() => setSelectedChannel(null)}
            onMarkChannelRead={(channelId) => markRead.mutate({ channelId, scope: 'channel' })}
            selectedChannel={selectedChannel}
          />
        ) : null}
      </div>
    </section>
  )
}
