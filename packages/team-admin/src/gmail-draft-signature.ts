import type { PrismaClient } from '@prisma/client'
import { htmlToText } from '@nessie/agent-mail'
import type { OutboundMessage } from '@nessie/comms-google'
import { signOutgoingMail } from './email-signature.js'
import { richMailBody, signRichMail } from './rich-mail-body.js'
import type { SignaturePersonName } from './signature-person-name.js'

/** A rich message as the two parts Gmail is given; a plain one is untouched. */
export const normalizeGmailDraftMessage = (
  message: OutboundMessage & { format?: 'plain' | 'rich' },
): OutboundMessage => {
  const { format, ...plain } = message
  if (format !== 'rich') return plain
  const rich = richMailBody(plain.html ?? plain.body)
  return { ...plain, html: rich.html,
    body: plain.html !== undefined && plain.body ? htmlToText(plain.body) : rich.text }
}

/** Who a new Gmail draft is signed as: the person composing it, or an agent drafting in their account. */
export type GmailDraftSignatureAuthor =
  | { kind: 'person'; include?: boolean }
  | { kind: 'agent'; agentId: string }

/**
 * The company signature belongs in the draft itself, written when the draft
 * is created: what the person reviews in Gmail is what the draft fingerprint
 * covers and what dispatch sends. Dispatch never adds it again.
 *
 * A plain draft takes only the plain-text signature, because an HTML part would
 * make it a rich one. A rich draft takes the HTML signature, or its text when
 * the signature has pictures a draft cannot load.
 */
export const signGmailDraftMessage = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; connectionId: string;
    author?: GmailDraftSignatureAuthor; personName?: SignaturePersonName; message: OutboundMessage & { format?: 'plain' | 'rich' } },
): Promise<OutboundMessage> => {
  const message = normalizeGmailDraftMessage(input.message)
  const connection = await prisma.commsConnection.findFirst({ where: { id: input.connectionId,
    organizationId: input.organizationId }, select: { externalUserId: true, teamId: true } })
  if (!connection) return message
  const author = input.author ?? { kind: 'person' }
  if (input.message.format === 'rich') {
    const rich = await signRichMail(prisma, { organizationId: input.organizationId, teamId: connection.teamId,
      kind: 'comms', mailboxId: input.connectionId, address: connection.externalUserId, body: message.html ?? '',
      author: author.kind === 'agent' ? author : { kind: 'person', userId: input.userId, include: author.include },
      personName: input.personName, inlinePictures: false })
    return { ...message, body: rich.text, html: rich.html }
  }
  const signed = await signOutgoingMail(prisma, { organizationId: input.organizationId, teamId: connection.teamId, kind: 'comms',
    mailboxId: input.connectionId, address: connection.externalUserId, body: message.body,
    author: author.kind === 'agent' ? author : { kind: 'person', userId: input.userId, include: author.include },
    personName: input.personName,
    // A Gmail draft is plain text both ways, so what was typed is what goes.
    format: 'plain', mediaAuthority: 'refuse' })
  return { ...message, body: signed.text }
}
