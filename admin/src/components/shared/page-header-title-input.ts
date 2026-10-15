import type { KeyboardEvent } from 'react'

/**
 * A title that is a field: the workflow designer's name, or a conversation
 * being renamed. A rename's field arrives focused (`autoFocus`) and is finished
 * by Enter or leaving it (`onCommit`), or abandoned with Escape (`onCancel`).
 */
export type PageHeaderTitleInput = {
  ariaLabel: string
  autoFocus?: boolean
  maxLength?: number
  onCancel?: () => void
  onChange: (value: string) => void
  onCommit?: () => void
  placeholder: string
  value: string
}

/** The keys and focus a title field answers to, shared by the page and native layouts. */
export const titleInputHandlers = (input: PageHeaderTitleInput) => ({
  autoFocus: input.autoFocus,
  maxLength: input.maxLength,
  onBlur: input.onCommit,
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && input.onCommit) {
      event.preventDefault()
      input.onCommit()
    } else if (event.key === 'Escape' && input.onCancel) {
      // The field's own Escape: it never also closes a panel behind it.
      event.preventDefault()
      event.stopPropagation()
      input.onCancel()
    }
  },
})
