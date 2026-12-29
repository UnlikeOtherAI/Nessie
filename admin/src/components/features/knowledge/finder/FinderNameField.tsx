import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { claimError } from '../../../../lib/claimed-errors'
import { Input } from '../../../shared/FormControls'

export type SubmitName = (name: string) => void | Promise<void>

/** Finder's inline name editor. Blur submits the first attempt. After a
 * refusal, only Enter or Retry can submit the retained or corrected name. */
export const FinderNameField = ({
  failure, initialName = '', label, onCancel, onSubmit, pending, placeholder,
}: {
  failure: string
  initialName?: string
  label: string
  onCancel: () => void
  onSubmit: SubmitName
  pending: boolean
  placeholder?: string
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const [original] = useState(initialName)
  const [name, setName] = useState(original)
  const [state, setState] = useState<'editing' | 'saving' | 'failed'>('editing')
  const busy = pending || state === 'saving'
  const failed = state === 'failed'
  const errorId = useId()
  // Enter can cause a blur before React has committed the disabled field.
  const locked = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // Not `autoFocus`: the browser's own initial focus scrolls whatever box it
  // lands in, which is the sideways bounce docs/navigation/overview.md §2 names.
  useEffect(() => {
    if (busy) return
    locked.current = false
    const input = inputRef.current
    if (!input) return
    input.focus({ preventScroll: true })
    if (original && !failed) {
      // Select the stem so typing keeps a file's extension.
      const dot = original.lastIndexOf('.')
      input.setSelectionRange(0, dot > 0 ? dot : original.length)
    }
  }, [busy, failed, original])

  const cancel = () => {
    if (locked.current || busy) return
    locked.current = true
    onCancel()
  }
  const submit = async () => {
    if (locked.current || busy) return
    const trimmed = name.trim()
    if (!trimmed || trimmed === original) return cancel()
    locked.current = true
    try {
      const request = onSubmit(trimmed)
      // Synchronous hosts own their pending and error states.
      if (!request) return
      setState('saving')
      await request
    } catch (error) {
      if (!inputRef.current) return
      claimError(error)
      locked.current = false
      setState('failed')
    }
  }

  return (
    <>
      <Input
        aria-busy={busy}
        aria-describedby={failed ? errorId : undefined}
        aria-label={label}
        className="min-w-0 flex-1"
        disabled={busy}
        maxLength={240}
        onBlur={() => { if (!failed) void submit() }}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            void submit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            cancel()
          }
        }}
        placeholder={placeholder}
        ref={inputRef}
        size="compact"
        value={name}
      />
      {failed ? (
        <div className="flex w-full flex-wrap gap-1 pb-1">
          <span className="w-full text-xs text-[color:var(--danger-text)]" id={errorId} role="alert">
            {failure}
          </span>
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy || !name.trim() || name.trim() === original} onClick={() => void submit()} type="button">{t('retry')}</button>
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy} onClick={cancel} type="button">{t('cancel')}</button>
        </div>
      ) : null}
    </>
  )
}
