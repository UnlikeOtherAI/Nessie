import type { Prisma, PrismaClient } from '@prisma/client'
import {
  buildAgentVisibilityWhere,
  mailboxReadableWhere,
  channelInTeamWhere,
  teamScopeViewer,
  type AgentVisibilityScope,
} from '@nessie/db'
import type {
  AgentAvatarBackgroundColor,
  AgentEffort,
  AgentModelTier,
  AgentOwner,
  AgentOwnerState,
  AgentRecord,
  AgentRunLimits,
  StoredAgentThinking,
  VoiceName,
} from '@nessie/schemas'
import {
  AgentAvatarBackgroundColorSchema,
  AgentAvatarOriginSchema,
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

import { opensMemberConversations } from './agent-member-conversations.js'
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
  /**
   * Pre-resolved active agent-mailbox ids readable by this viewer in `teamId`.
   * Replaces deep nested `mailboxReadableWhere` subqueries (which each embed
   * `buildVisibleAgentWhere` twice) with a flat primary-key IN list, or omits
   * the mailbox branch completely when empty.
   */
  readableMailboxIds?: readonly string[]
  viewerIsGuest?: boolean
}

/**
 * The mailboxes whose mail a reader of this reach reads: the mailbox reader
 * rule, asked alike of a mail room and of a mail conversation.
 */
export const buildReadableMailboxWhere = (visibility: ChannelReachScope): Prisma.AgentMailboxWhereInput =>
  mailboxReadableWhere({ ...visibility,
    isOrganizationAdmin: visibility.isOrganizationAdmin ?? visibility.includeAllOrgChannels })

/**
 * Pre-resolve the active agent-mailbox ids readable by this viewer in `teamId`.
 * Returns `[]` in one indexed probe when the team has no active mailboxes, and
 * `undefined` when called with a partial Prisma mock lacking `agentMailbox`.
 */
export const resolveReadableMailboxIds = async (
  prisma: Pick<PrismaClient, 'agentMailbox'>,
  visibility: ChannelReachScope,
): Promise<string[] | undefined> => {
  if (typeof prisma.agentMailbox?.findFirst !== 'function' || typeof prisma.agentMailbox?.findMany !== 'function') {
    return undefined
  }
  const hasAny = await prisma.agentMailbox.findFirst({
    where: {
      organizationId: visibility.organizationId,
      teamId: visibility.teamId,
      retiredAt: null,
      deletedAt: null,
    },
    select: { id: true },
  })
  if (!hasAny) return []
  const rows = await prisma.agentMailbox.findMany({
    where: buildReadableMailboxWhere(visibility),
    select: { id: true },
  })
  return rows.map((row) => row.id)
}

export const buildAccessibleChannelWhere = (
  visibility: ChannelReachScope,
): Prisma.ChannelWhereInput => {
  const preResolvedMailboxes = visibility.readableMailboxIds
  const hasNoReadableMailboxes = preResolvedMailboxes !== undefined && preResolvedMailboxes.length === 0
  const agentMailboxFilter: Prisma.AgentMailboxWhereInput | undefined = hasNoReadableMailboxes
    ? undefined
    : preResolvedMailboxes !== undefined
      ? { id: { in: [...preResolvedMailboxes] } }
      : buildReadableMailboxWhere(visibility)

  return {
    organizationId: visibility.organizationId,
    // Soft-deleted channels are hidden from every thread and agent read built on
    // this fragment (`findThreadForUser`, the agent conversation list).
    deletedAt: null,
    // Integrated chats are opened through their owning resource's live access
    // resolver; stale participation must never widen their audience.
    dashboardId: null,
    // A dedicated operations room is readable only with its mailbox, including
    // for channel administrators. A reused personal home keeps its normal gate.
    AND: hasNoReadableMailboxes
      ? [
          channelInTeamWhere(visibility.teamId, teamScopeViewer(visibility.userId, visibility.viewerIsGuest)),
          { OR: [{ systemChannelType: null }, { systemChannelType: { notIn: ['client_channel', 'agent_email'] } }] },
        ]
      : [
          channelInTeamWhere(visibility.teamId, teamScopeViewer(visibility.userId, visibility.viewerIsGuest)),
          { OR: [{ systemChannelType: null }, { systemChannelType: { not: 'client_channel' } }] },
          { OR: [
            { systemChannelType: null },
            { systemChannelType: { not: 'agent_email' } },
            { agentMailbox: { is: agentMailboxFilter! } },
          ] },
        ],
    ...(visibility.includeAllOrgChannels
      ? {}
      : {
          OR: [
            // DMs and system rooms remain participant-only even if their stored
            // visibility is public. Only ordinary channels are browsable.
            { type: 'standard', systemChannelType: null, visibility: 'public' },
            { members: { some: { userId: visibility.userId } } },
            ...(hasNoReadableMailboxes ? [] : [{ systemChannelType: 'agent_email' as const }]),
          ],
        }),
  }
}

