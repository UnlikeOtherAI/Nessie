import { ApiClientError } from '@nessie/client-core'
import { BILLING_CONTEXT_ERROR_CODES } from '@unlikeotherai/billing-statement-protocol'
import i18n from '../../i18n/i18n'
import { NativeAuthorizationOpenError } from '../../lib/open-external-url'
import { formErrorMessage } from '../forms/form-errors'

export const isBillingContextError = (error: unknown): boolean => error instanceof ApiClientError
  && BILLING_CONTEXT_ERROR_CODES.some((code) => code === error.code)

/** Payment actions distinguish a rejected handoff from an unconfirmed one. */
export const billingActionErrorMessage = (error: unknown): string | null => {
  if (!error) return null
  if (error instanceof NativeAuthorizationOpenError) {
    const key = { failed: 'openFailed', unconfirmed: 'openUnconfirmed', unsupported: 'openUnsupported' } as const
    return i18n.t(`billing:checkout.${key[error.code]}`)
  }
  // A refusal UOA names (the billing region's) is said in its own words.
  if (error instanceof ApiClientError && error.code && i18n.exists(`billing:errors.${error.code}`)) {
    return i18n.t(`billing:errors.${error.code}`)
  }
  return formErrorMessage(error, i18n.t('billing:statement.actionError'))
}
