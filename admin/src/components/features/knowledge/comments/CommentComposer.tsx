import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

type CommentComposerProps = {
  // May return a promise; the composer clears/keeps text based on its outcome.
  onSubmit: (body: string) => void | Promise<unknown>
  pending?: boolean
  placeholder?: string
  submitLabel?: string
  autoFocus?: boolean
  initialValue?: string
  onCancel?: () => void
  // Lets a caller (e.g. the draft-review panel's "Request changes" action)
  // scroll to and focus this composer's textarea programmatically.
  textareaRef?: RefObject<HTMLTextAreaElement | null>
}

// Shared textarea + submit used for new comments, replies, and inline edits.
// Cmd/Ctrl+Enter submits. The typed text is only cleared once the submit
// resolves, and a failure surfaces inline instead of silently dropping input.
export const CommentComposer = ({
  onSubmit,
  pending,
  placeholder,
  submitLabel = 'Comment',
  autoFocus,
  initialValue = '',
  onCancel,
  textareaRef,
}: CommentComposerProps) => {
  const { t } = useTranslation('knowledgeContent')
  const [value, setValue] = useState(initialValue)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const body = value.trim()
    if (!body || busy) return
    setError(null)
    setBusy(true)
    try {
      await onSubmit(body)
      // Keep edit drafts (initialValue set); clear the new-comment/reply box.
      if (!initialValue) setValue('')
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('saveError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <textarea
        autoFocus={autoFocus}
        className="admin-input admin-input-compact min-h-[64px]"
        disabled={busy}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void submit()
        }}
        placeholder={placeholder ?? t('addComment')}
        ref={textareaRef}
        value={value}
      />
      {error ? <p className="text-xs text-[var(--danger-text)]">{error}</p> : null}
      <div className="flex items-center gap-2">
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={busy || pending || !value.trim()}
          onClick={() => void submit()}
          type="button"
        >
          {submitLabel ?? t('comment')}
        </button>
        {onCancel ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={onCancel}
            type="button"
          >
            {t('cancel')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
