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

export type EmailMediaAuthority = 'refuse' | ((attachmentId: string) => Promise<boolean>)
const checkedMedia = Symbol('checked email media')

export type ResolvedEmailBodyMedia = Omit<RenderableEmailBodyMedia, 'pictures'> & {
  readonly [checkedMedia]: { body: string; organizationId: string; authority: EmailMediaAuthority }
  pictures: ReadonlyMap<string, ResolvedPicture>
}

type Db = PrismaClient | Prisma.TransactionClient

type MediaLookup = EmailBodyMediaScope & {
  documentLinks?: Pick<EmailDocumentLinks, 'findActive'>
  publicApiOrigin?: string
  publicAssetUrl?: string | null
}

const readEmailBodyMedia = async (db: Db, input: MediaLookup, authority?: EmailMediaAuthority) => {
  if (!input.body.includes('[')) return undefined
  const { pictures, documents, refusals } = inspectEmailBodyMedia(input.body)
  if (refusals.length) throw new EmailMediaError(refusals)
  if (!pictures.size && !documents.size) return undefined

  for (const { source, label } of pictures.values()) {
    if (authority === 'refuse' || (authority && !await authority(source.attachmentId))) {
      refusals.push({ code: 'EMAIL_PICTURE_UNAVAILABLE', attachmentId: source.attachmentId, title: label })
    }
  }
  if (authority === 'refuse') {
    for (const { address, label } of documents.values()) {
      refusals.push({ code: 'EMAIL_DOCUMENT_UNAVAILABLE', pageId: address.pageId, title: label })
    }
  }
  if (refusals.length) throw new EmailMediaError(refusals)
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

/** Read the source as this send's sender before using anyone's stored rendition. */
export const resolveEmailBodyMedia = async (db: Db, input: MediaLookup & { authority: EmailMediaAuthority }):
Promise<ResolvedEmailBodyMedia | undefined> => {
  const authority = typeof input.authority === 'function' ? input.authority : 'refuse'
  const media = await readEmailBodyMedia(db, input, authority)
  return media && { ...media, [checkedMedia]: {
    body: input.body, organizationId: input.organizationId, authority,
  } }
}

/** A stale claim sweep only checks existence. It never obtains renderable media or sends. */
export const checkEmailBodyMediaAvailability = async (db: Db, input: MediaLookup): Promise<void> => {
  await readEmailBodyMedia(db, input)
}

export const resolvedBodyMediaMatches = (media: ResolvedEmailBodyMedia, body: string,
  sender?: { organizationId: string; mediaAuthority: EmailMediaAuthority },
): boolean => media[checkedMedia].body === body && (!sender || (
  media[checkedMedia].organizationId === sender.organizationId
    && media[checkedMedia].authority === sender.mediaAuthority
))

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
