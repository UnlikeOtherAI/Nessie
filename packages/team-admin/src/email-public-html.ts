import type { PrismaClient } from '@prisma/client'
import { EMAIL_MEDIA_PUBLIC_PATHS } from '@nessie/schemas'
import { signaturePublicApiOrigin, signaturePublicAssetUrl, signaturePublicImagePath,
  type SignedOutgoingMail } from './email-signature.js'
import { publicEmailImageUrl } from './email-signature-public-check.js'
import { SignatureInlineImageError } from './email-signature-inline-images.js'

/** Gmail automatic replies use the published copies in their HTML alternative. */
export const publicEmailHtml = async (db: PrismaClient, organizationId: string, mail: SignedOutgoingMail) => {
  let html = mail.html
  if (!html) return undefined
  for (const image of mail.inlineImages ?? []) {
    const body = image.cid.startsWith('img-')
    const row = body
      ? await db.emailBodyImage.findFirst({ where: { organizationId, renditionAttachmentId: image.attachmentId },
        select: { id: true, publicKey: true } })
      : await db.emailSignatureImage.findFirst({ where: { organizationId, attachmentId: image.attachmentId },
        select: { id: true, publicKey: true } })
    if (!row) throw new SignatureInlineImageError(image)
    const asset = signaturePublicAssetUrl()
    const src = asset && row.publicKey ? publicEmailImageUrl(asset, row.publicKey)
      : signaturePublicApiOrigin() + (body ? EMAIL_MEDIA_PUBLIC_PATHS.image(row.id) : signaturePublicImagePath(row.id))
    html = html.replaceAll(`src="cid:${image.cid}"`, `src="${src.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`)
  }
  return html
}
