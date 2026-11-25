import { useOpenRoute } from '../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { EmptyState } from '../components/shared/EmptyState'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { RowList } from '../components/shared/RowList'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { UnreadMessageRow } from '../components/shared/interface/UnreadMessageRow'
import { useUnreadMessages } from '../facades/threads/unread-messages'

export const UnreadMessagesPage = () => {
  const { t, i18n } = useTranslation('inbox')
  const navigate = useOpenRoute()
  const [searchParams] = useSearchParams()
  const channelId = searchParams.get('channelId') || undefined
  const unreadMessages = useUnreadMessages(channelId)
  const items = unreadMessages.data ?? []
  const previewFor = (item: {
    latestMessage: { content: string; deleted?: true; restricted?: true }
  }): string => {
    if (item.latestMessage.restricted) return t('unread.restricted')
    if (item.latestMessage.deleted) return t('unread.deleted')
    return item.latestMessage.content || t('unread.newMessage')
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('unread.title')} />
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
                    key={channelId ? item.href : item.channelId}
                    model={{
                      channelLabel: item.channelLabel,
                      preview: previewFor(item),
                      createdAt: item.latestMessage.createdAt,
                      unreadCount: item.unreadCount,
                    }}
                    locale={i18n.resolvedLanguage ?? i18n.language}
                    openConversation={() => void navigate(item.href)}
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
