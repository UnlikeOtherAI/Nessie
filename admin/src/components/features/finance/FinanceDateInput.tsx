import { useRef, type ComponentProps } from 'react'
import { z } from 'zod'
import { Icon } from '../../primitives/icons/Icon'
import { Input } from '../../shared/FormControls'

const day = z.string().date()

function openPicker(input: HTMLInputElement) {
  if (input.readOnly || input.matches(':disabled')) return
  // Cross-origin frames can forbid showPicker. The browser still owns activation there.
  try { input.showPicker?.() } catch (error) {
    if (!(error instanceof DOMException)) throw error
  }
}

/** Schema-driven forms use the same input for calendar, numeric and text fields. */
export function FinanceInput({ type, onClick, onKeyDown, ...props }: ComponentProps<typeof Input>) {
  const replacement = useRef<HTMLInputElement>(null)
  if (type !== 'date' && type !== 'month' && type !== 'datetime-local') {
    return <Input {...props} type={type} onClick={onClick} onKeyDown={onKeyDown} />
  }
  // A saved, unfinished draft can contain text the date input would silently erase.
  const raw = type === 'date' && typeof props.value === 'string' && props.value !== '' && !day.safeParse(props.value).success
  return <span className="finance-date-input" data-kind={type}>
    <Input {...props} type={raw ? 'text' : type} onClick={event => {
      onClick?.(event)
      if (!event.defaultPrevented) openPicker(replacement.current ?? event.currentTarget)
    }} onKeyDown={event => {
      onKeyDown?.(event)
      if (event.defaultPrevented || event.currentTarget.readOnly || raw) return
      if (event.key === ' ' || event.key === 'Enter' || (event.altKey && event.key === 'ArrowDown')) {
        if (!event.currentTarget.showPicker) return
        event.preventDefault()
        openPicker(event.currentTarget)
      }
    }} />
    {raw && !props.readOnly && !props.disabled && <input ref={replacement} type="date"
      className="finance-date-replacement" tabIndex={-1} aria-hidden="true"
      min={props.min} max={props.max} step={props.step} onChange={props.onChange} />}
    <Icon name="calendar" />
  </span>
}
