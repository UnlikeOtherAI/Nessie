import { Readable } from 'node:stream'
import { detectSecrets, type AuthorizedActionContext } from '@nessie/schemas'
import { attributionFromActorContext, recordStorageTransferUsage } from '@nessie/runtime'
import { enqueueAttachmentThumbnail } from '@nessie/team-admin'
import type { RouteDeps } from '../routes/types.js'

export class MessageUploadError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export const storeMessageUpload = async (
  { fileService, prisma }: Pick<RouteDeps, 'fileService' | 'prisma'>,
  actor: AuthorizedActionContext,
  input: { bytes: Buffer; mime: string; filename: string; source: string; startedAt: number },
) => {
  // Inspect the original bytes before storage or metadata removal, regardless of declared MIME.
  if (detectSecrets(input.bytes.toString('utf8')).length > 0) {
    throw new MessageUploadError('SECRET_INTERCEPTED',
      'A possible credential was intercepted before this file was stored. Save it through Secrets instead.')
  }
  const attribution = attributionFromActorContext(actor)
  const { attachment, bytesWritten } = await fileService.store({
    attribution, organizationId: actor.tenant.organizationId, uploaderId: actor.actor.actorId,
    scope: { teamId: actor.tenant.teamId },
    filename: input.filename, mime: input.mime, body: Readable.from([input.bytes]),
  })
  void recordStorageTransferUsage(prisma, {
    attribution, bytes: bytesWritten, latencyMs: Date.now() - input.startedAt,
    metadata: { attachmentId: attachment.id, source: input.source }, operation: 'upload',
  }).catch(() => undefined)
  return enqueueAttachmentThumbnail(prisma, attachment)
}
