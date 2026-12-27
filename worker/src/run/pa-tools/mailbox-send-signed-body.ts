import type { PrismaClient } from '@prisma/client'
import { FrozenMailboxSignedBodySchema } from '@nessie/schemas'
import { signOutgoingMail, type SignaturePersonName, type SignedOutgoingMail } from '@nessie/team-admin'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-media'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { hashJsonValue } from '../tool-util.js'
import { emailMediaRefusal, type agentEmailMedia } from './email-body-media.js'

/*
 * An agent's mailbox message is signed once, at the approval gate, and the
 * signed copy is frozen with the approval. The approver reads that copy and the
 * send that consumes the approval transmits it: a second signing could read
 * another name, template or picture link than the one approved.
 */

/** The one way an agent's `mailbox_send` is signed. */
export const signMailboxSend = (prisma: PrismaClient, input: {
  organizationId: string
  agentId: string
  mailbox: { id: string; address: string; teamId: string | null }
  body: string
  /** The call's `format` argument: only `plain` switches formatting off. */
  format: unknown
  media: Pick<ReturnType<typeof agentEmailMedia>, 'mediaAuthority' | 'documentLinks'>
  personName: SignaturePersonName
}): Promise<SignedOutgoingMail> => signOutgoingMail(prisma, {
  organizationId: input.organizationId,
  kind: 'mailbox',
  mailboxId: input.mailbox.id,
  address: input.mailbox.address,
  teamId: input.mailbox.teamId,
  author: { kind: 'agent', agentId: input.agentId },
  body: input.body,
  format: input.format === 'plain' ? 'plain' : 'markdown',
  mediaAuthority: input.media.mediaAuthority,
  documentLinks: input.media.documentLinks,
  personName: input.personName,
}).catch((error: unknown) => emailMediaRefusal(error, 'send'))

/**
 * The copy frozen by the approval this exact call consumed, or null when the
 * call has none and the send signs for itself. A body with pictures or document
 * links is never sent on an approval that froze no copy of it.
 */
export const approvedMailboxMail = async (context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>): Promise<SignedOutgoingMail | null> => {
  const proof = context.actorContext.approval
  if (!proof?.approvalId || !proof.approvalProof) return null
  const approval = await context.prisma.approvalRequest.findFirst({ where: {
    id: proof.approvalId, continuationToken: proof.approvalProof,
    organizationId: context.channel.organizationId, agentId: context.agentId,
    toolName: 'mailbox_send', argsHash: hashJsonValue(args), proofConsumedAt: { not: null },
  }, select: { resumeState: true } })
  const frozen = FrozenMailboxSignedBodySchema.safeParse(
    (approval?.resumeState as { signedMail?: unknown } | null)?.signedMail)
  if (frozen.success) return frozen.data
  if (typeof args.text === 'string' && hasEmailBodyMedia(args.text)) {
    throw new Error('Not sent. The approved email changed. Ask the person to review it again.')
  }
  return null
}
