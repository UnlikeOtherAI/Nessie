import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { NEWSLETTER_ERROR_CODES, type NewsletterErrorCode } from '@nessie/schemas'

/** The refusal's code when it is one of the newsletter's own; anything else is not ours to explain. */
export const newsletterErrorCode = (error: unknown): NewsletterErrorCode | null => {
  if (!(error instanceof ApiClientError)) return null
  return NEWSLETTER_ERROR_CODES.find((code) => code === error.code) ?? null
}

/**
 * A refusal in the reader's words (docs/standards/localization.md): the
 * server answers a code, and the sentence for it is the admin's. A failure
 * the server did not name reads as the caller's own plain sentence, never as
 * the server's prose.
 */
export const useNewsletterRefusal = (): ((error: unknown, otherwise: string) => string) => {
  const { t } = useTranslation('commsNewsletter')
  return useCallback((error, otherwise) => {
    const code = newsletterErrorCode(error)
    return code ? t(`errors.${code}`) : otherwise
  }, [t])
}
