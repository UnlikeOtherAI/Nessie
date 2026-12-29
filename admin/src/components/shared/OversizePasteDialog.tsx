import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from './Dialog'

export type OversizePasteDialogProps = {
  limit: number
  /** A paste shares the message limit with the text already in the editor. */
  existingLength?: number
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

// The wire limit counts UTF-16 units. Never keep just the first half of a pair.
const prefix = (text: string, limit: number) => {
  const last = text.charCodeAt(limit - 1)
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit)
}

/** Let the writer shorten a long submission or insert as much of a paste as fits. */
export const OversizePasteDialog = (props: OversizePasteDialogProps) =>
  props.open ? <OpenOversizePasteDialog {...props} /> : null

// A cancelled upload's pending/error state belongs to that dialog alone.
const OpenOversizePasteDialog = ({
  limit,
  existingLength = 0,
  onCancel,
  onInsertTrimmed,
  onSendAsFile,
  open,
  pastedText,
}: OversizePasteDialogProps) => {
  const { t, i18n } = useTranslation('common')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const formatCount = (value: number) => new Intl.NumberFormat(i18n.language).format(value)
  const trimmed = prefix(pastedText, Math.max(0, limit - existingLength))
  const excerpt = prefix(pastedText, 2000)
  const hidden = pastedText.length - excerpt.length
  const preview = hidden > 0
    ? `${excerpt}\n\n…(${t('oversize.moreCharacters', {
        count: hidden,
        formattedCount: formatCount(hidden),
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
            messageLength: formatCount(existingLength + pastedText.length),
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
          {trimmed ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={() => onInsertTrimmed(trimmed)}
              type="button"
            >
              {t('oversize.insertFirst', { count: trimmed.length, formattedCount: formatCount(trimmed.length) })}
            </button>
          ) : null}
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
