import { Skeleton } from '../components/primitives/Skeleton'
import { userDisplayLabel } from '../lib/user-display-label'
import { useOpenRoute } from '../navigation/useOpenRoute'

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { useAgents } from '../facades/agents/hooks'
import { useChannels } from '../facades/channels/hooks'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useThreadActivityPage, type ThreadActivity } from '../facades/threads/activity-hooks'
import { useMarkThreadsInboxRead } from '../facades/threads/room-read'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { PageFooter } from '../components/shared/PageBody'
import { useUsers } from '../facades/users/hooks'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { ResearchBriefHost } from '../components/features/deep-water/ResearchBriefHost'
import { ThreadInboxCard } from './channels/ThreadInboxCard'
import { holdReadThreadCards, useThreadInboxUnreadOnly } from './thread-inbox-filter'

export const ThreadsPage = () => {
  const { t } = useTranslation('inbox')
  const { t: tChannels } = useTranslation('channels')
  const markAllRead = useMarkThreadsInboxRead()
  const navigate = useOpenRoute()
  const { me, token } = useAuthSession()
  const { toggleUnreadOnly, unreadOnly } = useThreadInboxUnreadOnly()
  const list = useThreadActivityPage(unreadOnly)
  const activity = list.query
  const { data: agents = [] } = useAgents()
  const { data: channels = [] } = useChannels()
  const { data: users = [] } = useUsers()
  // Cards read while looking at the unread-only list stay until the person
  // moves on: see `holdReadThreadCards`.
  const [held, setHeld] = useState<ThreadActivity[]>([])
  useEffect(() => { setHeld([]) }, [list.page, list.pageSize, unreadOnly])
  const items = unreadOnly ? holdReadThreadCards(list.items, held) : list.items
  const holdRead = (activity: ThreadActivity): void => setHeld((current) =>
    current.some((card) => card.rootMessageId === activity.rootMessageId)
      ? current
      : [...current, { ...activity, unread: false }])
  // Every reply thread the inbox lists as unread, in one press; only while
  // there is one, since a press that does nothing is not offered.
  const unreadTotal = activity.data?.data.unreadTotal ?? 0
  const headerActions: PageHeaderAction[] = [...(unreadTotal > 0 ? [{
    disabled: markAllRead.isPending,
    icon: 'check',
    id: 'mark-all-read',
    label: tChannels('threadInbox.markAllRead'),
    onSelect: () => markAllRead.markRead(),
    priority: 70,
  } satisfies PageHeaderAction] : []), {
    checked: unreadOnly,
    id: 'unread-only',
    kind: 'toggle',
    label: t('threads.unreadOnly'),
    onChange: toggleUnreadOnly,
    priority: 80,
    title: t('threads.unreadOnlyDescription'),
  }]

  // The inbox is no conversation of its own: a research card here opens its
  // brief over the inbox, and each card's composer names its reply thread.
  return (
    <ResearchBriefHost origin={null}>
      <section className="flex h-full min-h-0 flex-col">
        <ScreenHeader actions={headerActions} title={t('threads.title')} />
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {activity.isLoading ? <Skeleton className="py-8" label={t('threads.loading')} variant="feed" /> : null}
          {activity.isError ? <div className="py-8 text-center text-[color:var(--danger-text)]">{t('threads.loadError')}</div> : null}
          {!activity.isLoading && !activity.isError && items.length === 0 ? (
            <div className="py-8 text-center text-[color:var(--tx3)]">
              {unreadOnly ? t('threads.noUnread') : t('threads.empty')}
            </div>
          ) : null}
          <div className="grid gap-5">
            {me ? items.map((item) => (
              <ThreadInboxCard
                activity={item}
                agents={agents}
                channels={channels}
                currentUser={{...me.user,displayName:userDisplayLabel(me.user.displayName)}}
                key={item.rootMessageId}
                onRead={holdRead}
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
        </div>
        <PageFooter><PaginationFooter {...list} /></PageFooter>
      </section>
    </ResearchBriefHost>
  )
}
