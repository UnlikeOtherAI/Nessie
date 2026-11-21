import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { Prisma, type PrismaClient } from '@prisma/client'
import { emailPictureByteLimit, isEmailPictureMime, renderEmailPicture,
  type FileService, type LedgerAttribution } from '@nessie/runtime'
import { EMAIL_MEDIA_LIMITS, type EmailMediaErrorCode, type EmailPictureSource } from '@nessie/schemas'

import { readEmailPictureBytes } from './email-picture-bytes.js'
import { publicEmailPictureKey, publishPublicEmailPicture } from './email-picture-public.js'
import { anonymousPublicImageProbe, unreadablePublicEmailImages, type PublicImageProbe } from './email-signature-public-check.js'

export type EmailPicturePublishDeps = {
  db: PrismaClient
  files: Pick<FileService, 'openStream' | 'store' | 'publishPublicObject' | 'unpublishPublicObject' | 'delete'>
  publicAssetUrl?: string | null
  probe?: PublicImageProbe
  logger?: Pick<Console, 'warn'>
}

export const publishEmailPicture = async (deps: EmailPicturePublishDeps, input: EmailPictureSource & {
  organizationId: string; teamId: string | null; userId: string
}): Promise<EmailMediaErrorCode | null> => {
  const { db, files, publicAssetUrl } = deps
  const { attachmentId, organizationId, teamId, userId, variant } = input
  const unique = {
    organizationId_sourceAttachmentId_variant: { organizationId, sourceAttachmentId: attachmentId, variant },
  }
  if (await db.emailBodyImage.findUnique({ where: unique, select: { id: true } })) return null

  const opened = await files.openStream(attachmentId, organizationId)
  if (!opened) return 'EMAIL_PICTURE_UNAVAILABLE'
  const { mime, sizeBytes } = opened.attachment
  const limit = emailPictureByteLimit(mime)
  if (!isEmailPictureMime(mime) || sizeBytes > limit) {
    opened.stream.destroy()
    return isEmailPictureMime(mime) ? 'EMAIL_PICTURE_TOO_LARGE' : 'EMAIL_PICTURE_UNSUPPORTED'
  }
  const bytes = await readEmailPictureBytes(opened.stream, limit)
  if (!bytes || BigInt(bytes.length) !== sizeBytes) return 'EMAIL_PICTURE_UNAVAILABLE'
  const rendition = await renderEmailPicture(bytes, mime, variant === 'play').catch(() => null)
  if (!rendition) return 'EMAIL_PICTURE_UNSUPPORTED'
  if (rendition.data.length > EMAIL_MEDIA_LIMITS.pictureSourceBytes) return 'EMAIL_PICTURE_TOO_LARGE'
  const id = randomUUID()
  const attribution: LedgerAttribution = { actorId: userId, actorType: 'user', organizationId }
  const { attachment } = await files.store({ attribution, organizationId, uploaderId: null,
    filename: `picture.${rendition.mime.split('/')[1]}`, mime: rendition.mime, body: Readable.from([rendition.data]),
    scope: { teamId }, width: rendition.width, height: rendition.height })
  const expectedKey = publicAssetUrl ? publicEmailPictureKey('email-media', organizationId, id, attachment.mime) : null
  const log = deps.logger ?? console
  const cleanup = async () => {
    if (expectedKey) {
      await files.unpublishPublicObject(expectedKey, organizationId, attribution).catch((error: unknown) =>
        log.warn('[email-media] could not remove public picture', { pictureId: id, error }))
    }
    await files.delete(attachment.id, organizationId, attribution).catch((error: unknown) =>
      log.warn('[email-media] could not remove picture rendition', { pictureId: id, error }))
  }
  let publicKey: string | null = null
  if (publicAssetUrl) {
    try {
      publicKey = await publishPublicEmailPicture(files, { organizationId, id, kind: 'email-media',
        attachmentId: attachment.id, mime: attachment.mime, attribution })
      const unreadable = !publicKey || (await unreadablePublicEmailImages(deps.probe ?? anonymousPublicImageProbe, {
        publicAssetUrl, images: [{ publicKey, sizeBytes: Number(attachment.sizeBytes) }],
      })).length > 0
      if (unreadable) throw new Error('The public picture could not be read anonymously')
    } catch (error) {
      log.warn('[email-media] could not publish picture', { pictureId: id, error })
      await cleanup()
      return await db.emailBodyImage.findUnique({ where: unique, select: { id: true } })
        ? null : 'EMAIL_PICTURE_UNAVAILABLE'
    }
  }
  try {
    // Readers see the final delivery address from the first committed lookup.
    await db.emailBodyImage.create({ data: { id, organizationId, sourceAttachmentId: attachmentId, variant, publicKey,
      width: rendition.width, height: rendition.height, mime: attachment.mime, sizeBytes: Number(attachment.sizeBytes),
      renditionAttachmentId: attachment.id, createdById: userId } })
  } catch (error) {
    await cleanup()
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002' && await db.emailBodyImage.findUnique({ where: unique, select: { id: true } })) {
        return null
      }
      if (error.code === 'P2003') return 'EMAIL_PICTURE_UNAVAILABLE'
    }
    throw error
  }
  return null
}
