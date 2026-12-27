import { useTranslation } from 'react-i18next'
import type { useThreadMessage, useThreadReplies } from '../../../../facades/threads/hooks'
import { Button } from '../../../primitives/Button'

export const threadLoadState = (
  root: ReturnType<typeof useThreadMessage>,
  replies: ReturnType<typeof useThreadReplies>,
) => {
  // An older-page failure has its own retry above the loaded conversation.
  const missingRoot = root.isError || (!root.isLoading && !root.data?.message)
  const missingReplies = replies.isError && replies.pageCount === 0
  return {
    loading: root.isLoading || replies.isLoading,
    failed: missingRoot || missingReplies,
    retry: () => {
      if (missingRoot) void root.refetch()
      if (missingReplies) void replies.refetch()
    },
  }
}

export const ThreadLoadError = ({ onRetry, onBack }: { onRetry: () => void; onBack?: () => void }) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  return (
    <div className="flex flex-col items-start gap-3 p-5">
      <p className="text-sm text-[color:var(--tx2)]" role="alert">{t('thread.loadError')}</p>
      <Button className="h-8 px-3 text-xs" onClick={onRetry} variant="secondary">{common('retry')}</Button>
      {onBack ? (
        <Button className="h-8 px-3 text-xs" onClick={onBack} variant="secondary">
          {t('thread.backToChannel')}
        </Button>
      ) : null}
    </div>
  )
}
