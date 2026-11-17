import { useTranslation } from 'react-i18next'

import { usePresentedTask } from '../../../../facades/tasks/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

/**
 * On a ticket created from a Clients conversation
 * (docs/standards/clients-conversation-tickets.md): where it came from, with
 * Open only for a reader who may read that conversation.
 */
export const TaskClientConversationLine = ({ taskId }: { taskId: string }) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const source = usePresentedTask(taskId).data?.clientConversation
  if (!source) return null
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-[color:var(--tx3)]">
      <span>{t('taskDialog.fromConversation')}</span>
      {source.readable ? (
        <button
          className="text-[color:var(--lnk)] hover:underline"
          onClick={() => void navigate(`/comms/conversations/${encodeURIComponent(source.conversationId)}`)}
          type="button"
        >
          {t('taskDialog.openConversation')}
        </button>
      ) : null}
    </p>
  )
}
