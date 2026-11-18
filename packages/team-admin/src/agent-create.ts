import { isActiveAgentOwner, type AgentOwnerSource } from './agent-owner-authority.js'
import { prepareDerivedActorHumanAuthority, type UoaAssuranceResolver } from '@nessie/runtime'
import { prepareTeamMembershipSnapshot } from './team-membership-snapshot.js'
import type { AgentContextStrategy } from '@nessie/schemas'

import { randomUUID } from 'node:crypto'
import { randomInt } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AGENT_AVATAR_BACKGROUND_COLORS,
  type AgentAvatarBackgroundColor,
  type AgentAvatarOrigin,
  type AgentAvatarStyle,
  type AgentEffort,
  type AgentModelTier,
  type StoredAgentThinking,
  type AgentRecord,
  type AgentRunLimits,
  type AgentVisibility,
} from '@nessie/schemas'

import { resolveOrganizationHomeTeamId } from '@nessie/db'
import { importPortableAgentSkillPolicy, type PortableAgentSkillPolicy } from '@nessie/knowledge'

import { assertNoOrganisationModelPair } from './agent-model-tier-admission.js'
import { assertGenericAgentToolPolicyInput } from './agent-tool-policy-core.js'
import { agentOwnerPrincipalSelect, mapAgentRecord } from './agent-record.js'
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
  MEMBER_CHAT_TEAM_ONLY: 'AGENT_MEMBER_CHAT_TEAM_ONLY',
  LOCAL_BINDING_CONFLICT: 'AGENT_LOCAL_BINDING_CONFLICT',
  LOCAL_BINDING_REPLACEMENT_REQUIRED: 'AGENT_LOCAL_BINDING_REPLACEMENT_REQUIRED',
  TODOS_IN_USE: 'AGENT_TODOS_IN_USE',
  NAME_CONFLICT: 'AGENT_NAME_CONFLICT',
} as const

export class AgentManagementError extends Error {
  override readonly name = 'AgentManagementError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

/** A private agent is its owner's alone, so its team's members never start a chat with it. */
export const memberChatTeamOnly = (): AgentManagementError => new AgentManagementError(
  AGENT_MANAGEMENT_ERROR_CODES.MEMBER_CHAT_TEAM_ONLY,
  'Only a shared agent can let the members of its team start a chat with it. A private agent is its owner’s alone.')

/** Database uniqueness protects every writer; its refusal never identifies a private owner. */
export const rejectAgentNameConflict = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT,
      'An agent name or identifier is already reserved in this team. Choose another name.')
  }
  throw error
}

