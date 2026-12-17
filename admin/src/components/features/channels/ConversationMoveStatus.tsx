import { useTranslation } from 'react-i18next'

import { conversationPath } from '../../../lib/conversation-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Button } from '../../primitives/Button'
import type { ConversationMoveDoorway, ConversationMoveKept } from './move-conversation-updates'

/**
 * Under the conversation header's title while "Move updates to a new
 * conversation" is under way or did not happen: the move in progress, a
 * failure with Try again (the same request again), or a refusal with the
 * reason. Success opens the new conversation, which is its own answer, and
 * says there what stayed behind, when anything did (`ConversationMoveKeptNotice`).
 */
export const ConversationMoveStatus = ({ doorway }: { doorway: ConversationMoveDoorway }) => {
  const { t } = useTranslation('channels')
  const { kept, notice } = doorway
  if (!notice) return kept ? <ConversationMoveKeptNotice kept={kept} onDismiss={doorway.onDismissKept} /> : null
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

/**
 * In the conversation a move just opened: each update that stayed where it
 * was, by name (or by its kind, when it has none the reader may see), why,
 * and the way back to the conversation it stayed in.
 */
const ConversationMoveKeptNotice = ({ kept, onDismiss }: { kept: ConversationMoveKept; onDismiss: () => void }) => {
  const { t } = useTranslation('channels')
  const { t: kindText } = useTranslation('agentConversations')
  const openRoute = useOpenRoute()
  const back = conversationPath({ id: kept.fromThreadId, channel: { id: kept.channelId } })
  return (
    <div className="grid gap-1 text-sm text-[color:var(--tx2)]" data-testid="conversation-move-kept" role="status">
      <p className="text-[color:var(--tx)]">{t('child.move.keptTitle')}</p>
      <ul className="grid gap-1">
        {kept.items.map((item) => (
          <li key={item.id}>
            <span className="font-medium text-[color:var(--tx)]">{item.name ?? kindText(`source.${item.kind}`)}</span>
            {': '}
            {t(item.reason === 'skip_when_empty' ? 'child.move.keptSkipWhenEmpty' : 'child.move.keptAlreadyThere')}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button compact data-testid="conversation-move-kept-back" onClick={() => { void openRoute(back) }}>
          {t('child.move.keptBack')}
        </Button>
        <Button compact onClick={onDismiss}>{t('child.move.dismiss')}</Button>
      </div>
    </div>
  )
}
