import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import type { ConversationMoveDoorway } from './move-conversation-updates'

/**
 * Under the conversation header's title while "Move updates to a new
 * conversation" is under way or did not happen: the move in progress, a
 * failure with Try again (the same request again), or a refusal with the
 * reason. Success opens the new conversation, which is its own answer.
 */
export const ConversationMoveStatus = ({ doorway }: { doorway: ConversationMoveDoorway }) => {
  const { t } = useTranslation('channels')
  const { notice } = doorway
  if (!notice) return null
  if (notice.kind === 'pending') {
    return <p className="text-sm text-[color:var(--tx2)]" data-testid="conversation-move-pending" role="status">
      {t('child.move.pending')}
    </p>
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`conversation-move-${notice.kind}`} role="alert">
      <p className="min-w-0 flex-1 text-sm text-[color:var(--danger-text)]">{notice.message}</p>
      {notice.kind === 'failed'
        ? <Button compact onClick={doorway.onRetry}>{t('child.move.retry')}</Button>
        : null}
      <Button compact onClick={doorway.onDismiss}>{t('child.move.dismiss')}</Button>
    </div>
  )
}
