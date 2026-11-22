import { Readable } from 'node:stream'
import { attributionFromActorContext, FileTooLargeError, recordStorageTransferUsage } from '@nessie/runtime'
import { detectSecrets, MESSAGE_UPLOAD_MAX_BYTES, type AuthorizedActionContext } from '@nessie/schemas'
import { enqueueAttachmentThumbnail } from '@nessie/team-admin'

import { toAttachmentRecord } from '../contracts/messaging.js'
import type { RouteDeps } from '../routes/types.js'

export class SecretUploadError extends Error {
  readonly code = 'SECRET_INTERCEPTED'

  constructor() {
    super('A possible credential was intercepted before this file was stored. Save it through Secrets instead.')
  }
}

/** The storage gate for a person's own attachment, shared by multipart and MCP picture uploads. */
export const storeUploadForActor = async (
  { prisma, fileService }: Pick<RouteDeps, 'prisma' | 'fileService'>,
  actor: AuthorizedActionContext,
  { upload, mime, filename, startedAt }: { upload: Buffer; mime: string; filename: string; startedAt: number },
) => {
  if (upload.length > MESSAGE_UPLOAD_MAX_BYTES) throw new FileTooLargeError(upload.length, MESSAGE_UPLOAD_MAX_BYTES)
  // Inspect the bytes before storage, including ASCII credential syntax embedded in binary files.
  if (detectSecrets(upload.toString('utf8')).length > 0) throw new SecretUploadError()

  const attribution = attributionFromActorContext(actor)
  const { attachment, bytesWritten } = await fileService.store({
    attribution,
    organizationId: actor.tenant.organizationId,
    uploaderId: actor.actor.actorId,
    filename,
    mime,
    body: Readable.from(upload),
  })
  void recordStorageTransferUsage(prisma, {
    attribution,
    bytes: bytesWritten,
    latencyMs: Date.now() - startedAt,
    metadata: { attachmentId: attachment.id, source: 'api.uploads' },
    operation: 'upload',
  }).catch(() => undefined)

  return toAttachmentRecord(await enqueueAttachmentThumbnail(prisma, attachment))
}
