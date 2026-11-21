import type { Prisma, PrismaClient } from '@prisma/client'
import { EMAIL_MEDIA_PUBLIC_PATHS, EmailInlineImagesSchema, formatEmailDocumentAddress, type EmailInlineImage } from '@nessie/schemas'

import type { RenderableEmailBodyMedia } from './email-body-drawing.js'
import { inspectEmailBodyMedia } from './email-body-media.js'
import type { EmailDocumentLinks } from './email-document-links.js'
import { EmailMediaError, readEmailDocumentTargets, type EmailBodyMediaScope } from './email-media.js'
import { SIGNATURE_INLINE_IMAGE_MAX_BYTES, SIGNATURE_INLINE_TOTAL_MAX_BYTES,
  signaturePublicApiOrigin, signaturePublicAssetUrl } from './email-signature.js'
import { publicEmailImageUrl } from './email-signature-public-check.js'

export const emailBodyContentId = (attachmentId: string): string => `img-${attachmentId.toLowerCase()}@nessie`

type ResolvedPicture = { src: string; width: number; height: number; image: EmailInlineImage }

export type ResolvedEmailBodyMedia = Omit<RenderableEmailBodyMedia, 'pictures'> & {
  pictures: ReadonlyMap<string, ResolvedPicture>
}

type Db = PrismaClient | Prisma.TransactionClient

export const resolveEmailBodyMedia = async (db: Db, input: EmailBodyMediaScope & {
  documentLinks?: EmailDocumentLinks; publicApiOrigin?: string; publicAssetUrl?: string | null
}): Promise<ResolvedEmailBodyMedia | undefined> => {
  if (!input.body.includes('[')) return undefined
  const { pictures, documents, refusals } = inspectEmailBodyMedia(input.body)
  if (refusals.length) throw new EmailMediaError(refusals)
  if (!pictures.size && !documents.size) return undefined

  const candidates = [...pictures.values()].map(({ source }) =>
    ({ sourceAttachmentId: source.attachmentId, variant: source.variant }))
  const [rows, targets] = await Promise.all([
    candidates.length ? db.emailBodyImage.findMany({ where: { organizationId: input.organizationId, OR: candidates },
      include: { renditionAttachment: { select: { mime: true, sizeBytes: true, organizationId: true } } } }) : [],
    readEmailDocumentTargets(db, input, documents, input.documentLinks),
  ])
  const images = new Map<string, ResolvedPicture>()
  const origin = (input.publicApiOrigin ?? signaturePublicApiOrigin()).replace(/\/+$/, '')
  const assets = input.publicAssetUrl === undefined ? signaturePublicAssetUrl() : input.publicAssetUrl
  for (const [key, { source, label }] of pictures) {
    const row = rows.find((image) =>
      image.sourceAttachmentId === source.attachmentId && image.variant === source.variant)
    if (!row || row.width < 1 || row.height < 1 || row.sizeBytes < 1 || row.renditionAttachment.mime !== row.mime
      || Number(row.renditionAttachment.sizeBytes) !== row.sizeBytes
      || row.renditionAttachment.organizationId !== input.organizationId) {
      refusals.push({ code: 'EMAIL_PICTURE_UNAVAILABLE', attachmentId: source.attachmentId, title: label })
      continue
    }
    images.set(key, {
      src: assets && row.publicKey ? publicEmailImageUrl(assets, row.publicKey)
        : `${origin}${EMAIL_MEDIA_PUBLIC_PATHS.image(row.id)}`,
      width: row.width, height: row.height,
      image: { cid: emailBodyContentId(row.renditionAttachmentId), mime: row.mime,
        sizeBytes: row.sizeBytes, attachmentId: row.renditionAttachmentId },
    })
  }
  for (const { address, label } of documents.values()) {
    if (!targets.has(formatEmailDocumentAddress(address))) {
      refusals.push({ code: 'EMAIL_DOCUMENT_UNAVAILABLE', pageId: address.pageId, title: label })
    }
  }
  if (refusals.length) throw new EmailMediaError(refusals)
  return { documents: targets, pictures: images }
}

export const withBodyInlineBudget = (media: ResolvedEmailBodyMedia, signatureImages: readonly EmailInlineImage[]):
RenderableEmailBodyMedia => {
  let remaining = SIGNATURE_INLINE_TOTAL_MAX_BYTES - signatureImages.reduce((total, item) => total + item.sizeBytes, 0)
  const inlineImages: EmailInlineImage[] = []
  const pictures = new Map<string, { src: string; width: number; height: number }>()
  for (const [key, { src, width, height, image }] of media.pictures) {
    const inline = image.sizeBytes <= SIGNATURE_INLINE_IMAGE_MAX_BYTES && image.sizeBytes <= remaining
      && EmailInlineImagesSchema.safeParse([...signatureImages, ...inlineImages, image]).success
    if (inline) {
      remaining -= image.sizeBytes
      inlineImages.push(image)
    }
    pictures.set(key, { src: inline ? `cid:${image.cid}` : src, width, height })
  }
  return { pictures, documents: media.documents, inlineImages }
}
