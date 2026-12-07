import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { OVERLAY_LAYER } from '../../../navigation/overlay'
import { Icon } from '../../primitives/icons'

export const MailUndoSendToast = ({
  errorMessage,
  onDismiss,
  onUndo,
  sendAfter,
  undoPending,
}: {
  errorMessage?: string | null
  onDismiss: () => void
  onUndo: () => void
  sendAfter: string
  undoPending: boolean
}) => {
  const { t } = useTranslation('mailConnections')
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil((Date.parse(sendAfter) - Date.now()) / 1000)),
  )

  useEffect(() => {
    const update = () => {
      const remaining = Math.max(0, Math.ceil((Date.parse(sendAfter) - Date.now()) / 1000))
      setSecondsLeft(remaining)
    }
    update()
    const timer = window.setInterval(update, 250)
    return () => window.clearInterval(timer)
  }, [sendAfter])

  return (
    <div
      aria-label={t('compose.sending')}
      className="fixed bottom-4 right-4 flex max-w-sm items-center gap-3 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] px-4 py-3 shadow-lg"
      data-testid="mail-undo-send-toast"
      role="region"
      style={{ zIndex: OVERLAY_LAYER.card }}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-[color:var(--tx)]">
          {secondsLeft > 0
            ? t('compose.sendingCountdown', { seconds: secondsLeft })
            : t('compose.delivering')}
        </p>
        {errorMessage ? (
          <p className="mt-0.5 text-xs text-[color:var(--danger-text)]">{errorMessage}</p>
        ) : null}
      </div>
      {secondsLeft > 0 ? (
        <button
          className="admin-button admin-button-secondary admin-button-compact text-xs"
          disabled={undoPending}
          onClick={onUndo}
          type="button"
        >
          {t('compose.undoSend')}
        </button>
      ) : null}
      <button
        aria-label={t('compose.dismissToast')}
        className="comms-icon-button"
        onClick={onDismiss}
        type="button"
      >
        <Icon name="x" size="xs" />
      </button>
    </div>
  )
}
