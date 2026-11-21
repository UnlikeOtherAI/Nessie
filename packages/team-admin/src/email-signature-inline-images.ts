import type { PrismaClient } from '@prisma/client'
import { emailBodyContentId } from './email-media-resolve.js'
import type { OutboundInlineImage } from '@nessie/agent-mail'
import type { FileService } from '@nessie/runtime'
import type { SignatureInlineImage } from '@nessie/schemas'

import {
  isSignatureImageMime,
  SIGNATURE_INLINE_IMAGE_MAX_BYTES,
  SIGNATURE_INLINE_TOTAL_MAX_BYTES,
  signatureInlineContentId,
} from './email-signature.js'

/**
 * The bytes of the signature pictures one send shows by `cid:`
 * (docs/standards/email-signatures.md). The send fixed only the mapping
 * cid → attachment; attachments are immutable, so reading the bytes here, as
 * the MIME is built, gives every retry the same message. A picture that is no
 * longer this organisation's, changed type or size, or grew past the inline
 * limits refuses the send rather than leaving a broken `cid:` in the HTML.
 */
export class SignatureInlineImageError extends Error {
  constructor(readonly image?: SignatureInlineImage) {
    super('An email picture is no longer available to send.')
    this.name = 'SignatureInlineImageError'
  }
}

export const loadSignatureInlineImages = async (
  files: Pick<FileService, 'openStream'> | undefined,
  input: { organizationId: string; db?: Pick<PrismaClient, 'emailBodyImage'>;
    html: string | undefined; images: readonly SignatureInlineImage[] | undefined },
): Promise<OutboundInlineImage[]> => {
  const images = input.images ?? []
  if (!images.length) return []
  if (!files || input.html === undefined) throw new SignatureInlineImageError()
  const total = images.reduce((sum, image) => sum + image.sizeBytes, 0)
  if (total > SIGNATURE_INLINE_TOTAL_MAX_BYTES || new Set(images.map((image) => image.cid)).size !== images.length) {
    throw new SignatureInlineImageError()
  }
  const loaded: OutboundInlineImage[] = []
  for (const image of images) {
    const bodyPicture = image.cid.startsWith('img-')
    const expected = bodyPicture ? emailBodyContentId(image.attachmentId) : signatureInlineContentId(image.attachmentId)
    if (image.cid !== expected || !input.html.includes(`src="cid:${image.cid}"`)) {
      throw new SignatureInlineImageError(image)
    }
    if (bodyPicture && !await input.db?.emailBodyImage.findFirst({
      where: { organizationId: input.organizationId, renditionAttachmentId: image.attachmentId, mime: image.mime,
        sizeBytes: image.sizeBytes }, select: { id: true },
    })) throw new SignatureInlineImageError(image)
    // The FileService read is the tenancy check: another organisation's file opens as missing.
    const opened = await files.openStream(image.attachmentId, input.organizationId)
    if (!opened) throw new SignatureInlineImageError(image)
    const row = opened.attachment
    if (row.mime !== image.mime || !isSignatureImageMime(row.mime) || Number(row.sizeBytes) !== image.sizeBytes
      || image.sizeBytes > SIGNATURE_INLINE_IMAGE_MAX_BYTES) {
      opened.stream.destroy()
      throw new SignatureInlineImageError(image)
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of opened.stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      size += bytes.length
      if (size > image.sizeBytes) {
        opened.stream.destroy()
        throw new SignatureInlineImageError(image)
      }
      chunks.push(bytes)
    }
    if (size !== image.sizeBytes) throw new SignatureInlineImageError(image)
    loaded.push({ contentId: image.cid, contentType: row.mime, filename: row.filename, content: Buffer.concat(chunks) })
  }
  return loaded
}
