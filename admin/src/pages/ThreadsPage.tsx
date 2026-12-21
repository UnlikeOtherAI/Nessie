import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { ActivityBody, ActivityList } from '../lib/interface/catalogue.generated'
import { ScreenSlots } from '../components/shared/interface/ScreenSlots'
import { Skeleton } from '../components/primitives/Skeleton'
import { userDisplayLabel } from '../lib/user-display-label'
import { useRedirect } from '../navigation/redirect'
import { useOpenRoute } from '../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { useAgents } from '../facades/agents/hooks'
import { useChannels } from '../facades/channels/hooks'
import { useBulkRead } from '../facades/threads/bulk-read'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useThreadActivityPage } from '../facades/threads/activity-hooks'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { PageFooter } from '../components/shared/PageBody'
import { useUsers } from '../facades/users/hooks'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { ResearchBriefHost } from '../components/features/deep-water/ResearchBriefHost'
import { ThreadInboxCard } from './channels/ThreadInboxCard'
import { useThreadInboxUnreadOnly } from './thread-inbox-filter'

export const ThreadsPage = () => {
  const { t } = useTranslation('inbox')
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const location = useLocation()
  const isLegacyThreadsPath = location.pathname === '/threads'

  useEffect(() => {
    if (!isLegacyThreadsPath) return
    redirect({ hash: location.hash, pathname: '/channels/inbox/threads', search: location.search })
  }, [isLegacyThreadsPath, location.hash, location.search, redirect])

  const { me, token } = useAuthSession()
  const { toggleUnreadOnly, unreadOnly } = useThreadInboxUnreadOnly()
  const list = useThreadActivityPage(unreadOnly)
  const activity = list.query
  const listViewport = useRef<HTMLDivElement>(null)
  const { data: agents = [] } = useAgents()
  const { data: channels = [] } = useChannels()
  const { data: users = [] } = useUsers()
  const bulkRead = useBulkRead()
  const items = list.items
  const headerActions: PageHeaderAction[] = [{
    checked: unreadOnly,
    id: 'unread-only',
    kind: 'toggle',
    label: t('threads.unreadOnly'),
    onChange: toggleUnreadOnly,
    priority: 80,
    title: t('threads.unreadOnlyDescription'),
  }, {
    collapse: 'never',
    disabled: bulkRead.isPending || !activity.data?.data.unreadTotal,
    id: 'mark-all-read',
    label: t('markAllRead'),
    onSelect: () => bulkRead.markAllRead({ kind: 'threads' }),
    priority: 70,
  }]

  if (isLegacyThreadsPath) return null

  // The inbox is no conversation of its own: a research card here opens its
  // brief over the inbox, and each card's composer names its reply thread.
  return (
    <ResearchBriefHost origin={null}>
      <section className="flex h-full min-h-0 flex-col">
        <ScreenSlots layout={ActivityList}>{{
          filter: <ScreenHeader actions={headerActions} title={t('threads.title')} />,
          list: (
            <div className="min-h-0 flex-1 overflow-y-auto p-4" ref={listViewport}>
              <ScreenSlots layout={ActivityBody}>{{
                status: <>
                  {activity.isLoading ? <Skeleton className="py-8" label={t('threads.loading')} variant="feed" /> : null}
                  {activity.isError ? <div className="py-8 text-center text-[color:var(--danger-text)]">{t('threads.loadError')}</div> : null}
                  {!activity.isLoading && !activity.isError && items.length === 0 ? (
                    <div className="py-8 text-center text-[color:var(--tx3)]">
                      {unreadOnly ? t('threads.noUnread') : t('threads.empty')}
                    </div>
                  ) : null}
                </>,
                items: (
                  <div className="grid gap-5">
                    {me ? items.map((item, index) => (
                      <ThreadInboxCard
                        activity={item}
                        agents={agents}
                        channels={channels}
                        currentUser={{...me.user,displayName:userDisplayLabel(me.user.displayName)}}
                        first={index === 0}
                        key={item.rootMessageId}
                        listViewport={listViewport}
                        token={token}
                        users={users}
                        // A conversation opens as itself; a reply in a room's General
                        // thread still opens its reply panel, which is the thing that
                        // row is about (docs/plans/2026-09-08-agent-conversations.md).
                        onOpen={() => navigate(item.threadTitle
                          ? `/channels/${item.channelId}/threads/${item.threadId}`
                          : `/channels/${item.channelId}/threads/${item.threadId}/replies/${item.rootMessageId}`)}
                      />
                    )) : null}
                  </div>
                ),
              }}</ScreenSlots>
            </div>
          ),
          pagination: <PageFooter><PaginationFooter {...list} /></PageFooter>,
        }}</ScreenSlots>
      </section>
    </ResearchBriefHost>
  )
}
