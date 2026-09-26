import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../../../facades/forms/form-errors'

/**
 * The model service's refusals name its own infrastructure; the model field
 * says instead what a person can do about it (plan §7: no vendor or protocol
 * names in the admin's words). Anything else keeps the ordinary form error.
 */
const MODEL_CATALOG_WORDS: Record<string, string> = {
  LEDGER_MODEL_CATALOG_INVALID_RESPONSE: 'The AI models could not be read. Try again in a moment.',
  LEDGER_MODEL_CATALOG_REQUEST_FAILED: 'The AI models could not be reached. Try again in a moment.',
  LEDGER_MODEL_CATALOG_UNCONFIGURED: 'AI models are not set up on this Nessie yet. An administrator connects them.',
}

export const modelCatalogErrorWords = (error: unknown): string => {
  const code = error instanceof ApiClientError ? error.code : undefined
  if (code && Object.prototype.hasOwnProperty.call(MODEL_CATALOG_WORDS, code)) {
    return MODEL_CATALOG_WORDS[code] ?? formErrorMessage(error, 'AI models could not be loaded.')
  }
  return formErrorMessage(error, 'AI models could not be loaded.')
}
