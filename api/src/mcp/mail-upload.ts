import { randomUUID } from 'node:crypto'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import { MESSAGE_UPLOAD_MAX_BYTES, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { MCP_ATTACHMENT_MAX_BYTES } from './upload-limit.js'

export const uploadPath = '/mcp/mail/uploads'
export const lifetime = 5 * 60_000
const codec = (secret: string) => ({ secret, prefix: 'mu1.', keyPurpose: 'nessie:mcp:mail:upload:v1' })

export const fileDetails = z.object({
  filename: z.string().trim().min(1).max(240).regex(/^[^\p{Cc}\\/]+$/u),
  contentType: z.string().max(200).regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/).default('application/octet-stream'),
  sizeBytes: z.number().int().positive().max(MESSAGE_UPLOAD_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
})
export const binaryFields = {
  sizeBytes: z.number().int().positive().max(MCP_ATTACHMENT_MAX_BYTES).optional(),
  sha256: fileDetails.shape.sha256,
}
const destination = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('clients') }),
  z.object({ kind: z.literal('documents'), spaceId: z.string().uuid(), parentPageId: z.string().uuid().optional(),
    archiveMode: z.enum(['keep', 'extract', 'wireframe']) }),
])
const binaryCodec = (secret: string) => ({ secret, prefix: 'fu1.', keyPurpose: 'nessie:mcp:file:upload:v1' })
const envelope = fileDetails.extend({
  destination: destination.optional(),
  nonce: z.string().uuid(),
  issued: z.number().int(),
  credentialId: z.string().uuid(),
  organizationId: z.string().uuid(),
  userId: z.string().uuid(),
  teamId: z.string().uuid(),
  directoryTeamId: z.string().min(1),
})
export type MailUpload = z.infer<typeof envelope>

export const beginMailUpload = (
  secret: string, origin: string, actor: AuthorizedActionContext, details: z.infer<typeof fileDetails>,
  target?: z.infer<typeof destination>,
) => {
  const ticket = envelope.parse({
    ...details, destination: target, nonce: randomUUID(), issued: Date.now(),
    credentialId: actor.actionContext.agentCredentialId,
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, teamId: actor.tenant.teamId,
    directoryTeamId: actor.actionContext.uoaIdentity?.teamId ?? actor.tenant.teamId,
  })
  return {
    uploadUrl: new URL(uploadPath, origin).href,
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + sealOpaqueCursor(target ? binaryCodec(secret) : codec(secret), ticket),
      'Content-Type': 'application/octet-stream' },
    expiresAt: new Date(ticket.issued + lifetime).toISOString(),
    instructions: 'PUT the raw file once with both headers. Keep the bearer private. '
      + (target?.kind === 'documents' ? 'The PUT creates the file and returns its pageId.'
        : 'Use the returned attachmentId in attachmentIds.'),
  }
}

export const openMailUpload = (secret: string, token: string, now = Date.now()): MailUpload | null => {
  try {
    const binary = token.startsWith('fu1.')
    const ticket = envelope.parse(openOpaqueCursor(binary ? binaryCodec(secret) : codec(secret), token))
    if (Boolean(ticket.destination) !== binary) return null
    if (ticket.destination && ticket.sizeBytes > MCP_ATTACHMENT_MAX_BYTES) return null
    return ticket.issued + lifetime > now ? ticket : null
  } catch {
    return null
  }
}

export const stageBinary = (
  context: { beginUpload?: BeginUpload }, input: Record<string, unknown>, target: z.infer<typeof destination>,
) => {
  if (!context.beginUpload) return { code: 'UPLOAD_UNAVAILABLE', error: 'No upload origin configured.' }
  const details = fileDetails.safeParse({ ...input, contentType: input.mime })
  if (!details.success || details.data.sizeBytes > MCP_ATTACHMENT_MAX_BYTES || input.contentBase64 !== undefined) {
    return { code: 'VALIDATION_ERROR', error: 'Supply filename, MIME type and sizeBytes up to 10 MiB without base64.' }
  }
  return context.beginUpload(details.data, target)
}

export type BeginUpload = (details: z.infer<typeof fileDetails>, target?: z.infer<typeof destination>) =>
  ReturnType<typeof beginMailUpload>
