import { z } from 'zod'

import { INLINE_ATTACHMENT_PATH, inlineAttachmentPath } from './task-attachments.js'

export const EMAIL_MEDIA_LIMITS = {
  pictures: 10,
  documents: 10,
  pictureSourceBytes: 10 * 1024 * 1024,
  animatedGifBytes: 5 * 1024 * 1024,
  renditionWidth: 1200,
  displayWidth: 600,
  linkCharacters: 2000,
  descriptionCharacters: 300,
} as const

export const EMAIL_PICTURE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type EmailPictureVariant = 'plain' | 'play'
export type EmailPictureSource = { attachmentId: string; variant: EmailPictureVariant }
export type EmailDocumentAddress = { spaceId: string; pageId: string }

const uuid = z.string().uuid()
const PLAY_FRAGMENT = '#play'

export const formatEmailPictureSource = ({ attachmentId, variant }: EmailPictureSource): string =>
  inlineAttachmentPath(attachmentId.toLowerCase()) + (variant === 'play' ? PLAY_FRAGMENT : '')

export const parseEmailPictureSource = (src: string): EmailPictureSource | null => {
  const variant = src.endsWith(PLAY_FRAGMENT) ? 'play' : 'plain'
  const path = variant === 'play' ? src.slice(0, -PLAY_FRAGMENT.length) : src
  if (!path.startsWith(inlineAttachmentPath(''))) return null
  const normalizedPath = path.toLowerCase()
  const attachmentId = INLINE_ATTACHMENT_PATH.exec(normalizedPath)?.[1]
  if (!attachmentId || !uuid.safeParse(attachmentId).success) return null
  if (normalizedPath !== inlineAttachmentPath(attachmentId)) return null
  return { attachmentId, variant }
}

export const formatEmailDocumentAddress = ({ spaceId, pageId }: EmailDocumentAddress): string =>
  `/documents/${spaceId.toLowerCase()}/${pageId.toLowerCase()}`

export const parseEmailDocumentAddress = (href: string): EmailDocumentAddress | null => {
  const [root, path, spaceId, pageId, extra] = href.split('/')
  if (root !== '' || path !== 'documents' || extra !== undefined || !spaceId || !pageId) return null
  if (!uuid.safeParse(spaceId).success || !uuid.safeParse(pageId).success) return null
  return { spaceId: spaceId.toLowerCase(), pageId: pageId.toLowerCase() }
}

/**
 * A picture that rides in the email as a cid: inline part. The frozen send
 * carries the mapping; the MIME builder reads the bytes from the attachment.
 */
export const EmailInlineImageSchema = z.object({
  cid: z.string().regex(/^(sig|img)-[0-9a-f-]{36}@nessie$/),
  attachmentId: uuid,
  mime: z.string().min(1).max(100),
  sizeBytes: z.number().int().positive(),
}).strict()
export type EmailInlineImage = z.infer<typeof EmailInlineImageSchema>
export const EmailInlineImagesSchema = z.array(EmailInlineImageSchema).min(1).max(20)

export const EMAIL_MEDIA_ERROR_CODES = [
  'EMAIL_PICTURE_UNAVAILABLE',
  'EMAIL_PICTURE_UNSUPPORTED',
  'EMAIL_PICTURE_TOO_LARGE',
  'EMAIL_MEDIA_LIMIT',
  'EMAIL_DOCUMENT_UNAVAILABLE',
  'EMAIL_DOCUMENT_NOT_SHAREABLE',
  'EMAIL_DOCUMENT_NOT_SHARED',
] as const
export type EmailMediaErrorCode = (typeof EMAIL_MEDIA_ERROR_CODES)[number]

const refusalFields = {
  code: z.enum(EMAIL_MEDIA_ERROR_CODES),
  title: z.string().optional(),
}
export const EmailMediaRefusalSchema = z.union([
  z.object({ ...refusalFields, attachmentId: uuid }).strict(),
  z.object({ ...refusalFields, pageId: uuid }).strict(),
])
export type EmailMediaRefusal = z.infer<typeof EmailMediaRefusalSchema>

/** POST /api/v1/comms/email-media/check. The body is inspected without sharing or sending anything. */
export const EmailMediaCheckRequestSchema = z.object({ body: z.string().max(100_000) }).strict()
export type EmailMediaCheckRequest = z.infer<typeof EmailMediaCheckRequestSchema>

export const EmailDocumentShareSchema = z.object({
  pageId: uuid,
  title: z.string(),
  state: z.enum(['shared', 'willShare', 'cannotShare', 'unavailable']),
}).strict()
export type EmailDocumentShare = z.infer<typeof EmailDocumentShareSchema>

export const EmailMediaCheckSchema = z.object({
  documents: z.array(EmailDocumentShareSchema),
  refusals: z.array(EmailMediaRefusalSchema),
}).strict()
export type EmailMediaCheck = z.infer<typeof EmailMediaCheckSchema>

/** POST /api/v1/comms/email-media/link-preview. */
export const EmailLinkPreviewRequestSchema = z.object({
  url: z.string().max(EMAIL_MEDIA_LIMITS.linkCharacters).url().regex(/^https?:\/\//i),
}).strict()
export type EmailLinkPreviewRequest = z.infer<typeof EmailLinkPreviewRequestSchema>

export const EmailLinkPreviewSchema = z.object({
  attachmentId: uuid,
  title: z.string().nullable(),
}).strict()
export type EmailLinkPreview = z.infer<typeof EmailLinkPreviewSchema>

export const EMAIL_MEDIA_PUBLIC_PATHS = {
  image: (imageId: string) => `/api/email-media/images/${imageId}`,
} as const
