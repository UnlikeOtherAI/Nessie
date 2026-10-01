import type { Prisma } from '@prisma/client'
import {
  buildAgentVisibilityWhere,
  type AgentVisibilityScope,
} from '@nessie/db'
import type {
  AgentAvatarBackgroundColor,
  AgentEffort,
  AgentOwner,
  AgentRecord,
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
  isAdminRole,
} from '@nessie/schemas'
import {
  BROWSER_OPEN_TOOL_ID,
  agentHoldsExplicitBuiltin,
  redactExplicitToolPolicyProvenance,
  freshTeamAuthority,
  type TeamDirectoryMember,
} from '@nessie/runtime'

import { getGlobalAgentBlueprint } from './global-agent-blueprints.js'
import { readTeamPeople } from './team-people.js'
import { TeamScopeError } from '@nessie/db'

const PERSONAL_ASSISTANT_AGENT_KIND = 'personal_assistant' as const

export type { AgentVisibilityScope } from '@nessie/db'

export const buildAccessibleChannelWhere = async (
  visibility: AgentVisibilityScope,
): Promise<Prisma.ChannelWhereInput> => {
  const authority = await freshTeamAuthority()
  if (authority.scope.organizationId !== visibility.organizationId
    || authority.scope.principalKind !== 'user' || authority.scope.principalId !== visibility.userId) {
    throw new TeamScopeError('Channel reads require the original person and Team.')
  }
  return {
    organizationId: visibility.organizationId, teamId: authority.scope.teamId, deletedAt: null,
    OR: [
      { type: 'standard', systemChannelType: null,
        ...(isAdminRole(authority.organizationRole) ? {} : { visibility: 'public' }) },
      { members: { some: { userId: visibility.userId } } },
    ],
  }
}

export const buildAccessibleThreadWhere = async (
  visibility: AgentVisibilityScope,
): Promise<Prisma.ThreadWhereInput> => ({
  channel: await buildAccessibleChannelWhere(visibility),
})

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

/** Product stewardship is a stable reference; its label comes from the live Team directory. */
export const resolveAgentOwner = (
  ownerUserId: string | null | undefined,
  member: TeamDirectoryMember | undefined,
): AgentOwner | null => ownerUserId ? {
  userId: ownerUserId, ownerState: member ? 'active' : 'unknown',
  ...(member ? { displayName: member.displayName } : {}),
} : null

export const withLiveAgentOwners = async (
  records: AgentRecord[], organizationId: string,
): Promise<AgentRecord[]> => {
  if (records.length === 0) return records
  const people = await readTeamPeople(organizationId)
  return records.map((record) => ({ ...record,
    owner: resolveAgentOwner(record.ownerUserId, record.ownerUserId ? people.get(record.ownerUserId) : undefined),
  }))
}

export const withLiveAgentOwner = async (record: AgentRecord, organizationId: string): Promise<AgentRecord> =>
  (await withLiveAgentOwners([record], organizationId))[0]!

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
  messages?: Array<{ createdAt: Date }>
  name: string
  ownerUserId?: string | null
  owner?: AgentOwner | null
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
  runLimits?: unknown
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

  const owner = agent.owner ?? resolveAgentOwner(agent.ownerUserId, undefined)

  return {
    id: parseAgentId(agent.id),
    name: agent.name,
    role: agent.role,
    status: agent.status,
    ownerUserId: agent.ownerUserId ?? null,
    owner,
    agentKind: agent.agentKind,
    systemManaged: agent.systemManaged,
    systemSlug: agent.systemSlug ?? null,
    // Present only when true, so an ordinary agent's payload is unchanged.
    ...(isDmAddressableAgent(agent) ? { dmAddressable: true } : {}),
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
    effort: agent.effort,
    runLimits: readAgentRunLimits(agent.runLimits) ?? undefined,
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
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
    channelIds: agent.bindings.map((binding) =>
      parseChannelId(binding.channelId)),
  }
}
