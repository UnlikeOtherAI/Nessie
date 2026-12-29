import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { Input, Select, type ControlSize } from './FormControls'
import { FormField } from './FormField'

/** How long a text field rests after the last key before it is written: long enough to finish a word. */
const REST_MS = 800

type FormatError = (cause: unknown) => string

const defaultFormatError: FormatError = (cause) => formErrorMessage(cause, 'Could not save')

/**
 * An autosaving text field: writes on blur or after a short typing rest,
 * preserves in-progress edits when the stored value moves underneath, and
 * flushes pending text on unmount.
 */
export const SavedTextField = ({
  disabled,
  formatError = defaultFormatError,
  help,
  label,
  maxLength,
  onDirtyChange,
  onSave,
  placeholder,
  required,
  value,
}: {
  disabled?: boolean
  formatError?: FormatError
  help?: ReactNode
  label: string
  maxLength: number
  /** A dependent action must wait while the visible text differs from the stored value. */
  onDirtyChange?: (dirty: boolean) => void
  onSave: (text: string) => Promise<unknown>
  placeholder?: string
  required?: boolean
  value: string
}) => {
  const [draft, setDraft] = useState(value)
  const [base, setBase] = useState(value)
  const [error, setError] = useState('')
  const timer = useRef<number | null>(null)
  const writes = useRef({ count: 0, requested: '', revision: 0 })
  const editRevision = useRef(0)
  const edited = useRef(false)
  const mounted = useRef(true)
  const latest = useRef({ draft, formatError, onSave, value })
  latest.current = { draft, formatError, onSave, value }

  if (base !== value) {
    setBase(value)
    if (!edited.current && draft === base) setDraft(value)
  }

  const dirty = draft.trim() !== value.trim()
  useLayoutEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])

  const write = (text: string) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const next = text.trim()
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
      if (mounted.current && revision === writes.current.revision && next === latest.current.draft.trim()) {
        setError(latest.current.formatError(failure))
      }
    }).finally(() => { writes.current.count -= 1 })
  }

  const writeRef = useRef(write)
  writeRef.current = write
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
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
          if (writes.current.count === 0 && draft.trim() === value) setDraft(value)
        }}
        onChange={(event) => {
          const text = event.target.value
          edited.current = writes.current.count > 0 || text.trim() !== value.trim()
          editRevision.current += 1
          latest.current.draft = text
          setError('')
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
 * An autosaving `<Select>` that displays the chosen value immediately and
 * reverts with an inline refusal message if the server rejects the write.
 */
export const SavedSelect = ({
  children,
  className,
  disabled,
  formatError = defaultFormatError,
  label,
  onSave,
  size,
  value,
}: {
  children: ReactNode
  className?: string
  disabled?: boolean
  formatError?: FormatError
  label: string
  onSave: (value: string) => Promise<unknown>
  size?: ControlSize
  value: string
}) => {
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
              if (writeRevision === revision.current) setError(formatError(failure))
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
