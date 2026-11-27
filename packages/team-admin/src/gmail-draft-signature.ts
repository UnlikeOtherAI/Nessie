import type { PrismaClient } from '@prisma/client'
import type { OutboundMessage } from '@nessie/comms-google'
import { signOutgoingMail } from './email-signature.js'

/** Who a new Gmail draft is signed as: the person composing it, or an agent drafting in their account. */
export type GmailDraftSignatureAuthor =
  | { kind: 'person'; include?: boolean }
  | { kind: 'agent'; agentId: string }

/**
 * The company signature belongs in the draft itself, written when the draft
 * is created: what the person reviews in Gmail is what the draft fingerprint
 * covers and what dispatch sends. Dispatch never adds it again.
 *
 * Only the plain-text signature goes in: Nessie reads, edits and sends Gmail
 * drafts as plain text, and a draft with an HTML part is one it refuses to
 * send (`editable: false`), so an HTML signature would strand the draft.
 */
export const signGmailDraftMessage = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; connectionId: string;
    author?: GmailDraftSignatureAuthor; message: OutboundMessage },
): Promise<OutboundMessage> => {
  const connection = await prisma.commsConnection.findFirst({ where: { id: input.connectionId,
    organizationId: input.organizationId }, select: { externalUserId: true, teamId: true } })
  if (!connection) return input.message
  const author = input.author ?? { kind: 'person' }
  const signed = await signOutgoingMail(prisma, { organizationId: input.organizationId, teamId: connection.teamId, kind: 'comms',
    mailboxId: input.connectionId, address: connection.externalUserId, body: input.message.body,
    author: author.kind === 'agent' ? author : { kind: 'person', userId: input.userId, include: author.include },
    // A Gmail draft is plain text both ways, so what was typed is what goes.
    format: 'plain', mediaAuthority: 'refuse' })
  return { ...input.message, body: signed.text }
}
