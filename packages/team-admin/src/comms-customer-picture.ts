import { Readable } from 'node:stream'

import type { Attachment, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import type { FileScope, FileService, LedgerAttribution } from '@nessie/runtime'
import { ATTACHMENT_THUMBNAIL_TOPIC } from '@nessie/schemas'

/*
 * A Facebook or Instagram customer's profile picture
 * (docs/standards/clients-meta-channels.md, "Receiving"). The Meta intake's one
 * profile lookup claims the check under the endpoint's lock and hands the
 * address it was given here once the customer's message has committed. The
 * bytes go through the FileService — accounting, metadata stripping and the
 * thumbnail the Inbox draws — and the stream points at the stored file. Email
 * and SMS customers have no network picture and never reach this.
 */

/** How often a live customer's picture is fetched again: a changed photo shows within a week. */
export const COMMS_CUSTOMER_PICTURE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000

/** What the intake hands over when its lookup claimed the picture check. */
export type CommsCustomerPictureClaim = {
  streamId: string
  /** The provider's picture address, or null when it shows the account none. */
  pictureUrl: string | null
}

export type CommsCustomerPictureBytes = { bytes: Buffer; mime: 'image/jpeg' | 'image/png' | 'image/webp' }

export type CommsCustomerPictureDeps = {
  files: Pick<FileService, 'store' | 'delete'>
  /** The address's bytes, or null when they are not a usable picture. */
  download: (url: string) => Promise<CommsCustomerPictureBytes | null>
  now?: Date
}

/**
 * `stored` and `cleared` stamp the check; `failed` leaves it, so the next
 * lookup a day later tries again; `gone` means the stream no longer exists.
 */
export type CommsCustomerPictureOutcome = 'stored' | 'cleared' | 'failed' | 'gone'

const EXTENSIONS: Record<CommsCustomerPictureBytes['mime'], string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
}

const attributionFor = (organizationId: string, teamId: string): LedgerAttribution => ({
  actorId: 'worker.comms-customer-picture',
  actorType: 'system',
  organizationId,
  teamId,
  systemComponent: 'worker.comms-customer-picture',
})

/**
 * An organisation that opted out of metadata stripping gets no inline
 * preview; the thumbnail job makes the one the Inbox asks for.
 */
const queueThumbnail = async (prisma: PrismaClient, attachment: Attachment): Promise<void> => {
  if (attachment.thumbnailKey) return
  await prisma.attachment.update({ where: { id: attachment.id }, data: { thumbnailStatus: 'pending' } })
  await enqueueQueueJob(prisma, {
    idempotencyKey: `thumb:${attachment.id}`,
    payload: { attachmentId: attachment.id, organizationId: attachment.organizationId },
    topic: ATTACHMENT_THUMBNAIL_TOPIC,
  })
}

/**
 * Store the claimed picture and point the stream at it, or clear it when the
 * provider shows none. The stream row is locked while its pointer moves, so
 * two settlements for one customer leave exactly one file: whichever lands
 * second deletes the first, and a stream deleted meanwhile takes the new file
 * with it. A replaced or cleared file is deleted through the FileService, so
 * the team's storage nets to zero.
 */
export const settleCommsCustomerPicture = async (
  prisma: PrismaClient,
  deps: CommsCustomerPictureDeps,
  claim: CommsCustomerPictureClaim,
): Promise<CommsCustomerPictureOutcome> => {
  const stream = await prisma.commsStream.findUnique({
    where: { id: claim.streamId },
    select: { endpoint: { select: { organizationId: true, teamId: true } } },
  })
  if (!stream) return 'gone'
  const { organizationId, teamId } = stream.endpoint
  const attribution = attributionFor(organizationId, teamId)
  const scope: FileScope = { teamId }
  let stored: Attachment | null = null
  if (claim.pictureUrl) {
    const picture = await deps.download(claim.pictureUrl)
    if (!picture) return 'failed'
    stored = (await deps.files.store({
      attribution,
      organizationId,
      uploaderId: null,
      filename: `customer-picture.${EXTENSIONS[picture.mime]}`,
      mime: picture.mime,
      body: Readable.from(picture.bytes),
      scope,
    })).attachment
  }
  const now = deps.now ?? new Date()
  const previous = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ picture: string | null }>>`
      SELECT customer_picture_attachment_id::text AS picture
      FROM comms_streams WHERE id = ${claim.streamId}::uuid FOR UPDATE`
    if (rows.length === 0) return undefined
    await tx.commsStream.update({
      where: { id: claim.streamId },
      data: { customerPictureAttachmentId: stored?.id ?? null, customerPictureCheckedAt: now },
    })
    return rows[0]!.picture
  })
  if (previous === undefined) {
    if (stored) await deps.files.delete(stored.id, organizationId, attribution, scope)
    return 'gone'
  }
  if (stored) await queueThumbnail(prisma, stored)
  if (previous && previous !== stored?.id) await deps.files.delete(previous, organizationId, attribution, scope)
  return stored ? 'stored' : 'cleared'
}
