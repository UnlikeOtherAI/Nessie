import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  NEWSLETTER_ERROR_CODES,
  NEWSLETTER_SETUP_STEPS,
  type NewsletterErrorCode,
  type NewsletterSetupStep,
} from '@nessie/schemas'

/**
 * The CRM's own refusals, which the audience step meets because it reads the
 * list's people from the CRM as the person sending. They are not the
 * newsletter's, but a person can act on them, so they get sentences too.
 */
const CRM_CODES = ['CRM_UNAUTHORIZED', 'CRM_UNAVAILABLE', 'CRM_UPSTREAM_ERROR'] as const
type CrmCode = (typeof CRM_CODES)[number]

/** The refusal's code when it is one of the newsletter's own; anything else is not ours to explain. */
export const newsletterErrorCode = (error: unknown): NewsletterErrorCode | null => {
  if (!(error instanceof ApiClientError)) return null
  return NEWSLETTER_ERROR_CODES.find((code) => code === error.code) ?? null
}

const crmCode = (error: unknown): CrmCode | null =>
  (error instanceof ApiClientError ? CRM_CODES.find((code) => code === error.code) ?? null : null)

/** The steps a `NEWSLETTER_NOT_READY` names in its details: what the draft still needs. */
const missingSteps = (error: unknown): NewsletterSetupStep[] => {
  const details: unknown = error instanceof ApiClientError ? error.details : null
  const missing: unknown = details && typeof details === 'object' && 'missing' in details ? details.missing : null
  return Array.isArray(missing) ? NEWSLETTER_SETUP_STEPS.filter((step) => missing.includes(step)) : []
}

/**
 * A refusal in the reader's words (docs/standards/localization.md): the
 * server answers a code, and the sentence for it is the admin's. A failure
 * the server did not name — or one nobody here can act on — reads as the
 * caller's own plain sentence, never as the server's prose.
 */
export const useNewsletterRefusal = (): ((error: unknown, otherwise: string) => string) => {
  const { t } = useTranslation('commsNewsletter')
  return useCallback((error, otherwise) => {
    const code = newsletterErrorCode(error)
    const steps = code === 'NEWSLETTER_NOT_READY' ? missingSteps(error) : []
    if (steps.length > 0) return t('setup.notReady', { steps: steps.map((step) => t(`setup.steps.${step}`)).join(', ') })
    if (code) return t(`errors.${code}`)
    const crm = crmCode(error)
    return crm ? t(`errors.${crm}`) : otherwise
  }, [t])
}
