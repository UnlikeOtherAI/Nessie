import { useEffect, useId, useState, type ComponentProps } from 'react'

import { fieldErrorId, renderFieldError } from '../../../shared/FormFieldError'
import { Input, Textarea } from '../../../shared/FormControls'

/**
 * A typed setting that saves as the person stops typing
 * (docs/standards/design-system.md → "Settings save as they change"): the
 * box holds what is being typed, a value that passes `validate` is queued
 * at once, and one that does not is held with its rule shown under the box
 * and drawn back to the saved value when the person leaves it.
 */
export const TextSetting = ({
  label,
  multiline = false,
  onCommit,
  onFlush,
  placeholder,
  rule,
  validate,
  value,
  ...rest
}: {
  label: string
  multiline?: boolean
  /** Called with a value that passes `validate`, as it changes. */
  onCommit: (value: string) => void
  /** Sends what is queued now: blur, Enter in a single line. */
  onFlush: () => void
  placeholder?: string
  /** The sentence under the box while the typed value does not pass. */
  rule: string
  validate: (value: string) => boolean
  value: string
} & Pick<ComponentProps<'input'>, 'inputMode' | 'maxLength' | 'type'>) => {
  const id = useId()
  const [draft, setDraft] = useState(value)
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    setDraft(value)
    setInvalid(false)
  }, [value])

  const change = (next: string) => {
    setDraft(next)
    if (validate(next)) {
      setInvalid(false)
      onCommit(next)
    } else {
      setInvalid(true)
    }
  }
  const leave = () => {
    if (invalid) {
      setDraft(value)
      setInvalid(false)
      return
    }
    onFlush()
  }
  const errorId = invalid ? fieldErrorId(id) : undefined
  const shared = {
    'aria-describedby': errorId,
    'aria-invalid': invalid || undefined,
    'aria-label': label,
    id,
    onBlur: leave,
    placeholder,
    value: draft,
  }
  return (
    <div className="grid w-full gap-1">
      {multiline ? (
        <Textarea
          {...shared}
          maxLength={rest.maxLength}
          onChange={(event) => change(event.target.value)}
          rows={3}
        />
      ) : (
        <Input
          {...shared}
          {...rest}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              leave()
            }
          }}
        />
      )}
      {renderFieldError(id, invalid ? rule : undefined)}
    </div>
  )
}
