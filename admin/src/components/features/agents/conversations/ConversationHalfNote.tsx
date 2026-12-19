import { useTranslation } from 'react-i18next'

import { Notice } from '../../../primitives/Notice'
import { Skeleton } from '../../../primitives/Skeleton'

/**
 * What stands where one half of an agent DM's list (Ongoing, or the chats)
 * would be while the other half is drawn (`splitHalfSlot`): a loading row
 * while it has not answered, or its own retry note when it failed. The other
 * half's rows stay on screen either way.
 */
export const ConversationHalfNote = ({ onRetry, slot, testId }: {
  onRetry: () => void
  slot: 'loading' | 'failed'
  testId: string
}) => {
  const { t } = useTranslation('agentConversations')
  if (slot === 'loading') {
    return (
      <div data-testid={testId}>
        <Skeleton className="px-2 py-1.5" count={1} label={t('list.loading')} variant="list" />
      </div>
    )
  }
  return (
    <div className="px-2 py-1.5" data-testid={testId}>
      <Notice role="alert" size="sm" tone="danger">
        <div className="flex flex-wrap items-center gap-2">
          <span>{t('list.loadFailed')}</span>
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={onRetry} type="button">
            {t('list.tryAgain')}
          </button>
        </div>
      </Notice>
    </div>
  )
}
