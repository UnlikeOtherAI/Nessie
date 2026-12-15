import type { EmailMediaRefusal } from '@nessie/schemas'

const reasons = {
  EMAIL_PICTURE_UNAVAILABLE: 'the source could not be opened or published. Choose another picture.',
  EMAIL_PICTURE_UNSUPPORTED: 'the image or its destination is unsupported. Choose another picture or address.',
  EMAIL_PICTURE_TOO_LARGE: 'the image is too large. Choose a smaller picture.',
  EMAIL_MEDIA_LIMIT: 'the email has too many pictures or documents. Remove some and try again.',
  EMAIL_DOCUMENT_UNAVAILABLE: 'the document could not be opened. Choose a document you can read.',
  EMAIL_DOCUMENT_NOT_SHAREABLE: 'the document cannot be shared by link. Choose another document.',
  EMAIL_DOCUMENT_NOT_SHARED: 'there is no active public link. Prepare the email for the Outbox so a person can share '
    + 'it when sending, or ask a person to share the document in Documents.',
} satisfies Record<EmailMediaRefusal['code'], string>

export const describeEmailMediaRefusals = (refusals: readonly EmailMediaRefusal[], intent: 'review' | 'send'): string =>
  refusals.map(refusal => {
    const kind = 'attachmentId' in refusal ? 'picture' : 'document'
    const label = refusal.title?.replace(/\s+/g, ' ').trim()
    return `Not ${intent === 'review' ? 'prepared' : 'sent'}. The ${kind}${label ? ` “${label}”` : ''} could not be used because ${reasons[refusal.code]}`
  }).join('\n')