export const buildAccessibleThreadWhere = (
  visibility: ChannelReachScope,
): Prisma.ThreadWhereInput => {
  const preResolvedMailboxes = visibility.readableMailboxIds
  return {
    channel: buildAccessibleChannelWhere(visibility),
    AND: [
      preResolvedMailboxes !== undefined
        ? preResolvedMailboxes.length === 0
          ? { emailConversation: { is: null } }
          : { OR: [
              { emailConversation: { is: null } },
              { emailConversation: { is: { mailboxId: { in: [...preResolvedMailboxes] } } } },
            ] }
        : { OR: [
            { emailConversation: { is: null } },
            { emailConversation: { is: { mailbox: { is: buildReadableMailboxWhere(visibility) } } } },
          ] },
    ],
  }
}

/**
 * Agent projections carry data learned in a conversation. A private or
 * protected source channel therefore needs the reader's live ChannelMember
 * row, even when this person is an organization owner or owns the agent.
 *
 * This is deliberately narrower than ordinary channel administration: only
 * disclosure-bearing agent reads turn off the owner-wide channel shortcut.
 */
export const buildDisclosureReadableThreadWhere = (
  visibility?: AgentVisibilityScope & { teamId: string; readableMailboxIds?: readonly string[] },
): Prisma.ThreadWhereInput =>
  visibility
    ? buildAccessibleThreadWhere({ ...visibility, includeAllOrgChannels: false,
      isOrganizationAdmin: visibility.includeAllOrgChannels })
    : {}

export { buildAgentVisibilityWhere }

/**
 * The supervisors' arm (docs/standards/member-supervision.md): the rooms of
 * the selected team in which a supervised member talks with an agent — the
 * member is in the room and at least one agent is bound to it, whether the
 * room is the member's own conversation with that agent or a group. A room of
 * people only never matches, and neither does a mail or Clients activity
 * room, which is a record of an agent's correspondence rather than a
 * conversation with the member.
 *
 * It is the same team-first shape as `buildAccessibleChannelWhere` and is
 * checked after the selected team like every other arm, but it is never
 * OR-ed into that predicate: only the supervision routes ask it, after the
 * reader has been found to be one of the team's admins and the member to be
 * supervised in the team. So the ordinary conversation list, search, recall
 * and every write path never see these rooms, and the reader gains no
 * membership, presence or authority in them.
 */
export const buildSupervisedConversationChannelWhere = (input: {
  organizationId: string
  teamId: string
  memberUserId: string
}): Prisma.ChannelWhereInput => ({
  organizationId: input.organizationId,
  deletedAt: null,
  dashboardId: null,
  AND: [
    channelInTeamWhere(input.teamId, input.memberUserId),
    { OR: [{ systemChannelType: null }, { systemChannelType: { notIn: ['agent_email', 'client_channel'] } }] },
    { members: { some: { userId: input.memberUserId } } },
    { agentBindings: { some: {} } },
  ],
})

/**
 * The threads of those rooms the supervisors may read. A mail or customer
 * conversation thread is never one.
 */
export const buildSupervisedConversationThreadWhere = (input: {
  organizationId: string
  teamId: string
  memberUserId: string
}): Prisma.ThreadWhereInput => ({
  channel: buildSupervisedConversationChannelWhere(input),
  emailConversation: { is: null },
  commsConversation: { is: null },
  ...supervisorsMayReadThreadWhere,
})

/**
 * The safeguarding review's one clause (docs/standards/safeguarding-review.md):
 * no case withholds the conversation. A case withholds it from the moment it
 * opens until a reviewer releases it. Every supervisors' read — the list, a
 * conversation's messages, the memories, and what an alert opens — is built
 * on `buildSupervisedConversationThreadWhere`, so this withholds them all.
 */
export const supervisorsMayReadThreadWhere = {
  safeguardingCases: { none: { withheld: true } },
} as const satisfies Prisma.ThreadWhereInput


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
 *   (`POST /api/v1/messaging/channels/:channelId/personal-assistant`), which writes a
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
 * `POST /api/v1/messaging/channels/conversations`) and, through `dmAddressable` on the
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

/** Local membership is local-mode display only; bound owners use canonical response readers. */
export const agentOwnerPrincipalSelect = (organizationId: string) => ({
  select: { id: true, uoaSub: true, avatarAttachmentId: true, displayName: true,
    organizationMembers: { where: { organizationId, user: { uoaSub: null } },
      select: { deactivatedAt: true } } },
} as const)

type AgentOwnerPrincipalRow = { id: string; uoaSub: string | null; avatarAttachmentId: string | null;
  displayName: string | null; organizationMembers: Array<{ deactivatedAt: Date | null }> } | null

