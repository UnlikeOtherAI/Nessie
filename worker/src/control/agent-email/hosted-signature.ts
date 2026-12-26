import type { PrismaClient } from '@prisma/client'
import type { EmailMediaAuthority } from '@nessie/team-admin/email-media'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { signOutgoingMail, type SignaturePersonName, type SignedOutgoingMail } from '@nessie/team-admin'

/**
 * The company signature for a hosted agent mailbox's send, appended where the
 * draft is frozen — before approval — so the approver reads, and the argument
 * hash covers, the exact bytes the queued row and every retry carry
 * (docs/standards/email-signatures.md).
 */
export const signHostedEmailDraft = (
  prisma: PrismaClient,
  input: { organizationId: string; agentId: string; mailbox: { id: string; address: string;
    displayName: string | null }; text: string; teamId?: string | null; mediaAuthority: EmailMediaAuthority;
    documentLinks?: Pick<EmailDocumentLinks, 'findActive'>; personName?: SignaturePersonName },
): Promise<SignedOutgoingMail> => signOutgoingMail(prisma, {
  organizationId: input.organizationId, kind: 'agent', mailboxId: input.mailbox.id, address: input.mailbox.address,
  author: { kind: 'agent', agentId: input.agentId, displayName: input.mailbox.displayName ?? undefined },
  body: input.text, teamId: input.teamId, mediaAuthority: input.mediaAuthority, documentLinks: input.documentLinks,
  personName: input.personName,
})
