import type { ComponentProps } from 'react'
import { Icon } from '../../primitives/icons/Icon'
import { Input } from '../../shared/FormControls'

/** Schema-driven forms use the same input for calendar, numeric and text fields. */
export function FinanceInput({ type, onClick, ...props }: ComponentProps<typeof Input>) {
  if (type !== 'date' && type !== 'month' && type !== 'datetime-local') {
    return <Input {...props} type={type} onClick={onClick} />
  }
  return <span className="finance-date-input" data-kind={type}>
    <Input {...props} type={type} onClick={event => {
      onClick?.(event)
      const input = event.currentTarget
      if (event.defaultPrevented || input.readOnly || input.disabled) return
      // Embedded cross-origin pages can forbid showPicker; native activation still works there.
      try { input.showPicker?.() } catch (error) {
        if (!(error instanceof DOMException)) throw error
      }
    }} />
    <Icon name="calendar" />
  </span>
}
