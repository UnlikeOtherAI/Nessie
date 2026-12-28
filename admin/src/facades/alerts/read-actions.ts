import { useTranslation } from 'react-i18next'
import { claimError } from '../../lib/claimed-errors'
import { notifyMutationError } from '../../providers/ToastProvider'
import { useAttentionSummary, useMarkAlertsRead, type UserAlertRecord } from './hooks'

/** The summary counts the whole inbox. A page can prove there is work without knowing the total. */
export const useAlertReadActions = (rows: readonly UserAlertRecord[]) => {
  const { t } = useTranslation('inbox')
  const summary = useAttentionSummary()
  const unreadCount = summary.isSuccess ? summary.data.unreadCount : 0
  const onError = (error: Error) => {
    claimError(error)
    notifyMutationError(t('alerts.markReadFailed'))
  }
  const mark = useMarkAlertsRead(onError)
  const canMarkAll = !mark.isPending && (unreadCount > 0 || rows.some((row) => row.readAt === null))
  return {
    canMarkAll,
    markAllRead: () => { if (canMarkAll) mark.mutate({ all: true }) },
    markRead: (alert: UserAlertRecord) => {
      if (alert.readAt === null) mark.mutate({ ids: [alert.id] })
    },
    unreadCount,
  }
}