export const resolveAgentOwner = (
  ownerUserId: string | null | undefined, principal: AgentOwnerPrincipalRow | undefined,
): AgentOwner | null => {
  if (!ownerUserId) return null
  const local = principal?.id === ownerUserId && principal.uoaSub === null ? principal : null
  const membership = local?.organizationMembers[0]
  const ownerState: AgentOwnerState = membership
    ? (membership.deactivatedAt === null ? 'active' : 'deactivated') : 'unknown'
  return { userId: ownerUserId, ownerState,
    ...(local?.displayName ? { displayName: local.displayName } : {}),
    ...(local?.avatarAttachmentId ? { avatarAttachmentId: local.avatarAttachmentId } : {}) }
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

export const mapAgentRecord = (agent: {
  teamId?: string | null
  bindings: Array<{ channelId: string }>
  createdAt: Date
  id: string
  avatarAttachmentId: string | null
  avatarBackgroundColor?: string | null
  avatarOrigin?: string | null
  messages?: Array<{ createdAt: Date }>
  name: string
  ownerUserId?: string | null
  ownerPrincipal?: AgentOwnerPrincipalRow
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
  /** Present on a full agent row; a narrower select that omits it leaves the record without one. */
  modelTier?: AgentModelTier
  /** Present on a full agent row: Thinking on the level, null for Standard. */
  thinking?: StoredAgentThinking
  modelHealthReason?: string | null
  effort: AgentEffort
  agentKind: 'personal_assistant' | 'shared'
  systemManaged: boolean
  recruitKey?: string | null
  systemSlug?: string | null
  visibility: 'private' | 'team'
  /** Present on a full agent row; a narrower select that omits it leaves the record without it. */
  memberConversations?: boolean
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
}): AgentRecord => {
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

  const owner = resolveAgentOwner(agent.ownerUserId, agent.ownerPrincipal)

  return {
    id: parseAgentId(agent.id),
    name: agent.name,
    role: agent.role,
    status: agent.status,
    ownerUserId: agent.ownerUserId ?? null,
    owner,
    agentKind: agent.agentKind,
    systemManaged: agent.systemManaged,
    ...(agent.recruitKey ? { recruitKey: agent.recruitKey } : {}),
    systemSlug: agent.systemSlug ?? null,
    // Present only when true, so an ordinary agent's payload is unchanged.
    ...(isDmAddressableAgent(agent) ? { dmAddressable: true } : {}),
    ...(opensMemberConversations(agent) ? { memberConversations: true } : {}),
    visibility: agent.visibility,
    ...(agent.homeChannelId ? { homeChannelId: parseChannelId(agent.homeChannelId) } : {}),
    surfacePolicy: agent.surfacePolicy,
    delegationMode: agent.delegationMode,
    currentRunId: isActiveRun ? parseRunId(latestRun.id) : undefined,
    currentToolName:
      isActiveRun && latestToolCall?.endedAt === null
        ? latestToolCall.toolName
        : undefined,
    currentToolStartedAt:
      isActiveRun && latestToolCall?.endedAt === null
        ? toTimestamp(latestToolCall.startedAt)
        : undefined,
    lastActivityAt: lastActivityAt.toISOString(),
    systemPrompt: agent.systemPrompt ?? undefined,
    parentAgentId: agent.parentAgentId
      ? parseAgentId(agent.parentAgentId)
      : undefined,
    provider: agent.provider ?? undefined,
    model: agent.model ?? undefined,
    teamId: agent.teamId ? parseTeamId(agent.teamId) : undefined,
    modelSubscriptionId: agent.modelSubscriptionId ?? undefined,
    localInferenceBindingId: agent.localInferenceBindingId ?? undefined,
    ...(agent.modelTier ? { modelTier: agent.modelTier } : {}),
    ...(agent.thinking === undefined ? {} : { thinking: agent.thinking }),
    ...(agent.modelHealthReason ? { modelFailing: true } : {}),
    effort: agent.effort,
    contextStrategy: agent.systemManaged || agent.contextStrategy !== 'agent_managed' ? 'standard' : 'agent_managed',
    defaultRunCreditCap: agent.defaultRunCreditCap?.toString() ?? null,
    todosEnabled: agent.todosEnabled,
    // Read back through the curated list: a row written before a voice was
    // retired (or hand-edited) reads as "no choice" and falls back to the
    // deployment default, rather than sending Gemini a name it will reject at
    // setup and failing the call.
    voiceName: readAgentVoiceName(agent.voiceName),
    speakingStyle: agent.speakingStyle?.trim() ? agent.speakingStyle : null,
    browserEnabled: agentHoldsExplicitBuiltin(agent, BROWSER_OPEN_TOOL_ID),
    toolPolicy: toToolPolicyRecord(agent.toolPolicy),
    avatarAttachmentId: agent.avatarAttachmentId ?? undefined,
    avatarBackgroundColor: readAgentAvatarBackgroundColor(agent.avatarBackgroundColor),
    avatarOrigin: AgentAvatarOriginSchema.safeParse(agent.avatarOrigin).data ?? null,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
    channelIds: agent.bindings.map((binding) =>
      parseChannelId(binding.channelId)),
  }
}
