import type { ChannelRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/shared/EmptyState'
import { Row, RowList } from '../../../components/shared/RowList'

export type MutedConversation = Pick<ChannelRecord, 'id' | 'label' | 'muted' | 'type'>

/**
 * The conversations the viewer has muted, by name. A change still saving is
 * read from `overrides`, so an Unmute leaves the list at once and comes back
 * if the save fails.
 */
export const mutedConversations = <T extends MutedConversation>(
  channels: readonly T[],
  overrides: Readonly<Record<string, boolean>>,
): T[] =>
  channels
    .filter((channel) => overrides[channel.id] ?? channel.muted ?? false)
    .sort((left, right) => left.label.localeCompare(right.label))

/** A conversation as its own list names it: a channel with `#`, a direct message by its name. */
export const conversationName = (channel: Pick<ChannelRecord, 'label' | 'type'>): string =>
  channel.type === 'dm' ? channel.label : `#${channel.label}`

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
