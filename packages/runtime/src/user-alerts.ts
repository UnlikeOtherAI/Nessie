import type { Prisma, PrismaClient } from '@prisma/client'
import { requireAdmittedTeamScope, TeamScopeError, type NotificationIntentPreparation } from '@nessie/db'

import { prepareOriginalNotificationIntents } from './notification-intents.js'

import { readCurrentTeamDirectory } from './team-directory.js'

// ─── mention resolution ──────────────────────────────────────────────────────
// Shared by the api (human-authored messages) and the worker (agent-authored
// messages) so @mention resolution is identical on every create path.

export type MessageMentions = {
  userIds: string[]
  agentIds: string[]
  broadcast: 'here' | 'channel' | 'everyone' | null
}

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Matches a @name token, allowing the name itself to contain spaces (members
// and agents can have multi-word display names). Same boundary rule the agent
// orchestrator uses, so resolution is identical on both sides.
const mentionMatches = (content: string, name: string): boolean => {
  if (!name) return false
  const re = new RegExp(`@${escapeRegExp(name)}(?:\\s|$|[^\\w])`, 'i')
  return re.test(content)
}

export const resolveMessageMentions = (
  content: string,
  input: { members: Array<{ userId: string; displayName: string }> },
): MessageMentions => {
  const userIds: string[] = []
  let broadcast: MessageMentions['broadcast'] = null

  if (content.includes('@')) {
    for (const member of input.members) {
      if (mentionMatches(content, member.displayName)) {
        userIds.push(member.userId)
      }
    }
    // Literal broadcast tokens. `@everyone` wins over `@channel` over `@here`
    // if multiple are present, mirroring Slack's escalation order.
    if (/@everyone(?:\s|$|[^\w])/i.test(content)) {
      broadcast = 'everyone'
    } else if (/@channel(?:\s|$|[^\w])/i.test(content)) {
      broadcast = 'channel'
    } else if (/@here(?:\s|$|[^\w])/i.test(content)) {
      broadcast = 'here'
    }
  }

  return { userIds: [...new Set(userIds)], agentIds: [], broadcast }
}

// ─── mention audience ────────────────────────────────────────────────────────
// Who an @name in a channel can address. A channel member always can. In an
// *open* channel — public, not a DM, not a system conversation — every active
// member of the admitted team can read the room and is
// addressable too. In a private or protected channel a non-member is not: the
// author is asked to invite them before sending (the admin composer), and a
// send without inviting must not hand them an alert, a push, or a snippet.
// Identity and membership come from the live exact-team directory.

export type MentionAudienceChannel = {
  organizationId: string
  teamId?: string | null
  systemChannelType?: string | null
  type?: string | null
  visibility?: string | null
}

export type MentionCandidate = { userId: string; displayName: string }

export const isOpenMentionChannel = (channel: MentionAudienceChannel): boolean =>
  channel.visibility === 'public' && channel.type !== 'dm' && !channel.systemChannelType

/**
 * The active exact-team members an open channel adds to its mention
 * candidates; nobody for any other channel, whose candidates stay its members.
 */
export const listOpenChannelMentionCandidates = async (
  _prisma: Pick<PrismaClient, 'organizationMember'>,
  channel: MentionAudienceChannel,
): Promise<MentionCandidate[]> => {
  if (!isOpenMentionChannel(channel)) return []
  const scope = requireAdmittedTeamScope()
  if (channel.organizationId !== scope.organizationId || channel.teamId !== scope.teamId) return []
  return (await readCurrentTeamDirectory()).map(({ userId, displayName }) => ({ userId, displayName }))
}

export const mergeMentionCandidates = (
  ...lists: MentionCandidate[][]
): MentionCandidate[] => [
  ...new Map(lists.flat().map((candidate) => [candidate.userId, candidate])).values(),
]

export const mentionedAgentIdsFromContent = (
  content: string,
  agents: Array<{ id: string; name: string }>,
): string[] => {
  if (!content.includes('@')) return []
  const ids = agents.filter((a) => mentionMatches(content, a.name)).map((a) => a.id)
  return [...new Set(ids)]
}

// Notification metadata is prepared in the actual owning parent transaction.
// Only the original registered recipient consumer materializes a private alert.
export type MentionUserAlertInput = {
  organizationId: string
  messageId: string
  threadId: string
  channelId: string
  actorUserId?: string | null
  actorAgentId?: string | null
  mentionedUserIds: string[]
  /** Attribution only; native uniqueness comes from the actual parent revision. */
  eventKey?: string
}

/** Prepared and unavailable IDs do not authorize alert.created fanout. */
export const createMentionUserAlerts = async (
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: MentionUserAlertInput,
): Promise<NotificationIntentPreparation> => {
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== input.organizationId) throw new TeamScopeError()
  return prepareOriginalNotificationIntents(tx, { kind: 'mention', messageId: input.messageId,
    recipientUserIds: [...new Set(input.mentionedUserIds)].filter((id) => id !== input.actorUserId),
  })
}

export type ApprovalUserAlertInput = {
  approvalId: string
  organizationId: string
  /** Fresh same-Team candidates; actual parent entitlement and role remain native gates. */
  recipientUserIds: readonly string[]
}

/** Role candidates are resolved before the approval transaction, never from local SSO mirrors. */
export const createApprovalUserAlerts = async (
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: ApprovalUserAlertInput,
): Promise<NotificationIntentPreparation> => {
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== input.organizationId) throw new TeamScopeError()
  const ids = [...new Set(input.recipientUserIds)]
  const prepared: string[] = [], unavailable: string[] = []
  for (let index = 0; index < ids.length; index += 100) {
    const result = await prepareOriginalNotificationIntents(tx, { kind: 'approval_requested',
      approvalId: input.approvalId, recipientUserIds: ids.slice(index, index + 100),
    })
    prepared.push(...result.preparedRecipientUserIds)
    unavailable.push(...result.unavailableRecipientUserIds)
  }
  return Object.freeze({ preparedRecipientUserIds: Object.freeze(prepared),
    unavailableRecipientUserIds: Object.freeze(unavailable) })
}
