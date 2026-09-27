import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import i18n from '../../../../i18n/i18n'

/**
 * The model service's refusals name its own infrastructure; the model field
 * says instead what a person can do about it (plan §7: no vendor or protocol
 * names in the admin's words). Anything else keeps the ordinary form error.
 */
export const modelCatalogErrorWords = (error: unknown): string => {
  const code = error instanceof ApiClientError ? error.code : undefined
  if (code === 'LEDGER_MODEL_CATALOG_INVALID_RESPONSE') return i18n.t('errors.modelsUnreadable', { ns: 'agentPage' })
  if (code === 'LEDGER_MODEL_CATALOG_REQUEST_FAILED') return i18n.t('errors.modelsUnreachable', { ns: 'agentPage' })
  if (code === 'LEDGER_MODEL_CATALOG_UNCONFIGURED') return i18n.t('errors.modelsUnconfigured', { ns: 'agentPage' })
  return formErrorMessage(error, i18n.t('errors.modelsLoadFailed', { ns: 'agentPage' }))
}
