import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { ActivityBody, ActivityList } from '../lib/interface/catalogue.generated'
import { ScreenSlots } from '../components/shared/interface/ScreenSlots'
import { QueryState } from '../components/shared/QueryState'
import { userDisplayLabel } from '../lib/user-display-label'
import { useRedirect } from '../navigation/redirect'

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
import { firstThreadPage, useThreadInboxUnreadOnly } from './thread-inbox-filter'

export const ThreadsPage = () => {
  const { t } = useTranslation('inbox')
  const { t: channelText } = useTranslation('channels')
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
  const directory = useChannels()
  const channels = directory.data ?? []
  const { data: users = [] } = useUsers()
  const bulkRead = useBulkRead()
  const items = list.items
  // Cards can still show the conversation, but without a channel they cannot offer replies.
  const retryDirectory = items.length > 0 && activity.isSuccess && directory.isError && !directory.data
  // A read here or on another device can remove the final card on a later page.
  // Only a settled response can distinguish that from a failed or pending read.
  const pageGone = !isLegacyThreadsPath && unreadOnly && list.page > 0 && items.length === 0
    && activity.isSuccess && !activity.isFetching && list.meta?.hasMore === false
  useEffect(() => {
    if (!pageGone) return
    const search = firstThreadPage(new URLSearchParams(location.search)).toString()
    redirect({ pathname: location.pathname, search, hash: location.hash }, { state: location.state })
  }, [location, pageGone, redirect])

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
                status: (
                  <QueryState
                    emptyLabel={unreadOnly ? t('threads.noUnread') : t('threads.empty')}
                    errorLabel={retryDirectory ? channelText('channels.listLoadFailed') : t('threads.loadError')}
                    isEmpty={items.length === 0 && !pageGone}
                    loadingLabel={t('threads.loading')}
                    loadingVariant="feed"
                    query={retryDirectory ? directory : activity}
                  >
                    {() => null}
                  </QueryState>
                ),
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
                      />
                    )) : null}
                  </div>
                ),
              }}</ScreenSlots>
            </div>
          ),
          pagination: <PageFooter>{pageGone ? null : <PaginationFooter {...list} />}</PageFooter>,
        }}</ScreenSlots>
      </section>
    </ResearchBriefHost>
  )
}
