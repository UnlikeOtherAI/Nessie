import { useTranslation } from 'react-i18next'

/**
 * One quiet line in a room's main chat while its conversations hold unread:
 * the room's count follows a person here, and without it a main chat with
 * nothing new read as "nothing here" over seven unread agent conversations.
 * Its one press opens the list (`chatToolDoorway`'s Chats tool).
 */
export const ConversationsUnreadNotice = ({ count, onOpen }: { count: number; onOpen: () => void }) => {
  const { t } = useTranslation('channels')
  if (count <= 0) return null
  return (
    <div
      className="flex items-center justify-center gap-2 px-5 py-1.5 text-xs text-[color:var(--tx2)]"
      data-testid="conversations-unread-notice"
      role="status"
    >
      <span>{t('child.toolRail.unreadElsewhere', { count })}</span>
      <button
        className="rounded px-1 font-semibold text-[color:var(--accent)] hover:underline"
        onClick={onOpen}
        type="button"
      >
        {t('child.toolRail.openConversations')}
      </button>
    </div>
  )
}
