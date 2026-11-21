import { ApiClientError } from '@nessie/client-core'
import { EMAIL_MEDIA_ERROR_CODES, EmailMediaRefusalSchema, type EmailMediaErrorCode } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { emailBodyReferences } from '../../../shared/markdown-editor/email-body-references'

const isMediaCode = (code: string | undefined): code is EmailMediaErrorCode =>
  EMAIL_MEDIA_ERROR_CODES.some((candidate) => candidate === code)

export const outboxMediaProblem = (error: unknown, body: string, t: TFunction<'commsOutbox'>): string | undefined => {
  if (!(error instanceof ApiClientError)) return undefined
  const details = (error.details ?? {}) as {
    refusals?: unknown; title?: unknown; attachmentId?: unknown; pageId?: unknown
  }
  const refs = emailBodyReferences(body)
  const text = (code: EmailMediaErrorCode, refusal?: {
    title?: unknown; attachmentId?: unknown; pageId?: unknown
  }) => {
    const title = typeof refusal?.title === 'string' ? refusal.title : undefined
    const picture = typeof refusal?.attachmentId === 'string' ? refs.pictures.get(refusal.attachmentId) : undefined
    const document = typeof refusal?.pageId === 'string' ? refs.documents.get(refusal.pageId) : undefined
    const subject = code.startsWith('EMAIL_DOCUMENT_') ? t('media.document') : t('media.picture')
    return t(`media.${code}`, { name: title || picture || document || subject })
  }
  if (Array.isArray(details.refusals)) {
    const refusals = details.refusals.flatMap((entry: unknown) => {
      const result = EmailMediaRefusalSchema.safeParse(entry)
      return result.success ? [text(result.data.code, result.data)] : []
    })
    if (refusals.length) return refusals.join(' ')
  }
  return isMediaCode(error.code) ? text(error.code, details) : undefined
}
