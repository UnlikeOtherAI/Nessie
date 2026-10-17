import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { CONTACT_FORM_ERROR_CODES } from '@nessie/schemas'

import { useNewsletterRefusal } from '../newsletter/newsletter-errors'

/**
 * A refusal in the reader's words: a contact form's own code has its
 * sentence here, and the codes it shares with signup forms and newsletters
 * (a list, a mailbox, the CRM) keep theirs.
 */
export const useContactFormRefusal = (): ((error: unknown, otherwise: string) => string) => {
  const { t } = useTranslation('contactForms')
  const newsletter = useNewsletterRefusal()
  return useCallback((error, otherwise) => {
    const code = error instanceof ApiClientError
      ? CONTACT_FORM_ERROR_CODES.find((known) => known === error.code) : undefined
    return code ? t(`errors.${code}`) : newsletter(error, otherwise)
  }, [newsletter, t])
}
