import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { OUTREACH_ERROR_CODES, type OutreachErrorCode } from '@nessie/schemas'

import { FIELD_EXAMPLE } from './outreach-model'

/**
 * The CRM's own refusals, which Review meets because it reads the audience
 * from the CRM as the person asking. They are not outreach's, but a person can
 * act on them, so they get sentences too.
 */
const CRM_CODES = ['CRM_UNAUTHORIZED', 'CRM_UNAVAILABLE', 'CRM_UPSTREAM_ERROR'] as const
type CrmCode = (typeof CRM_CODES)[number]

/** The refusal's code when it is one of outreach's own; anything else is not ours to explain. */
export const outreachErrorCode = (error: unknown): OutreachErrorCode | null => {
  if (!(error instanceof ApiClientError)) return null
  return OUTREACH_ERROR_CODES.find((code) => code === error.code) ?? null
}

const crmCode = (error: unknown): CrmCode | null =>
  (error instanceof ApiClientError ? CRM_CODES.find((code) => code === error.code) ?? null : null)

/**
 * A refusal in the reader's words (docs/standards/localization.md): the server
 * answers a code and the sentence for it is the admin's. A failure the server
 * did not name reads as the caller's own plain sentence, never as server prose.
 */
export const useOutreachRefusal = (): ((error: unknown, otherwise: string) => string) => {
  const { t } = useTranslation('commsOutreach')
  return useCallback((error, otherwise) => {
    const code = outreachErrorCode(error)
    if (code) return t(`errors.${code}`, FIELD_EXAMPLE)
    const crm = crmCode(error)
    return crm ? t(`errors.${crm}`) : otherwise
  }, [t])
}
