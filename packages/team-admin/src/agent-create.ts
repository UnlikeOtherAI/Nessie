import { randomUUID } from 'node:crypto'
import { randomInt } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AGENT_AVATAR_BACKGROUND_COLORS,
  type AgentAvatarBackgroundColor,
  type AgentEffort,
  type AgentRecord,
  type AgentRunLimits,
  type AgentVisibility,
} from '@nessie/schemas'

import { assertGenericAgentToolPolicyInput } from './agent-tool-policy-core.js'
import { mapAgentRecord, withLiveAgentOwner } from './agent-record.js'
import { readTeamPeople } from './team-people.js'
import { freshTeamAuthority } from '@nessie/runtime'
import { buildAgentVisibilityWhere } from '@nessie/db'
import { agentActivityInclude } from './agent-activity.js'
import { TeamScopeError } from '@nessie/db'
import { ensurePrivateAgentHome } from './private-agent-home.js'

// `Agent.runLimits` write value. `undefined` leaves the stored limits alone
// (the ordinary "field omitted" carry-forward), an explicit `null` clears them,
// and an object replaces them wholesale.
export const runLimitsWriteValue = (
  runLimits: AgentRunLimits | null | undefined,
): Prisma.NullableJsonNullValueInput | Prisma.InputJsonValue | undefined => {
  if (runLimits === undefined) return undefined
  return runLimits ?? Prisma.DbNull
}

/**
 * `Agent.speakingStyle` write value: whitespace is not a style.
 *
 * A cleared textarea posts `''`, and storing that would leave a row that is
 * "set" but contributes an empty prompt block, so the two states a person can
 * see (chosen / not chosen) would stop matching the two the column can hold.
 */
export const speakingStyleWriteValue = (
  style: string | null | undefined,
): string | null | undefined => {
  if (style === undefined) return undefined
  return style?.trim() ? style.trim() : null
}

const PERSONAL_ASSISTANT_AGENT_KIND = 'personal_assistant' as const
const PERSONAL_ASSISTANT_SURFACE_POLICY = 'dm_only' as const
const PERSONAL_ASSISTANT_DELEGATION_MODE = 'act_as_requesting_user' as const

export const randomAgentAvatarBackgroundColor = (): AgentAvatarBackgroundColor =>
  AGENT_AVATAR_BACKGROUND_COLORS[
    randomInt(AGENT_AVATAR_BACKGROUND_COLORS.length)
  ]!

export const AGENT_MANAGEMENT_ERROR_CODES = {
  ORGANIZATION_REQUIRED: 'AGENT_ORGANIZATION_REQUIRED',
  OWNER_NOT_A_MEMBER: 'AGENT_OWNER_NOT_A_MEMBER',
  PARENT_NOT_FOUND: 'AGENT_PARENT_NOT_FOUND',
  PRIVATE_OWNER_REQUIRED: 'AGENT_PRIVATE_OWNER_REQUIRED',
  PRIVATE_TRANSFER_UNSUPPORTED: 'AGENT_PRIVATE_TRANSFER_UNSUPPORTED',
  LOCAL_BINDING_CONFLICT: 'AGENT_LOCAL_BINDING_CONFLICT',
  LOCAL_BINDING_REPLACEMENT_REQUIRED: 'AGENT_LOCAL_BINDING_REPLACEMENT_REQUIRED',
  TODOS_IN_USE: 'AGENT_TODOS_IN_USE',
} as const

export class AgentManagementError extends Error {
  override readonly name = 'AgentManagementError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

/**
 * Create a shared agent. Used by `POST /api/agents` and by the personal
 * assistant's `agent_create` tool, so an agent described in chat is the same
 * record the Agent Designer would have written — including the refusal of
 * personal-assistant provenance and of protected tool-policy keys.
 */
export type CreateAgentRecordInput = {
  /** Reserved by a durable setup application for crash-safe retries. */
  id?: string
  agentKind?: 'personal_assistant' | 'shared'
  avatarAttachmentId?: string
  avatarBackgroundColor?: AgentAvatarBackgroundColor
  effort?: AgentEffort
  model?: string
  /** Which linked personal subscription this agent spends, if any. */
  modelSubscriptionId?: string | null
  name: string
  organizationId: string
  /**
   * The person this agent belongs to. Every human-initiated path supplies it —
   * `POST /api/agents` from the session actor, the assistant's `agent_create`
   * from the live acting member — so a member never loses sight of an agent
   * they just made. Omitted only where no acting person exists (seeds,
   * bootstraps), which leaves the agent unowned rather than mis-attributed.
   */
  ownerUserId?: string
  parentAgentId?: string
  projectId?: string
  provider?: string
  /** Internal creation path pins the selected curated route identity. */
  routingProfileId?: string
  role: string
  runLimits?: AgentRunLimits | null
  todosEnabled?: boolean
  /** One of `GEMINI_LIVE_VOICES`; omitted leaves the deployment default. */
  voiceName?: string | null
  /** How the agent talks to people. Prompt text, never a preset id. */
  speakingStyle?: string | null
  surfacePolicy?: 'dm_only' | 'shared'
  systemPrompt?: string
  systemManaged?: boolean
  delegationMode?: 'act_as_requesting_user' | 'none'
  teamId?: string
  toolPolicy?: Record<string, boolean>
  visibility?: AgentVisibility
}

/**
 * Ownership is a product reference to an active person in the original Team.
 * Read the live identity directory; product membership/profile rows grant nothing.
 */
export const assertAgentOwnerIsActiveMember = async (
  _prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  ownerUserId: string | undefined,
): Promise<void> => {
  if (!ownerUserId) return
  const member = (await readTeamPeople(organizationId)).get(ownerUserId)
  if (!member) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER,
      'An agent can only be owned by an active member of its team.',
    )
  }
}

