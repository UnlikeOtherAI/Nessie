import { ApiClientError, AuthSessionApiError } from '@nessie/client-core'
import i18n from '../../i18n/i18n'
import { formErrorMessage } from '../forms/form-errors'

/** What a failed SMS action says: one translated sentence, and the server's code so a report names it exactly. */
export type SmsErrorDetail = { message: string; code?: string }

/**
 * The refusal an SMS action met, as a sentence that says what happened and what to do. A code Nessie has words
 * for is told in them; any other falls back to the shared form copy for sign-in, permission and outages, and to a
 * plain "try again" otherwise. Undefined when there is no error.
 */
export const smsErrorMessage = (error: unknown): SmsErrorDetail | undefined => {
  if (!error) return undefined
  const generic = i18n.t('sms:errors.generic')
  if (!(error instanceof ApiClientError || error instanceof AuthSessionApiError)) return { message: generic }
  const code = error.code || undefined
  if (code && i18n.exists(`sms:errors.${code}`)) return { message: i18n.t(`sms:errors.${code}`), code }
  return { message: formErrorMessage(error, generic), ...(code ? { code } : {}) }
}

