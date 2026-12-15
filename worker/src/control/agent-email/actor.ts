import { randomUUID } from 'node:crypto'
import { teamOrOrganizationScope } from '@nessie/db'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseTaskId,
  parseTeamId,
  parseUserId,
  parseThreadId,
  type AuthorizedActionContext,
  type WsScope,
  type MessageEmbedOrigin,
} from '@nessie/schemas'

/**
 * The actor an inbound email run acts as.
 *
 * Deliberately a **service** actor with no user id. The sender is a stranger
 * outside the team: their address must never become local authority, and
 * minting a synthetic user for them would put an unaccountable principal in the
 * audit trail and the ledger. Everything the run may do it may do because the
 * *agent* is entitled to it, never because the email asked.
 */
export const buildInboundEmailActorContext = (input: {
  agentId: string
  channelId: string
  organizationId: string
  threadId: string
  taskId?: string
  teamId?: string | null
  principalUserId?: string | null
  authorizerUserId?: string | null
  origin?: MessageEmbedOrigin | null
}): AuthorizedActionContext => ({
  actionContext: {
    agentId: parseAgentId(input.agentId),
    channelId: parseChannelId(input.channelId),
    correlationId: undefined,
    ...(input.origin ? { effectiveUserId: parseUserId(input.origin.userId), uoaIdentity: input.origin.uoaIdentity }
      : input.authorizerUserId || input.principalUserId
        ? { effectiveUserId: parseUserId(input.authorizerUserId ?? input.principalUserId ?? '') } : {}),
    purpose: 'agent-email.inbound',
    requestId: randomUUID(),
    ...(input.taskId ? { taskId: parseTaskId(input.taskId) } : {}),
    threadId: parseThreadId(input.threadId),
  },
  actor: {
    actorId: input.agentId,
    actorType: 'service',
  },
  tenant: {
    organizationId: parseOrganizationId(input.organizationId),
    ...(input.teamId ? { teamId: parseTeamId(input.teamId) } : {}),
  },
})

/** The mailbox's room, its agent and the room's team — never the whole organisation. */
export const buildEmailScopes = (input: {
  agentId: string
  channelId: string
  organizationId: string
  teamId: string | null
}): WsScope[] => [
  teamOrOrganizationScope({ organizationId: input.organizationId, teamId: input.teamId }),
  { channelId: parseChannelId(input.channelId), kind: 'channel' },
  { agentId: parseAgentId(input.agentId), kind: 'agent' },
]