/** Validate creation before a route spends on optional follow-on work. */
export const validateAgentCreateInput = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: Pick<
    CreateAgentRecordInput,
    'organizationId' | 'ownerUserId' | 'parentAgentId' | 'toolPolicy' | 'visibility'
  >,
): Promise<void> => {
  if (!input.organizationId) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.ORGANIZATION_REQUIRED,
      'Shared agents require an organization.',
    )
  }

  if (input.visibility === 'private' && !input.ownerUserId) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_OWNER_REQUIRED,
      'Private agents require an owner.',
    )
  }

  await assertAgentOwnerIsActiveMember(prisma, input.organizationId, input.ownerUserId)

  if (input.parentAgentId) {
    const authority = await freshTeamAuthority()
    if (authority.scope.principalKind !== 'user') throw new TeamScopeError()
    const parent = await prisma.agent.findFirst({
      where: {
        id: input.parentAgentId,
        organizationId: input.organizationId,
        systemManaged: false,
        ...buildAgentVisibilityWhere({ organizationId: input.organizationId,
          userId: authority.scope.principalId }),
      },
      select: { id: true },
    })
    if (!parent) {
      throw new AgentManagementError(
        AGENT_MANAGEMENT_ERROR_CODES.PARENT_NOT_FOUND,
        'Parent agent not found.',
      )
    }
  }

  await assertGenericAgentToolPolicyInput(prisma, input.toolPolicy)
}

export const createAgentRecord = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: CreateAgentRecordInput,
): Promise<AgentRecord> => {
  if (
    input.agentKind === PERSONAL_ASSISTANT_AGENT_KIND
    || input.systemManaged === true
    || input.surfacePolicy === PERSONAL_ASSISTANT_SURFACE_POLICY
    || input.delegationMode === PERSONAL_ASSISTANT_DELEGATION_MODE
  ) {
    throw new Error('PERSONAL_ASSISTANT_CREATE_REQUIRES_BOOTSTRAP')
  }

  const authority = await freshTeamAuthority()
  if (authority.scope.principalKind !== 'user' || authority.scope.organizationId !== input.organizationId
    || (input.teamId && input.teamId !== authority.scope.teamId)) throw new TeamScopeError()
  if (input.projectId && !await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.organizationId,
      teamId: authority.scope.teamId, deletedAt: null },
    select: { id: true },
  })) throw new TeamScopeError('The agent project is outside the original Team.')
  const visibility = input.visibility ?? 'team'
  if (visibility === 'private' && (authority.scope.principalKind !== 'user'
    || authority.scope.principalId !== input.ownerUserId)) {
    throw new TeamScopeError('A private agent belongs to its original acting person.')
  }
  const teamId = authority.scope.teamId
  const include = await agentActivityInclude({
    organizationId: input.organizationId, userId: authority.scope.principalId,
  })
  await validateAgentCreateInput(prisma, input)
  const modelFundingVersion = randomUUID()
  const createData = (): Prisma.AgentUncheckedCreateInput => ({
    modelFundingVersion,
    ...(input.modelSubscriptionId && input.ownerUserId && input.model && input.provider ? {
      modelSubscriptionGrants: { create: { organizationId: input.organizationId,
        supplierUserId: input.ownerUserId, subscriptionId: input.modelSubscriptionId,
        model: input.model, provider: input.provider, version: modelFundingVersion } },
    } : {}),
    ...(input.id ? { id: input.id } : {}),
    agentKind: 'shared',
    avatarAttachmentId: input.avatarAttachmentId,
    avatarBackgroundColor: input.avatarBackgroundColor ?? randomAgentAvatarBackgroundColor(),
    delegationMode: 'none',
    effort: input.effort ?? 'medium',
    model: input.model,
    modelSubscriptionId: input.modelSubscriptionId ?? null,
    name: input.name,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    parentAgentId: input.parentAgentId,
    projectId: input.projectId,
    provider: input.provider,
    routingProfileId: input.routingProfileId,
    role: input.role,
    runLimits: runLimitsWriteValue(input.runLimits),
    surfacePolicy: 'shared',
    systemPrompt: input.systemPrompt,
    systemManaged: false,
    teamId,
    todosEnabled: input.todosEnabled ?? false,
    voiceName: input.voiceName ?? null,
    speakingStyle: speakingStyleWriteValue(input.speakingStyle) ?? null,
    toolPolicy: input.toolPolicy ?? undefined,
    visibility,
  })

  // Preserve the ordinary team-agent write path. Private creation alone
  // needs the encompassing transaction because its home is part of the agent's
  // creation invariant, not a follow-up repair.
  if (visibility === 'team') {
    const agent = await prisma.agent.create({
      data: createData(),
      include,
    })
    return withLiveAgentOwner(mapAgentRecord(agent), input.organizationId)
  }

  const createPrivate = async (tx: Prisma.TransactionClient) => {
    const ownerUserId = input.ownerUserId
    if (!ownerUserId) {
      throw new AgentManagementError(
        AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_OWNER_REQUIRED,
        'Private agents require an owner.',
      )
    }
    const agent = await tx.agent.create({
      data: createData(),
      select: { id: true },
    })
    const homeChannelId = await ensurePrivateAgentHome(tx, {
      agentId: agent.id,
      label: input.name,
      organizationId: input.organizationId,
      ownerUserId,
      teamId,
    })
    const record = await tx.agent.findUniqueOrThrow({
      where: { id: agent.id },
      include,
    })
    return mapAgentRecord({ ...record, homeChannelId })
  }
  const record = '$transaction' in prisma
    ? await prisma.$transaction(createPrivate)
    : await createPrivate(prisma)
  return withLiveAgentOwner(record, input.organizationId)
}
