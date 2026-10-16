import type { Prisma } from '@prisma/client'
import {
  buildAgentVisibilityWhere,
  mailboxReadableWhere,
  channelInTeamWhere,
  type AgentVisibilityScope,
} from '@nessie/db'
import type {
  AgentAvatarBackgroundColor,
  AgentEffort,
  AgentOwner,
  AgentOwnerState,
  AgentRecord,
  AgentDirectoryRecord,
  AgentRunLimits,
  VoiceName,
} from '@nessie/schemas'
import {
  AgentAvatarBackgroundColorSchema,
  AgentRunLimitsSchema,
  parseAgentId,
  parseTeamId,
  parseChannelId,
  parseRunId,
  VoiceNameSchema,
} from '@nessie/schemas'
import {
  BROWSER_OPEN_TOOL_ID,
  agentHoldsExplicitBuiltin,
  redactExplicitToolPolicyProvenance,
} from '@nessie/runtime'

import { getGlobalAgentBlueprint } from './global-agent-blueprints.js'

const PERSONAL_ASSISTANT_AGENT_KIND = 'personal_assistant' as const

export type { AgentVisibilityScope } from '@nessie/db'
// For the packages that compose the channel predicate without depending on
// `@nessie/db` themselves.
export { agentWorkingInTeamWhere, channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'

/**
 * Whose channel reach a read is. `teamId` is the selected team and is asked
 * first: `includeAllOrgChannels` (an organisation owner or admin) means every
 * channel of that team, never another team's.
 */
export type ChannelReachScope = Pick<AgentVisibilityScope, 'includeAllOrgChannels' | 'organizationId' | 'userId'> & {
  teamId: string
  isOrganizationAdmin?: boolean
  uoaMembershipVerified?: boolean
}

export const buildAccessibleChannelWhere = (
  visibility: ChannelReachScope,
): Prisma.ChannelWhereInput => ({
  organizationId: visibility.organizationId,
  // Soft-deleted channels are hidden from every thread and agent read built on
  // this fragment (`findThreadForUser`, the agent conversation list).
  deletedAt: null,
  // Integrated chats are opened through their owning resource's live access
  // resolver; stale participation must never widen their audience.
  dashboardId: null,
  // A dedicated operations room is readable only with its mailbox, including
  // for channel administrators. A reused personal home keeps its normal gate.
  AND: [channelInTeamWhere(visibility.teamId), { OR: [
    { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
  ] }, { OR: [
    { systemChannelType: null },
    { systemChannelType: { not: 'agent_email' } },
    { agentMailbox: { is: mailboxReadableWhere({ ...visibility,
      isOrganizationAdmin: visibility.isOrganizationAdmin ?? visibility.includeAllOrgChannels }) } },
  ] }],
  ...(visibility.includeAllOrgChannels
    ? {}
    : {
        OR: [
          // DMs and system rooms remain participant-only even if their stored
          // visibility is public. Only ordinary channels are browsable.
          { type: 'standard', systemChannelType: null, visibility: 'public' },
          { members: { some: { userId: visibility.userId } } },
          { systemChannelType: 'agent_email', agentMailbox: { is: mailboxReadableWhere({ ...visibility,
            isOrganizationAdmin: visibility.isOrganizationAdmin ?? visibility.includeAllOrgChannels }) } },
        ],
      }),
})

export const buildAccessibleThreadWhere = (
  visibility: ChannelReachScope,
): Prisma.ThreadWhereInput => ({
  channel: buildAccessibleChannelWhere(visibility),
  AND: [{ OR: [
    { emailConversation: { is: null } },
    { emailConversation: { is: { mailbox: { is: mailboxReadableWhere({ ...visibility,
      isOrganizationAdmin: visibility.isOrganizationAdmin ?? visibility.includeAllOrgChannels }) } } } },
  ] }],
})

/**
 * Agent projections carry data learned in a conversation. A private or
 * protected source channel therefore needs the reader's live ChannelMember
 * row, even when this person is an organization owner or owns the agent.
 *
 * This is deliberately narrower than ordinary channel administration: only
 * disclosure-bearing agent reads turn off the owner-wide channel shortcut.
 */
export const buildDisclosureReadableThreadWhere = (
  visibility?: AgentVisibilityScope & { teamId: string },
): Prisma.ThreadWhereInput =>
  visibility
    ? buildAccessibleThreadWhere({ ...visibility, includeAllOrgChannels: false,
      isOrganizationAdmin: visibility.includeAllOrgChannels })
    : {}

export { buildAgentVisibilityWhere }

export const isSystemManagedAgent = (agent: {
  agentKind: string
  systemManaged: boolean
}): boolean =>
  agent.systemManaged || agent.agentKind === PERSONAL_ASSISTANT_AGENT_KIND

const EXTERNAL_MCP_EXECUTION_MODE = 'external_mcp' as const

/**
 * May the ordinary channel-binding path place this agent in a channel?
 *
 * `systemManaged` is deliberately NOT the answer. An app-provided *shared*
 * agent — the Agent Designer, the Librarian — is exactly a colleague the
 * team should be able to put in a room, and "available to everyone,
 * placeable nowhere" is the unreachable-capability defect Rule zero names. What
 * such an agent may *do* once it is there is decided elsewhere and stays
 * narrow: identity-delegated tools (`agent_create`, `agent_update`, …) are gated
 * on the agent's own home DM by `resolveIdentityDelegatedToolIds`, so in a
 * shared channel a global agent advises and nothing more.
 *
 * Two agents are refused, each for its own reason:
 *
 * - The **Personal Assistant** has its own presence path
 *   (`POST /api/channels/:channelId/personal-assistant`), which writes a
 *   per-user `AgentBinding.principalUserId` row under its own partial unique.
 *   A plain binding would be a second, principal-less presence for an agent
 *   every one of whose runs resolves an owner — the two cannot be one act.
 * - An **external-agent product** agent (`executionMode = external_mcp`)
 *   proxies every turn to a *per-user* product instance whose transport and DM
 *   key are provisioned by the integration. A shared room has no such user, and
 *   the integration owns that channel's lifecycle.
 *
 * The system-*channel* refusal is separate and unconditional (see
 * `bindAgentToChannel`): no second agent joins any single-agent system DM.
 */
export const isChannelBindableAgent = (agent: {
  agentKind: string
  executionMode?: string | null
}): boolean =>
  agent.agentKind !== PERSONAL_ASSISTANT_AGENT_KIND
  && agent.executionMode !== EXTERNAL_MCP_EXECUTION_MODE

/**
 * A system agent somebody can *address*: the Personal Assistant, and every
 * global agent whose blueprint homes it in a per-person DM.
 *
 * Such an agent is never bound into a new conversation — `bindAgentToChannel`
 * refuses every `systemManaged` agent and every system channel by design.
 * It already owns one channel per person, so addressing it resolves to that
 * home DM. This one predicate decides it for the server (the branch in
 * `POST /api/channels/conversations`) and, through `dmAddressable` on the
 * record, for every client's address book — so a picker offers exactly what
 * the route will accept, and neither side hand-names a slug.
 */
export const isDmAddressableSystemAgent = (agent: {
  agentKind: string
  systemManaged: boolean
  systemSlug?: string | null
}): boolean => {
  if (!isSystemManagedAgent(agent)) return false
  if (agent.agentKind === PERSONAL_ASSISTANT_AGENT_KIND) return true
  return getGlobalAgentBlueprint(agent.systemSlug)?.home === 'per_user_dm'
}

/**
 * Whether addressing this agent opens a home DM it already has, which is what
 * `AgentRecord.dmAddressable` tells every address book: a DM-homed system
 * agent, or a top-level private agent, whose owner-only home was provisioned
 * with it. Only its live owner can see a private agent, and only its owner
 * resolves it (`resolvePrivateAgentConversation` in the API), so the picker and
 * the route give the same answer without either one naming the viewer. A
 * spawned child inherits `private` but never had a home, so it is not one.
 */
export const isDmAddressableAgent = (agent: {
  agentKind: string
  parentAgentId: string | null
  systemManaged: boolean
  systemSlug?: string | null
  visibility: 'private' | 'team'
}): boolean =>
  isDmAddressableSystemAgent(agent)
  || (!agent.systemManaged && agent.visibility === 'private' && agent.parentAgentId === null)

/**
 * A stored `ownerUserId` names a membership row that exists — the composite
 * foreign key guarantees that much — but not one that is still entitled:
 * deactivated memberships are retained deliberately for audit history. So the
 * steward is resolved from the live row on every read, the same way
 * `resolveDisclosureViewer` refuses to trust retained channel/team rows.
 */
export const AGENT_OWNER_MEMBERSHIP_SELECT = {
  select: {
    deactivatedAt: true,
    userId: true,
    user: { select: { avatarAttachmentId: true, displayName: true } },
  },
} as const

type AgentOwnerMembershipRow = {
  deactivatedAt: Date | null
  userId: string
  user?: { avatarAttachmentId?: string | null; displayName?: string | null } | null
} | null

export const resolveAgentOwner = (
  ownerUserId: string | null | undefined,
  membership: AgentOwnerMembershipRow | undefined,
): AgentOwner | null => {
  if (!ownerUserId) return null
  // The pointer is set but no membership row came back — either the caller did
  // not include it or the row is unreachable. Say `unknown` rather than
  // inventing a lifecycle claim.
  const ownerState: AgentOwnerState = membership
    ? (membership.deactivatedAt === null ? 'active' : 'deactivated')
    : 'unknown'
  return {
    userId: ownerUserId,
    ownerState,
    ...(membership?.user?.displayName ? { displayName: membership.user.displayName } : {}),
    ...(membership?.user?.avatarAttachmentId
      ? { avatarAttachmentId: membership.user.avatarAttachmentId }
      : {}),
  }
}

const toTimestamp = (value: Date | null | undefined): string | undefined =>
  value ? value.toISOString() : undefined

const toToolPolicyRecord = (
  value: unknown,
): Record<string, boolean> | undefined => {
  const policy = redactExplicitToolPolicyProvenance(value)
  return Object.keys(policy).length > 0 ? policy : undefined
}

const readAgentAvatarBackgroundColor = (
  value: string | null | undefined,
): AgentAvatarBackgroundColor | undefined => {
  const parsed = AgentAvatarBackgroundColorSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/**
 * Read the stored `Agent.voiceName` back through the curated voice list.
 *
 * The column is plain text because the set of voices is Google's, so a stored
 * value can stop being one. An unrecognised name reads as no choice at all.
 */
export const readAgentVoiceName = (value: string | null | undefined): VoiceName | null => {
  const parsed = VoiceNameSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * Read the stored `Agent.runLimits` JSON back through the shared schema. A row
 * written before the column existed (or hand-edited into a shape the contract
 * no longer accepts) reads as "no explicit limits" rather than leaking an
 * unvalidated blob into API responses.
 */
export const readAgentRunLimits = (value: unknown): AgentRunLimits | null => {
  if (value === null || value === undefined) return null
  const parsed = AgentRunLimitsSchema.safeParse(value)
  if (!parsed.success || Object.keys(parsed.data).length === 0) return null
  return parsed.data
}

type AgentRecordSource = {
  teamId?: string | null
  bindings: Array<{ channelId: string }>
  createdAt: Date
  id: string
  avatarAttachmentId: string | null
  avatarBackgroundColor?: string | null
  messages?: Array<{ createdAt: Date }>
  name: string
  ownerUserId?: string | null
  ownerMembership?: AgentOwnerMembershipRow
  parentAgentId: string | null
  role: string
  runs?: Array<{
    createdAt: Date
    id: string
    status:
      | 'cancelled'
      | 'completed'
      | 'failed'
      | 'pending'
      | 'running'
      | 'waiting_approval'
      | 'waiting_input'
    toolCalls: Array<{ endedAt: Date | null; startedAt: Date; toolName: string }>
  }>
  provider: string | null
  model: string | null
  modelSubscriptionId: string | null
  localInferenceBindingId?: string | null
  effort: AgentEffort
  agentKind: 'personal_assistant' | 'shared'
  systemManaged: boolean
  systemSlug?: string | null
  visibility: 'private' | 'team'
  homeChannelId?: string
  surfacePolicy: 'dm_only' | 'shared'
  delegationMode: 'act_as_requesting_user' | 'none'
  status:
    | 'error'
    | 'executing'
    | 'idle'
    | 'offline'
    | 'thinking'
    | 'waiting_approval'
    | 'waiting_input'
  systemPrompt: string | null
  contextStrategy?: string
  runLimits?: unknown
  defaultRunCreditCap?: { toString(): string } | null
  todosEnabled: boolean
  voiceName?: string | null
  speakingStyle?: string | null
  toolPolicy?: unknown
  updatedAt: Date
}

type AgentDirectorySource = Omit<AgentRecordSource,
  'systemPrompt' | 'speakingStyle' | 'voiceName' | 'runLimits'
  | 'defaultRunCreditCap' | 'effort' | 'contextStrategy'>

/** The same display/placement facts on full records and the shell directory. */
export const mapAgentDirectoryRecord = (agent: AgentDirectorySource): AgentDirectoryRecord => {
  const latestRun = agent.runs?.[0]
  const latestToolCall = latestRun?.toolCalls[0]
  const latestMessage = agent.messages?.[0]
  const isActiveRun =
    latestRun !== undefined
    && latestRun.status !== 'completed'
    && latestRun.status !== 'failed'
    && latestRun.status !== 'cancelled'
  const lastActivityAt =
    latestToolCall?.startedAt
    ?? latestMessage?.createdAt
    ?? latestRun?.createdAt
    ?? agent.updatedAt

  const owner = resolveAgentOwner(agent.ownerUserId, agent.ownerMembership)

  const identity = {
    id: parseAgentId(agent.id),
    name: agent.name,
    role: agent.role,
    ownerUserId: agent.ownerUserId ?? null,
    owner,
    agentKind: agent.agentKind,
    systemSlug: agent.systemSlug ?? null,
    // Present only when true, so an ordinary agent's payload is unchanged.
    ...(isDmAddressableAgent(agent) ? { dmAddressable: true } : {}),
    visibility: agent.visibility,
    ...(agent.homeChannelId ? { homeChannelId: parseChannelId(agent.homeChannelId) } : {}),
    surfacePolicy: agent.surfacePolicy,
    delegationMode: agent.delegationMode,
    parentAgentId: agent.parentAgentId
      ? parseAgentId(agent.parentAgentId)
      : undefined,
    provider: agent.provider ?? undefined,
    model: agent.model ?? undefined,
    teamId: agent.teamId ? parseTeamId(agent.teamId) : undefined,
    modelSubscriptionId: agent.modelSubscriptionId ?? undefined,
    localInferenceBindingId: agent.localInferenceBindingId ?? undefined,
    todosEnabled: agent.todosEnabled,
    browserEnabled: agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID),
    avatarAttachmentId: agent.avatarAttachmentId ?? undefined,
    avatarBackgroundColor: readAgentAvatarBackgroundColor(agent.avatarBackgroundColor),
    createdAt: agent.createdAt.toISOString(),
    channelIds: agent.bindings.map((binding) =>
      parseChannelId(binding.channelId)),
  }
  if (agent.systemManaged) return { ...identity, systemManaged: true }
  return {
    ...identity,
    systemManaged: false,
    status: agent.status,
    currentRunId: isActiveRun ? parseRunId(latestRun.id) : undefined,
    currentToolName: isActiveRun && latestToolCall?.endedAt === null ? latestToolCall.toolName : undefined,
    currentToolStartedAt: isActiveRun && latestToolCall?.endedAt === null
      ? toTimestamp(latestToolCall.startedAt) : undefined,
    lastActivityAt: lastActivityAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
  }
}

/** Owning configuration reads extend the compact facts with actual stored configuration. */
export const mapAgentRecord = (agent: AgentRecordSource): AgentRecord => ({
  ...mapAgentDirectoryRecord(agent),
  systemPrompt: agent.systemPrompt ?? undefined,
  effort: agent.effort,
  contextStrategy: agent.systemManaged || agent.contextStrategy !== 'agent_managed' ? 'standard' : 'agent_managed',
  defaultRunCreditCap: agent.defaultRunCreditCap?.toString() ?? null,
  voiceName: readAgentVoiceName(agent.voiceName),
  speakingStyle: agent.speakingStyle?.trim() ? agent.speakingStyle : null,
  toolPolicy: toToolPolicyRecord(agent.toolPolicy),
})
