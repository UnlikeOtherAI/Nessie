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
  const latest = useRef({ draft, onSave, value })
  latest.current = { draft, onSave, value }
  // The stored value moved under the field: show it, unless the person has typed over the old one.
  if (base !== value) {
    setBase(value)
    if (draft === base) setDraft(value)
  }

  const write = (text: string) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const next = text.trim()
    if (next === latest.current.value) return
    setError('')
    latest.current.onSave(next).catch((failure: unknown) => setError(refusal(failure, t('errors.notSaved'))))
  }

  useEffect(() => () => {
    if (timer.current === null) return
    window.clearTimeout(timer.current)
    const { draft: waiting, onSave: save, value: stored } = latest.current
    // Nobody is left to read a refusal; the page the person went to reads the campaign again.
    if (waiting.trim() !== stored) save(waiting.trim()).catch(() => undefined)
  }, [])

  return (
    <FormField error={error || undefined} help={help} label={label} required={required}>
      <Input
        disabled={disabled}
        maxLength={maxLength}
        onBlur={() => {
          write(draft)
          // Leaving the field shows what was stored: the text without its outer spaces.
          if (draft.trim() === value) setDraft(value)
        }}
        onChange={(event) => {
          const text = event.target.value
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
  return (
    <div className={['grid w-full gap-1.5', className ?? ''].join(' ')}>
      <Select
        aria-label={label}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value
          setChoice(next)
          setError('')
          onSave(next)
            .catch((failure: unknown) => setError(refusal(failure, t('errors.notSaved'))))
            .finally(() => setChoice((current) => (current === next ? null : current)))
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
