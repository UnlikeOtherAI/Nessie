import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from './Dialog'

type Props = {
  limit: number
  onCancel: () => void
  onInsertTrimmed: (trimmed: string) => void
  // Upload the pasted text as a `.txt` attachment and send it with the message.
  // Returns once the upload + send has completed (or rejects on failure).
  // Absent where a paste cannot become a file (a run's thought process): the
  // choice is not offered.
  onSendAsFile?: (text: string) => Promise<void>
  open: boolean
  pastedText: string
}

/**
 * Shown when a paste would push the composer over the chat character limit.
 * The user can cancel the paste, insert the first `limit` characters, or —
 * where `onSendAsFile` is given — send the whole paste as a `.txt` attachment.
 */
export const OversizePasteDialog = (props: Props) =>
  props.open ? <OpenOversizePasteDialog {...props} /> : null

// A cancelled upload's pending/error state belongs to that dialog alone.
const OpenOversizePasteDialog = ({
  limit,
  onCancel,
  onInsertTrimmed,
  onSendAsFile,
  open,
  pastedText,
}: Props) => {
  const { t, i18n } = useTranslation('common')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const formatCount = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const preview = pastedText.length > 2000
    ? `${pastedText.slice(0, 2000)}\n\n…(${t('oversize.moreCharacters', {
        count: pastedText.length - 2000,
        formattedCount: formatCount(pastedText.length - 2000),
      })})`
    : pastedText

  return (
    <Dialog
      onClose={onCancel}
      open={open}
      size="lg"
      title={t('oversize.title')}
    >
      <div className="grid gap-4">
        <p className="text-sm text-[color:var(--tx2)]">
          {t('oversize.description', {
            count: pastedText.length,
            pastedCount: formatCount(pastedText.length),
            limit: formatCount(limit),
          })}
        </p>

        <div
          className={[
            'max-h-[260px] overflow-auto rounded-md',
            'border border-[color:var(--sep)] bg-[color:var(--scrim)]',
            'p-3 font-mono text-xs text-[color:var(--tx2)]',
            'whitespace-pre-wrap break-words',
          ].join(' ')}
        >
          {preview}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            className="admin-button admin-button-secondary"
            onClick={onCancel}
            type="button"
          >
            {t('cancel')}
          </button>
          <button
            className="admin-button admin-button-secondary"
            onClick={() => onInsertTrimmed(pastedText.slice(0, limit))}
            type="button"
          >
            {t('oversize.insertFirst', { count: limit, formattedCount: formatCount(limit) })}
          </button>
          {onSendAsFile ? (
            <button
              className="admin-button admin-button-primary"
              disabled={sending}
              onClick={() => {
                setError(null)
                setSending(true)
                onSendAsFile(pastedText)
                  .catch(() => setError(t('oversize.uploadFailed')))
                  .finally(() => setSending(false))
              }}
              type="button"
            >
              {sending ? t('oversize.sending') : t('oversize.sendAsFile')}
            </button>
          ) : null}
        </div>
        {error ? (
          <p className="text-sm text-[color:var(--danger-text)]">{error}</p>
        ) : null}
      </div>
    </Dialog>
  )
}
