import type { Prisma } from '@prisma/client'
import { agentInSelectedTeamWhere } from '@nessie/db'

/**
 * "Members may start a chat" (docs/standards/agent-ownership.md → "Members
 * may start a chat"): one stored fact on an ordinary team agent,
 * `Agent.membersMayStartChat`, that lets every member of its team see it and
 * start their own one-to-one conversation with it — that and nothing else.
 *
 * Two forms of one rule, kept side by side so they cannot drift:
 *
 * - `startsMemberChat`, over a loaded row: what `isDmAddressableAgent` asks,
 *   so `AgentRecord.dmAddressable` tells every address book.
 * - `memberChatAgentWhere`, the Prisma twin: the arm the agent list's
 *   entitlement adds (`buildAgentEntitlementWhere`), and what the conversation
 *   route's member branch looks the agent up with.
 *
 * The fact means something only on a top-level, team-visible, ordinary shared
 * agent of the selected team. A private agent stays its owner's, a system
 * agent and the Personal Assistant keep their own home, a spawned helper is
 * reached through its parent, and an external product agent's conversation
 * belongs to its integration, so for each of them a stored `true` is inert.
 */
type MemberChatRow = {
  agentKind: string
  executionMode?: string | null
  membersMayStartChat?: boolean
  parentAgentId: string | null
  surfacePolicy?: string
  systemManaged: boolean
  visibility: 'private' | 'team'
}

export const startsMemberChat = (agent: MemberChatRow): boolean =>
  agent.membersMayStartChat === true
  && !agent.systemManaged
  && agent.visibility === 'team'
  && agent.parentAgentId === null
  && agent.agentKind === 'shared'
  && agent.surfacePolicy !== 'dm_only'
  && agent.executionMode !== 'external_mcp'

export const memberChatAgentWhere = (teamId: string): Prisma.AgentWhereInput => ({
  agentKind: 'shared',
  deletedAt: null,
  executionMode: { not: 'external_mcp' },
  membersMayStartChat: true,
  parentAgentId: null,
  surfacePolicy: 'shared',
  systemManaged: false,
  visibility: 'team',
  AND: [agentInSelectedTeamWhere(teamId)],
})
