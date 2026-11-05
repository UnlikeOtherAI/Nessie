import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

/** The refusals a template screen can meet; every other one reads as the caller's own sentence. */
export const TEMPLATE_REFUSALS = [
  'OUTREACH_TEMPLATE_NOT_FOUND',
  'OUTREACH_TEMPLATE_NAME_TAKEN',
  'OUTREACH_VARIANT_NOT_FOUND',
  'OUTREACH_VARIANT_NOT_SUBMITTABLE',
  'OUTREACH_BODY_TOO_LONG',
  'OUTREACH_MERGE_FIELD_INVALID',
  'OUTREACH_TRANSLATION_FIELDS_CHANGED',
  'OUTREACH_TRANSLATION_UNAVAILABLE',
  'OUTREACH_NOT_AUTHORIZED',
  'OUTREACH_SENDER_UNAVAILABLE',
  'OUTREACH_WHATSAPP_UNAVAILABLE',
  'OUTREACH_WHATSAPP_SUBMIT_FAILED',
  'OUTREACH_REVISION_CONFLICT',
] as const
type TemplateRefusal = (typeof TEMPLATE_REFUSALS)[number]

const refusalOf = (error: unknown): TemplateRefusal | null =>
  error instanceof ApiClientError ? TEMPLATE_REFUSALS.find((code) => code === error.code) ?? null : null

/** A refusal in the reader's words: the server answers a code, and the sentence for it is the admin's. */
export const useTemplateRefusal = (): ((error: unknown, otherwise: string) => string) => {
  const { t } = useTranslation('outreachTemplates')
  return useCallback((error, otherwise) => {
    const code = refusalOf(error)
    return code ? t(`errors.${code}`) : otherwise
  }, [t])
}
