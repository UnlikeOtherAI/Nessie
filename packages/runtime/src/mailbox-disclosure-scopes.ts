import { mailboxReadableWhere } from '@nessie/db'
import { isAdminRole } from '@nessie/schemas'
import type { BasisScopeRow } from './disclosure-predicate.js'
import type { DisclosureAccessPrisma } from './disclosure-viewer.js'
import type { LiveEntitlements } from './uoa-live-entitlements.js'

export type MailboxDisclosureAudience = { id: string; agentMailbox: { id: string;
  conversations: Array<{ id: string }> } | null }

export const projectMailboxDisclosureScopes = (channels: readonly MailboxDisclosureAudience[]): BasisScopeRow[] =>
  channels.flatMap(channel => channel.agentMailbox ? [
    { scopeType: 'channel', scopeId: channel.id },
    { scopeType: 'email', scopeId: channel.agentMailbox.id },
    ...channel.agentMailbox.conversations.map(conversation => ({
      scopeType: 'email_conversation', scopeId: conversation.id,
    })),
  ] : [])

/** Resolve only the mailbox audiences the current material actually requires. */
export const resolveMailboxDisclosureScopes = async (
  prisma: DisclosureAccessPrisma,
  input: { organizationId: string; userId: string; teamId: string; entitlements: LiveEntitlements;
    requiredScopes: readonly BasisScopeRow[] },
): Promise<BasisScopeRow[]> => {
  const mailboxIds = input.requiredScopes.filter((s) => s.scopeType === 'email').map((s) => s.scopeId)
  const conversationIds = input.requiredScopes.filter((s) => s.scopeType === 'email_conversation').map((s) => s.scopeId)
  const channelIds = input.requiredScopes.filter((s) => s.scopeType === 'channel').map((s) => s.scopeId)
  if (!mailboxIds.length && !conversationIds.length && !channelIds.length) return []
  const member = input.entitlements.kind === 'local' ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { role: true },
  }) : null
  const isOrganizationAdmin = isAdminRole(input.entitlements.kind === 'uoa'
    ? input.entitlements.organizationRole : member?.role)
  const channels = await prisma.channel.findMany({
    where: { organizationId: input.organizationId, agentMailbox: {
      OR: [
        { id: { in: mailboxIds } },
        { conversations: { some: { id: { in: conversationIds } } } },
        { channelId: { in: channelIds } },
      ],
      // Keep the resource filter conjunctive with the mailbox audience.
      AND: [mailboxReadableWhere({ ...input, isOrganizationAdmin,
        uoaMembershipVerified: input.entitlements.kind === 'uoa' })],
    } },
    select: { id: true, agentMailbox: { select: { id: true,
      conversations: { where: { id: { in: conversationIds } }, select: { id: true } } } } },
  })
  return projectMailboxDisclosureScopes(channels)
}
