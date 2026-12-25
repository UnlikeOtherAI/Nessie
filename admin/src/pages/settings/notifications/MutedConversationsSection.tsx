import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/shared/EmptyState'
import { Row, RowList } from '../../../components/shared/RowList'

import { conversationName, type MutedConversation } from '../../../components/features/notifications/muted-conversations'
export { conversationName, mutedConversations, type MutedConversation } from '../../../components/features/notifications/muted-conversations'

type MutedConversationsListProps = {
  conversations: readonly MutedConversation[]
  onUnmute: (channelId: string) => void
  /** The conversation whose Unmute is saving, if any. */
  pendingId: string | null
}

/**
 * Your settings › Notifications › Muted conversations (plan §9): only the
 * conversations that are muted, each with Unmute. It used to list every
 * conversation the viewer could see, with a switch and the raw visibility word
 * ("private") for the ones that were not muted, which is not a preference.
 * Muting is done where the conversation is: Details › Notifications
 * (`DetailsNotifications`), whose switch this names.
 */
export const MutedConversationsList = ({ conversations, onUnmute, pendingId }: MutedConversationsListProps) => {
  const { t } = useTranslation('settings')
  return conversations.length === 0 ? (
    <EmptyState>{t('notifications.mutedEmpty')}</EmptyState>
  ) : (
    <RowList label={t('notifications.mutedLabel')}>
      {conversations.map((conversation) => {
        const pending = pendingId === conversation.id
        return (
          <Row
            key={conversation.id}
            title={conversationName(conversation)}
            trailing={(
              <button
                aria-label={t('notifications.unmuteLabel', { name: conversationName(conversation) })}
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={pending}
                onClick={() => onUnmute(conversation.id)}
                type="button"
              >
                {pending ? t('notifications.unmuting') : t('notifications.unmute')}
              </button>
            )}
          />
        )
      })}
    </RowList>
  )
}
