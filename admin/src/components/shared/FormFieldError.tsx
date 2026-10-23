import type { ReactElement } from 'react'

/**
 * One announceable-error contract for admin forms. It was promoted from the
 * first admin form that wired a field error to a screen reader at all.
 *
 * The contract is three things that have to agree or the announcement is
 * silently wrong: a deterministic id, `aria-invalid` + `aria-describedby` on
 * the control, and `role="alert"` on the region carrying the message.
 *
 * `role="alert"` interrupts the reader, so it belongs only on a message that
 * appears in response to an action — a rejected submit, a failed mutation —
 * never on one recomputed as the user types. Every call site here sets its
 * error in a submit/step-advance handler and clears it on the next edit; a
 * per-keystroke error would chatter and must not use these helpers.
 *
 * The same small red line is used beneath every field. `fieldErrorProps`
 * keeps the id and announcement contract available to controls whose markup
 * cannot use `renderFieldError` directly.
 */

export const fieldErrorId = (key: string): string => `${key}-error`

/** Attributes for the control itself, from a single message. */
export const fieldErrorAria = (
  key: string,
  message: string | null | undefined,
): { 'aria-invalid': boolean; 'aria-describedby': string | undefined } => ({
  'aria-invalid': Boolean(message),
  'aria-describedby': message ? fieldErrorId(key) : undefined,
})

/** The same, keyed into a per-step/per-form error record (the wizard's shape). */
export const ariaFor = <K extends string>(
  key: K,
  errors: Partial<Record<K, string | undefined>>,
): { 'aria-invalid': boolean; 'aria-describedby': string | undefined } =>
  fieldErrorAria(key, errors[key])

/** Attributes for the message region, for a call site keeping its own markup. */
export const fieldErrorProps = (
  key: string,
  testId?: string,
): { 'data-testid': string | undefined; id: string; role: 'alert' } => ({
  'data-testid': testId,
  id: fieldErrorId(key),
  role: 'alert',
})

export const formFieldErrorClassName = 'mt-1 text-xs text-[color:var(--danger-text)]'

export const renderFieldError = (
  key: string,
  message: string | undefined,
  testId?: string,
): ReactElement | null => (message ? (
  <div className={formFieldErrorClassName} {...fieldErrorProps(key, testId)}>
    {message}
  </div>
) : null)
