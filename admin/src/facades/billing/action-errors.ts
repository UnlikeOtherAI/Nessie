import i18n from '../../i18n/i18n'
import { NativeAuthorizationOpenError } from '../../lib/open-external-url'
import { formErrorMessage } from '../forms/form-errors'

/** Payment actions distinguish a rejected handoff from an unconfirmed one. */
export const billingActionErrorMessage = (error: unknown): string | null => {
  if (!error) return null
  if (error instanceof NativeAuthorizationOpenError) {
    const key = { failed: 'openFailed', unconfirmed: 'openUnconfirmed', unsupported: 'openUnsupported' } as const
    return i18n.t(`billing:checkout.${key[error.code]}`)
  }
  return formErrorMessage(error, i18n.t('billing:statement.actionError'))
}
