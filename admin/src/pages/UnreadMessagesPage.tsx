import { useOpenRoute } from '../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useContextAction } from '../components/overlays/useContextAction'
import { EmptyState } from '../components/shared/EmptyState'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { Row, RowList } from '../components/shared/RowList'
import { useBulkRead } from '../facades/threads/bulk-read'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { Pill } from '../components/primitives/Pill'
import { formatRelativeTime } from '../i18n/formatters'
import { useUnreadMessages, type UnreadMessageRecord } from '../facades/threads/unread-messages'

const MessageIcon = () => (
  <span
    aria-hidden="true"
    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-soft)] text-[color:var(--accent)]"
  >
    <svg fill="none" height="20" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" width="20">
      <path d="M5 18.5 3.5 21l3.2-.9A8.5 8.5 0 1 0 5 18.5Z" />
      <path d="M8 12h.01M12 12h.01M16 12h.01" strokeLinecap="round" strokeWidth="2.5" />
    </svg>
  </span>
)

const UnreadMessageRow = ({
  item, bulkRead,
}: { item: UnreadMessageRecord; bulkRead: ReturnType<typeof useBulkRead> }) => {
  const { t, i18n } = useTranslation('inbox')
  const navigate = useOpenRoute()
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
      <Row
        gestures={context.gestures}
        leading={<MessageIcon />}
        onClick={() => void navigate(item.href)}
        subtitle={preview}
        title={item.channelLabel}
        trailing={
          <span className="flex flex-col items-end gap-1">
            <span className="text-xs text-[color:var(--tx3)]">
              {formatRelativeTime(item.latestMessage.createdAt, i18n.resolvedLanguage ?? i18n.language)}
            </span>
            <Pill height="control" radius="capsule" size="sm" tone="accent">
              {item.unreadCount}
            </Pill>
          </span>
        }
      />
      {context.menu}
    </>
  )
}

export const UnreadMessagesPage = () => {
  const { t } = useTranslation('inbox')
  const [searchParams] = useSearchParams()
  const channelId = searchParams.get('channelId') || undefined
  const unreadMessages = useUnreadMessages(channelId)
  const bulkRead = useBulkRead()
  const items = unreadMessages.data ?? []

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
                  <UnreadMessageRow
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
