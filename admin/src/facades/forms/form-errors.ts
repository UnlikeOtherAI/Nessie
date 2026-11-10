import { useCallback, useState } from 'react'
import { ApiClientError, AuthSessionApiError } from '@nessie/client-core'
import i18n from '../../i18n/i18n'
import enGBCommon from '../../i18n/locales/en-GB/common.json'

/**
 * Turns a rejected request into the two things a form can render: a message
 * for the whole form, and a message per field.
 *
 * The server has always sent enough to do this — `parseInput` puts Zod's
 * `flatten()` into the error envelope's `details` — and no client read it.
 * Around forty error sites rendered a bare paragraph above or below the form
 * instead, so a person given "Invalid request payload" had to guess which of
 * six fields it meant.
 */

export type FormErrors = {
  /** Keyed by the field name the server used, which matches the request body. */
  fieldErrors: Record<string, string>
  /** The whole-form message: a refusal, a conflict, a network failure. */
  formError: string | undefined
}

export const EMPTY_FORM_ERRORS: FormErrors = { fieldErrors: {}, formError: undefined }

type ZodFlattened = {
  fieldErrors?: Record<string, string[] | undefined>
  formErrors?: string[]
}

const isZodFlattened = (value: unknown): value is ZodFlattened =>
  typeof value === 'object' && value !== null && ('fieldErrors' in value || 'formErrors' in value)

type FormMessageKey = keyof typeof enGBCommon.forms

const formCopy = (key: FormMessageKey): string =>
  i18n.isInitialized
    ? i18n.t(`forms.${key}`, { ns: 'common' })
    : enGBCommon.forms[key]

const bindingRefusalCopy = (error: ApiClientError): string | undefined => {
  if (error.code === 'INVALID_AGENT_MENTION' && error.status === 400) {
    return formCopy('agentMentionUnavailable')
  }
  if (error.code === 'CHANNEL_READ_ONLY' && error.status === 403) {
    return formCopy('channelReadOnly')
  }
  if (error.code === 'AGENT_VISIBILITY_PRIVATE') return formCopy('agentBindingPrivate')
  if (error.code === 'AGENT_BINDING_CROSS_TEAM') return formCopy('agentBindingDifferentTeam')
  if (error.code === 'AGENT_BINDING_READ_ONLY_CHANNEL') return formCopy('agentBindingReadOnlyChannel')
  return undefined
}

const refusalCopy = (error: ApiClientError | AuthSessionApiError, fallback: string): string => {
  if (error instanceof ApiClientError) {
    const bindingCopy = bindingRefusalCopy(error)
    if (bindingCopy) return bindingCopy
  }
  // A new or renamed agent whose name is taken: said, because retrying the same name cannot work.
  if (error.code === 'AGENT_NAME_CONFLICT' && error.status === 409) return formCopy('agentNameTaken')
  if (error.status === 401) return formCopy('signInAgain')
  if (error.status === 403) return formCopy('forbidden')
  if (error.status === 503 && error.code === 'UOA_AUTHORIZATION_UNAVAILABLE') {
    return formCopy('accessUnavailable')
  }
  if (error.status === 502 || error.status === 503 || error.status === 504) {
    return formCopy('serviceUnavailable')
  }
  return fallback
}

export const toFormErrors = (error: unknown): FormErrors => {
  if (error instanceof AuthSessionApiError) {
    return { fieldErrors: {}, formError: refusalCopy(error, formCopy('actionFailed')) }
  }
  if (!(error instanceof ApiClientError)) {
    return {
      fieldErrors: {},
      formError: formCopy('actionFailed'),
    }
  }

  const fieldErrors: Record<string, string> = {}

  if (isZodFlattened(error.details)) {
    for (const [field, messages] of Object.entries(error.details.fieldErrors ?? {})) {
      if (messages?.some(Boolean)) fieldErrors[field] = formCopy('invalidField')
    }
  }

  const hasFieldError = Object.keys(fieldErrors).length > 0

  return {
    fieldErrors,
    // Suppressed once every complaint has landed on a field: repeating
    // "Invalid request payload" above a form whose fields are already marked
    // adds nothing and reads as a second, separate failure.
    formError: hasFieldError ? undefined : refusalCopy(error, formCopy('actionFailed')),
  }
}

/**
 * A single sentence for a form that renders one message rather than
 * per-field errors. API error text is server-authored English, so use the
 * stable status where possible and the caller's localized action fallback.
 */
export const formErrorMessage = (error: unknown, fallback: string): string => {
  return error instanceof ApiClientError || error instanceof AuthSessionApiError
    ? refusalCopy(error, fallback) : fallback
}

export type FormSubmitResult<TInput, TOutput> = FormErrors & {
  isPending: boolean
  /** Clears any error left from a previous attempt — call it when a dialog reopens. */
  reset: () => void
  submit: (input: TInput) => Promise<TOutput | undefined>
}

/**
 * The hook `FormField`'s doc comment has always named: wraps a mutation's
 * `mutateAsync` with `toFormErrors`, so a dialog gets field errors and a
 * form-level message without hand-writing its own `try`/`catch`/`setError`.
 * Returns `undefined` on failure — the caller's own `if (result) ...` decides
 * what success does (close the dialog, clear a field), the same shape a
 * `mutateAsync` rejection already forces callers to handle.
 */
export const useFormSubmit = <TInput, TOutput>(
  mutateAsync: (input: TInput) => Promise<TOutput>,
): FormSubmitResult<TInput, TOutput> => {
  const [errors, setErrors] = useState<FormErrors>(EMPTY_FORM_ERRORS)
  const [isPending, setIsPending] = useState(false)

  const submit = useCallback(
    async (input: TInput) => {
      setErrors(EMPTY_FORM_ERRORS)
      setIsPending(true)
      try {
        return await mutateAsync(input)
      } catch (error) {
        setErrors(toFormErrors(error))
        return undefined
      } finally {
        setIsPending(false)
      }
    },
    [mutateAsync],
  )

  const reset = useCallback(() => setErrors(EMPTY_FORM_ERRORS), [])

  return { ...errors, isPending, reset, submit }
}
