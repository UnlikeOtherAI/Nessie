import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Input, Select, type ControlSize } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { useNewsletterRefusal } from './newsletter-errors'

/** How long a text field rests after the last key before it is written: long enough to finish a word. */
const REST_MS = 800

/**
 * A text field of a draft that saves by itself: when the person leaves it, or
 * after a short rest, never on every key. What is stored comes back through
 * `value`; a refusal is said under the field that caused it. The field keeps
 * what is being typed when the stored value moves under it, and writes what
 * is waiting if the page is left mid-rest.
 */
export const SavedTextField = ({ disabled, help, label, maxLength, onSave, placeholder, required, value }: {
  disabled?: boolean
  help?: ReactNode
  label: string
  maxLength: number
  /** Writes the trimmed text; rejects with the server's refusal. */
  onSave: (text: string) => Promise<unknown>
  placeholder?: string
  required?: boolean
  value: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const [draft, setDraft] = useState(value)
  const [base, setBase] = useState(value)
  const [error, setError] = useState('')
  const timer = useRef<number | null>(null)
  const writes = useRef({ count: 0, requested: '', revision: 0 })
  const editRevision = useRef(0)
  const edited = useRef(false)
  const mounted = useRef(true)
  const latest = useRef({ draft, onSave, value })
  latest.current = { draft, onSave, value }
  // The stored value moved under the field: show it, unless the person has typed over the old one.
  if (base !== value) {
    setBase(value)
    if (!edited.current && draft === base) setDraft(value)
  }

  const write = (text: string) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const next = text.trim()
    // A return to the stored value must still write behind an older pending
    // save: that save is about to replace it. Suppress only a duplicate intent.
    if (writes.current.count > 0 ? next === writes.current.requested : next === latest.current.value) return
    const revision = ++writes.current.revision
    const edit = editRevision.current
    writes.current.count += 1
    writes.current.requested = next
    if (mounted.current) setError('')
    void latest.current.onSave(next).then(() => {
      if (revision !== writes.current.revision || edit !== editRevision.current) return
      edited.current = false
      if (mounted.current) setDraft(next)
    }).catch((failure: unknown) => {
      if (mounted.current && revision === writes.current.revision) setError(refusal(failure, t('errors.notSaved')))
    }).finally(() => { writes.current.count -= 1 })
  }

  const writeRef = useRef(write)
  writeRef.current = write
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // Flush through the same lane, even when the waiting text equals the
      // pre-flight stored value. Nobody is left to read the refusal.
      if (timer.current !== null) writeRef.current(latest.current.draft)
    }
  }, [])

  return (
    <FormField error={error || undefined} help={help} label={label} required={required}>
      <Input
        disabled={disabled}
        maxLength={maxLength}
        onBlur={() => {
          write(draft)
          // Leaving the field shows what was stored: the text without its outer spaces.
          if (writes.current.count === 0 && draft.trim() === value) setDraft(value)
        }}
        onChange={(event) => {
          const text = event.target.value
          edited.current = true
          editRevision.current += 1
          latest.current.draft = text
          setDraft(text)
          if (timer.current !== null) window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => write(text), REST_MS)
        }}
        placeholder={placeholder}
        value={draft}
      />
    </FormField>
  )
}

/**
 * A choice of a draft that saves when it is made. The choice shows at once
 * and the stored value takes over when the write answers; a refusal is said
 * under the control and the choice returns to what is stored.
 */
export const SavedSelect = ({ children, className, disabled, label, onSave, size, value }: {
  children: ReactNode
  className?: string
  disabled?: boolean
  /** The control's accessible name: the row's own title names it for the eye. */
  label: string
  onSave: (value: string) => Promise<unknown>
  size?: ControlSize
  value: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const [choice, setChoice] = useState<string | null>(null)
  const [error, setError] = useState('')
  const revision = useRef(0)
  return (
    <div className={['grid w-full gap-1.5', className ?? ''].join(' ')}>
      <Select
        aria-label={label}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value
          const writeRevision = ++revision.current
          setChoice(next)
          setError('')
          onSave(next)
            .catch((failure: unknown) => {
              if (writeRevision === revision.current) setError(refusal(failure, t('errors.notSaved')))
            })
            .finally(() => { if (writeRevision === revision.current) setChoice(null) })
        }}
        size={size}
        value={choice ?? value}
      >
        {children}
      </Select>
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
