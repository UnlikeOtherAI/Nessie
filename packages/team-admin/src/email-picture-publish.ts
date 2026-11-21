import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { Prisma, type PrismaClient } from '@prisma/client'
import { emailPictureByteLimit, isEmailPictureMime, renderEmailPicture,
  type FileService, type LedgerAttribution } from '@nessie/runtime'
import { EMAIL_MEDIA_LIMITS, type EmailMediaErrorCode, type EmailPictureSource } from '@nessie/schemas'

import { readEmailPictureBytes } from './email-picture-bytes.js'
import { publishPublicEmailPicture } from './email-picture-public.js'
import { anonymousPublicImageProbe, unreadablePublicEmailImages, type PublicImageProbe } from './email-signature-public-check.js'

export type EmailPicturePublishDeps = {
  db: PrismaClient
  files: Pick<FileService, 'openStream' | 'store' | 'publishPublicObject' | 'unpublishPublicObject'>
  publicAssetUrl?: string | null
  probe?: PublicImageProbe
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
  let stored
  try {
    stored = await files.store({ attribution, organizationId, uploaderId: null,
      filename: `picture.${rendition.mime.split('/')[1]}`, mime: rendition.mime, body: Readable.from([rendition.data]),
      scope: { teamId }, width: rendition.width, height: rendition.height,
      onStored: async (tx, attachment) => {
        // The unique key elects one winner. FileService rolls the losing
        // attachment and its storage usage back together.
        await tx.emailBodyImage.create({ data: { id, organizationId, sourceAttachmentId: attachmentId, variant,
          width: rendition.width, height: rendition.height, mime: attachment.mime,
          sizeBytes: Number(attachment.sizeBytes),
          renditionAttachmentId: attachment.id, createdById: userId } })
      },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
      && await db.emailBodyImage.findUnique({ where: unique, select: { id: true } })) return null
    throw error
  }

  if (publicAssetUrl) {
    const publicKey = await publishPublicEmailPicture(files, { organizationId, id, kind: 'email-media',
      attachmentId: stored.attachment.id, mime: stored.attachment.mime, attribution }).catch(() => null)
    if (publicKey) {
      const unreadable = await unreadablePublicEmailImages(deps.probe ?? anonymousPublicImageProbe, {
        publicAssetUrl, images: [{ publicKey, sizeBytes: Number(stored.attachment.sizeBytes) }],
      })
      if (unreadable.length) {
        await files.unpublishPublicObject(publicKey, organizationId, attribution).catch(() => undefined)
      } else {
        await db.emailBodyImage.update({ where: { id }, data: { publicKey } })
      }
    }
  }
  return null
}
