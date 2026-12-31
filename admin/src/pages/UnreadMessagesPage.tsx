import { useEffect } from 'react'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useRedirect } from '../navigation/redirect'

import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'

import { useContextAction } from '../components/overlays/useContextAction'
import { EmptyState } from '../components/shared/EmptyState'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { RowList } from '../components/shared/RowList'
import { useBulkRead } from '../facades/threads/bulk-read'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { UnreadMessageRow } from '../components/shared/interface/UnreadMessageRow'
import { useUnreadMessages, type UnreadMessageRecord } from '../facades/threads/unread-messages'

const UnreadMessageWithActions = ({
  item, bulkRead,
}: { item: UnreadMessageRecord; bulkRead: ReturnType<typeof useBulkRead> }) => {
  const { t, i18n } = useTranslation('inbox')
  const navigate = useOpenRoute()
  const { key } = useLocation()
  const context = useContextAction(item.channelLabel, item.latestMessage.restricted ? undefined : {
    disabled: bulkRead.isPending,
    icon: 'check',
    id: 'mark-all-read',
    label: t('markAllRead'),
    onPress: () => bulkRead.markAllRead({ kind: 'messages', channelIds: [item.channelId], threadId: item.threadId }),
  })
  const preview = item.latestMessage.restricted ? t('unread.restricted')
    : item.latestMessage.deleted ? t('unread.deleted')
    : item.latestMessage.content || t('unread.newMessage')

  return (
    <>
      <UnreadMessageRow
        gestures={context.gestures}
        locale={i18n.resolvedLanguage ?? i18n.language}
        model={{
          channelLabel: item.channelLabel,
          createdAt: item.latestMessage.createdAt,
          preview,
          unreadCount: item.unreadCount,
        }}
        openConversation={() => void navigate(item.href, { state: { interfaceChatOriginKey: key } })}
      />
      {context.menu}
    </>
  )
}

export const UnreadMessagesPage = () => {
  const { t } = useTranslation('inbox')
  const redirect = useRedirect()
  const location = useLocation()
  const isLegacyUnreadPath = location.pathname === '/unread-messages'

  useEffect(() => {
    if (!isLegacyUnreadPath) return
    redirect({ hash: location.hash, pathname: '/channels/inbox/unread', search: location.search })
  }, [isLegacyUnreadPath, location.hash, location.search, redirect])

  const [searchParams] = useSearchParams()
  const channelId = searchParams.get('channelId') || undefined
  const unreadMessages = useUnreadMessages(channelId)
  const bulkRead = useBulkRead()
  const items = unreadMessages.data ?? []

  if (isLegacyUnreadPath) return null

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={[{
        collapse: 'never',
        disabled: bulkRead.isPending || items.length === 0,
        id: 'mark-all-read',
        label: t('markAllRead'),
        onSelect: () => bulkRead.markAllRead({ kind: 'messages', channelIds: channelId ? [channelId] : undefined }),
        priority: 70,
      }]} title={t('unread.title')} />
      <PageBody>
        <QueryState
          errorLabel={t('unread.loadError')}
          loadingLabel={t('unread.loading')}
          query={unreadMessages}
        >
          {() => (
            items.length === 0 ? (
              <EmptyState title={t('unread.allCaughtUp')}>
                {t('unread.emptyDescription')}
              </EmptyState>
            ) : (
              <RowList label={t('unread.title')}>
                {items.map((item) => (
                  <UnreadMessageWithActions
                    item={item}
                    key={channelId ? item.href : item.channelId}
                    bulkRead={bulkRead}
                  />
                ))}
              </RowList>
            )
          )}
        </QueryState>
      </PageBody>
    </section>
  )
}
