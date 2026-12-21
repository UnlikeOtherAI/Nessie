import { useTranslation } from 'react-i18next'

export type MessageHistoryStatus = {
  initialQuery?: { isLoading: boolean; isError: boolean; refetch: () => unknown }
  hasOlder: boolean
  isLoadingOlder: boolean
  olderLoadFailed: boolean
  retryOlder: () => void
}

export const FeedHistoryStatus = ({ historyStatus }: { historyStatus?: MessageHistoryStatus }) => {
  const { t } = useTranslation('channels')
  return historyStatus?.isLoadingOlder ? (
    <div
      aria-live="polite"
      className="px-5 py-2 text-center text-xs text-[color:var(--tx3)]"
      role="status"
    >
      {t('messageFeed.loadingEarlier')}
    </div>
  ) : historyStatus?.olderLoadFailed && historyStatus.hasOlder ? (
    <div className="flex items-center justify-center gap-2 px-5 py-2 text-xs text-[color:var(--danger-text)]">
      <span>{t('messageFeed.earlierError')}</span>
      <button
        className="admin-button admin-button-secondary admin-button-compact"
        onClick={historyStatus.retryOlder}
        type="button"
      >
        {t('messageFeed.retry')}
      </button>
    </div>
  ) : null
}