// Shape of the row every agent read returns, kept next to the writer so a new
// field is mapped the same way whichever surface created the agent.
export const agentRecordInclude = (organizationId: string) => ({
  bindings: {
    select: { channelId: true },
  },
  ownerPrincipal: agentOwnerPrincipalSelect(organizationId),
  messages: {
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
    take: 1,
  },
  runs: {
    include: {
      toolCalls: {
        orderBy: { startedAt: 'desc' },
        select: {
          endedAt: true,
          startedAt: true,
          toolName: true,
        },
        take: 1,
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
} satisfies Prisma.AgentInclude)

/**
 * Create a shared agent. Used by `POST /api/agents` and by the personal
 * assistant's `agent_create` tool, so an agent described in chat is the same
 * record the Agent Designer would have written — including the refusal of
 * personal-assistant provenance and of protected tool-policy keys.
 */
export type CreateAgentRecordInput = AgentOwnerSource & {
  /** App-owned resolver for canonical transfer targets; never serialized. */
  assuranceResolver?: UoaAssuranceResolver
  /** Portable choices resolved inside creation; they grant no app or resource authority. */
  skillPolicy?: PortableAgentSkillPolicy
  /** Reserved by a durable setup application for crash-safe retries. */
  id?: string
  agentKind?: 'personal_assistant' | 'shared'
  avatarAttachmentId?: string
  avatarBackgroundColor?: AgentAvatarBackgroundColor
  /** How the picture was made; a picture with none is the creator's own upload. */
  avatarOrigin?: AgentAvatarOrigin
  avatarStyle?: AgentAvatarStyle
  contextStrategy?: AgentContextStrategy
  effort?: AgentEffort
  defaultRunCreditCap?: string | null
  /** A person's own model only (`subscription/…`, `local/…`, `executor/…`); never an organisation-paid pair. */
  model?: string
  /** The tier on the organisation's models; omitted leaves the default. Ignored on a person's own model. */
  modelTier?: AgentModelTier
  /** Thinking on the tier (`quick`, `deep`); omitted or null is Standard. Ignored on a person's own model. */
  thinking?: StoredAgentThinking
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
  /**
   * The Nessie recruit this agent is hired as; only `hireNessieRecruit` sets it
   * (docs/standards/nessie-recruits.md).
   */
  recruitKey?: string
  /**
   * The ready-made sub-agent this agent is made from; only
   * `addSubAgentTemplate` sets it (docs/standards/specialist-teams.md).
   */
  subAgentTemplate?: string
  role: string
  runLimits?: AgentRunLimits | null
  todosEnabled?: boolean
  /**
   * The team's members may start their own conversation with it
   * (`Agent.membersMayStartChat`). Set by a hire whose package declares it;
   * meaningful on a team agent only, so a private agent refuses it.
   */
  membersMayStartChat?: boolean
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

/** Owner admission uses the same original source as the write, including under locks. */
export const assertAgentOwnerIsActiveMember = async (
  prisma: PrismaClient | Prisma.TransactionClient, organizationId: string,
  ownerUserId: string | undefined, source: AgentOwnerSource = {},
): Promise<void> => {
  if (!ownerUserId) return
  if (!await isActiveAgentOwner(prisma, organizationId, ownerUserId, source)) {
    throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER,
      'An agent can only be owned by an active member of its organization.')
  }
}

/** Validate creation before a route spends on optional follow-on work. */
export const validateAgentCreateInput = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: Pick<
    CreateAgentRecordInput,
    'organizationId' | 'ownerUserId' | 'parentAgentId' | 'toolPolicy' | 'visibility'
      | 'teamId' | 'sourceActor' | 'ownerMembershipSnapshot'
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

  await assertAgentOwnerIsActiveMember(prisma, input.organizationId, input.ownerUserId, input)

  if (input.parentAgentId) {
    const parent = await prisma.agent.findFirst({
      where: {
        id: input.parentAgentId,
        organizationId: input.organizationId,
        systemManaged: false,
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
  if ('$transaction' in prisma) {
    const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
      select: { externalOrgId: true } })
    if (organization?.externalOrgId && input.ownerUserId) {
      if (!input.sourceActor) throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER,
        'The original agent owner authority is unavailable.')
      const prepared = await prepareDerivedActorHumanAuthority(input.sourceActor, input.sourceActor)
      if (prepared.decision.status !== 'allowed' || !prepared.actorContext) {
        throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER,
          'The original agent owner authority is unavailable.')
      }
      const sourceActor = prepared.actorContext
      const actingHuman = sourceActor.actionContext.effectiveUserId
        ?? (sourceActor.actor.actorType === 'user' ? sourceActor.actor.actorId : undefined)
      const ownerMembershipSnapshot = input.ownerUserId === actingHuman ? undefined
        : await prepareTeamMembershipSnapshot(prisma, sourceActor, input.assuranceResolver)
      return prisma.$transaction(tx => createAgentRecord(tx, { ...input, sourceActor, ownerMembershipSnapshot }))
    }
    if (input.skillPolicy) return prisma.$transaction(tx => createAgentRecord(tx, input))
  }
  if (
    input.agentKind === PERSONAL_ASSISTANT_AGENT_KIND
    || input.systemManaged === true
    || input.surfacePolicy === PERSONAL_ASSISTANT_SURFACE_POLICY
    || input.delegationMode === PERSONAL_ASSISTANT_DELEGATION_MODE
  ) {
    throw new Error('PERSONAL_ASSISTANT_CREATE_REQUIRES_BOOTSTRAP')
  }

  // Only a tier names the organisation's models, whoever writes the agent.
  assertNoOrganisationModelPair(input)
  const visibility = input.visibility ?? 'team'
  const modelFundingVersion = randomUUID()
  // An ordinary agent always records its team (docs/standards/team-model.md):
  // the selected team its creator stands in, or — for a seed or bootstrap
  // with nobody standing anywhere — the organisation's home team.
  // The organisation check below still refuses a create without one.
  const teamId = input.teamId
    ?? (input.organizationId ? await resolveOrganizationHomeTeamId(prisma, input.organizationId) : null)
    ?? undefined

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
    ...(input.avatarAttachmentId
      ? { avatarOrigin: input.avatarOrigin ?? 'uploaded', ...(input.avatarStyle ? { avatarStyle: input.avatarStyle } : {}) }
      : {}),
    delegationMode: 'none',
    effort: input.effort ?? 'medium',
    contextStrategy: input.contextStrategy ?? 'standard',
    defaultRunCreditCap: input.defaultRunCreditCap === undefined
      ? undefined : input.defaultRunCreditCap === null
        ? null : new Prisma.Decimal(input.defaultRunCreditCap),
    model: input.model,
    ...(input.modelTier ? { modelTier: input.modelTier } : {}),
    ...(input.thinking ? { thinking: input.thinking } : {}),
    modelSubscriptionId: input.modelSubscriptionId ?? null,
    name: input.name,
    organizationId: input.organizationId,
    ownerUserId: input.ownerUserId,
    parentAgentId: input.parentAgentId,
    projectId: input.projectId,
    provider: input.provider,
    routingProfileId: input.routingProfileId,
    ...(input.recruitKey ? { recruitKey: input.recruitKey } : {}),
    ...(input.subAgentTemplate ? { subAgentTemplate: input.subAgentTemplate } : {}),
    role: input.role,
    runLimits: runLimitsWriteValue(input.runLimits),
    surfacePolicy: 'shared',
    systemPrompt: input.systemPrompt,
    systemManaged: false,
    teamId,
    todosEnabled: input.todosEnabled ?? false,
    membersMayStartChat: input.membersMayStartChat === true,
    voiceName: input.voiceName ?? null,
    speakingStyle: speakingStyleWriteValue(input.speakingStyle) ?? null,
    toolPolicy: input.toolPolicy ?? undefined,
    visibility,
  })

  // Preserve the ordinary team-agent write path. Private creation alone
  // needs the encompassing transaction because its home is part of the agent's
  // creation invariant, not a follow-up repair.
  if (visibility === 'team') {
    await validateAgentCreateInput(prisma, input)
    const agent = await prisma.agent.create({
      data: createData(),
      include: agentRecordInclude(input.organizationId),
    }).catch(rejectAgentNameConflict)
    if (input.skillPolicy) await importPortableAgentSkillPolicy(prisma as Prisma.TransactionClient,
      agent.id, input.skillPolicy)
    return mapAgentRecord(agent)
  }

  const createPrivate = async (tx: Prisma.TransactionClient) => {
    await validateAgentCreateInput(tx, input)
    if (input.membersMayStartChat === true) throw memberChatTeamOnly()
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
    if (input.skillPolicy) await importPortableAgentSkillPolicy(tx, agent.id, input.skillPolicy)
    const homeChannelId = await ensurePrivateAgentHome(tx, {
      agentId: agent.id,
      label: input.name,
      organizationId: input.organizationId,
      ownerUserId,
      teamId,
    })
    const record = await tx.agent.findUniqueOrThrow({
      where: { id: agent.id },
      include: agentRecordInclude(input.organizationId),
    })
    return mapAgentRecord({ ...record, homeChannelId })
  }
  return '$transaction' in prisma
    ? prisma.$transaction(createPrivate).catch(rejectAgentNameConflict)
    : createPrivate(prisma).catch(rejectAgentNameConflict)
}
