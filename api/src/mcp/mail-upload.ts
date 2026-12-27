import { randomUUID } from 'node:crypto'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import { MESSAGE_UPLOAD_MAX_BYTES, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

export const uploadPath = '/mcp/mail/uploads'
export const lifetime = 5 * 60_000
const codec = (secret: string) => ({ secret, prefix: 'mu1.', keyPurpose: 'nessie:mcp:mail:upload:v1' })

export const fileDetails = z.object({
  filename: z.string().trim().min(1).max(240).regex(/^[^\p{Cc}\\/]+$/u),
  contentType: z.string().max(200).regex(/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/).default('application/octet-stream'),
  sizeBytes: z.number().int().positive().max(MESSAGE_UPLOAD_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
})
const envelope = fileDetails.extend({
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
) => {
  const ticket = envelope.parse({
    ...details, nonce: randomUUID(), issued: Date.now(), credentialId: actor.actionContext.agentCredentialId,
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, teamId: actor.tenant.teamId,
    directoryTeamId: actor.actionContext.uoaIdentity?.teamId ?? actor.tenant.teamId,
  })
  return {
    uploadUrl: new URL(uploadPath, origin).href,
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + sealOpaqueCursor(codec(secret), ticket),
      'Content-Type': 'application/octet-stream' },
    expiresAt: new Date(ticket.issued + lifetime).toISOString(),
    instructions: 'PUT the raw file once with both headers. Keep the bearer private. Use the returned attachmentId in attachmentIds.',
  }
}

export const openMailUpload = (secret: string, token: string, now = Date.now()): MailUpload | null => {
  try {
    const ticket = envelope.parse(openOpaqueCursor(codec(secret), token))
    return ticket.issued + lifetime > now ? ticket : null
  } catch {
    return null
  }
}
