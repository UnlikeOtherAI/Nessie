import type { KeyboardEvent, Ref } from 'react'

/**
 * A title that is a field: the workflow designer's name, or a conversation
 * being renamed. A rename's field arrives focused (`autoFocus`) and is finished
 * by Enter or leaving it (`onCommit`), or abandoned with Escape (`onCancel`).
 */
export type PageHeaderTitleInput = {
  ariaLabel: string
  autoFocus?: boolean
  inputRef?: Ref<HTMLInputElement>
  maxLength?: number
  onBlur?: () => void
  onCancel?: () => void
  onChange: (value: string) => void
  onCommit?: () => void
  placeholder: string
  value: string
}

/**
 * A rename is drawn as a field, so the title plainly reads as being edited;
 * a title that is always a field (the workflow designer's) stays borderless.
 */
export const titleInputFrame = (input: PageHeaderTitleInput): string => input.onCommit
  ? 'rounded-md border border-[color:var(--accent)] px-2'
  : 'border-none'

/** The keys and focus a title field answers to, shared by the page and native layouts. */
export const titleInputHandlers = (input: PageHeaderTitleInput) => ({
  autoFocus: input.autoFocus,
  maxLength: input.maxLength,
  onBlur: input.onBlur ?? input.onCommit,
  ref: input.inputRef,
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
    // The input method owns Enter and Escape until a candidate is settled.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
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
