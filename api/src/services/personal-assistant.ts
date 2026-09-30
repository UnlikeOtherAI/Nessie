import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'
import { freshTeamAuthority } from '@nessie/runtime'
import {
  acquireAgentToolPolicyLock,
  assertGenericAgentToolPolicyInput,
  ensureDefaultThread,
  ensureSharedChannelRootInTransaction,
  ensureSystemTeam,
  mergeGenericAgentToolPolicy,
} from '@nessie/team-admin'

import { reconcilePersonalAssistantDefaultToolGrants } from './personal-assistant-default-tool-grants.js'

const PERSONAL_ASSISTANT_AGENT_KIND = 'personal_assistant' as const
const PERSONAL_ASSISTANT_CHANNEL_TYPE = 'personal_assistant' as const
const PERSONAL_ASSISTANT_DELEGATION_MODE = 'act_as_requesting_user' as const
const PERSONAL_ASSISTANT_SURFACE_POLICY = 'dm_only' as const
const PERSONAL_ASSISTANT_SYSTEM_TEAM_NAME = 'Personal Assistant System'

export const PERSONAL_ASSISTANT_NAME = 'Personal Assistant'

export type PersonalAssistantAgentConfig = {
  model?: string
  provider?: string
  role?: string
  systemPrompt?: string
  toolPolicy?: Record<string, boolean>
}

type PersonalAssistantAgentCurrentConfig = {
  model: string | null
  provider: string | null
  role: string
  systemPrompt: string | null
  toolPolicy: Prisma.JsonValue | null
}

export type PersonalAssistantBootstrapInput = {
  agentConfig?: PersonalAssistantAgentConfig
  organizationId: string
  userId: string
}

export type PersonalAssistantBootstrapResult = {
  agentId: string
  channelId: string
  threadId: string
}

const createPersonalAssistantAgentData = (
  organizationId: string,
  teamId: string,
  userId: string,
  config?: PersonalAssistantAgentConfig,
  current?: PersonalAssistantAgentCurrentConfig,
) => ({
  agentKind: PERSONAL_ASSISTANT_AGENT_KIND,
  delegationMode: PERSONAL_ASSISTANT_DELEGATION_MODE,
  model: config?.model ?? current?.model ?? null,
  name: PERSONAL_ASSISTANT_NAME,
  organizationId,
  teamId,
  ownerUserId: userId,
  visibility: 'private' as const,
  provider: config?.provider ?? current?.provider ?? null,
  role: config?.role ?? current?.role ?? 'assistant',
  surfacePolicy: PERSONAL_ASSISTANT_SURFACE_POLICY,
  systemManaged: true,
  todosEnabled: true,
  systemPrompt: config?.systemPrompt ?? current?.systemPrompt ?? null,
  toolPolicy: config?.toolPolicy ?? current?.toolPolicy ?? undefined,
})

export const ensurePersonalAssistantAgent = async (
  prisma: PrismaClient,
  organizationId: string,
  config?: PersonalAssistantAgentConfig,
): Promise<string> => {
  const { scope } = await freshTeamAuthority()
  if (scope.organizationId !== organizationId || scope.principalKind !== 'user') {
    throw new Error('PERSONAL_ASSISTANT_ORIGINAL_OWNER_REQUIRED')
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${scope.teamId}),
        hashtext(${`personal_assistant_agent:${scope.principalId}`})
      )
    `

    const existing = await tx.agent.findFirst({
      where: {
        organizationId,
        teamId: scope.teamId,
        ownerUserId: scope.principalId,
        agentKind: PERSONAL_ASSISTANT_AGENT_KIND,
        systemManaged: true,
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })

    if (existing) {
      await acquireAgentToolPolicyLock(tx, existing.id)
      // Re-read after taking the shared per-agent policy lock. A targeted
      // grant may have committed after the original Team bootstrap lookup.
      const current = await tx.agent.findUniqueOrThrow({
        where: { id: existing.id },
        select: {
          id: true,
          model: true,
          provider: true,
          role: true,
          systemPrompt: true,
          toolPolicy: true,
        },
      })
      const safeConfig = config?.toolPolicy === undefined
        ? config
        : {
            ...config,
            toolPolicy: await mergeGenericAgentToolPolicy(
              tx,
              current.toolPolicy,
              config.toolPolicy,
            ),
          }
      const agent = await tx.agent.update({
        where: { id: existing.id },
        data: createPersonalAssistantAgentData(
          organizationId,
          scope.teamId,
          scope.principalId,
          safeConfig,
          current,
        ),
        select: { id: true, organizationId: true },
      })
      await reconcilePersonalAssistantDefaultToolGrants(tx, {
        agentId: agent.id,
        organizationId: agent.organizationId,
      })
      return parseAgentId(agent.id)
    }

    if (config?.toolPolicy !== undefined) {
      await assertGenericAgentToolPolicyInput(tx, config.toolPolicy)
    }
    const agent = await tx.agent.create({
      data: createPersonalAssistantAgentData(organizationId, scope.teamId, scope.principalId, config),
      select: { id: true, organizationId: true },
    })
    await reconcilePersonalAssistantDefaultToolGrants(tx, {
      agentId: agent.id,
      organizationId: agent.organizationId,
    })
    return parseAgentId(agent.id)
  })
}

export const ensurePersonalAssistantChannel = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId: string
    userId: string
  },
): Promise<string> => {
  const { scope } = await freshTeamAuthority()
  if (scope.organizationId !== input.organizationId || scope.teamId !== input.teamId
    || scope.principalKind !== 'user' || scope.principalId !== input.userId) {
    throw new Error('PERSONAL_ASSISTANT_ORIGINAL_OWNER_REQUIRED')
  }
  const dmKey = `pa:${input.organizationId}:${input.userId}`
  return prisma.$transaction(async (tx) => {
    const root = await ensureSharedChannelRootInTransaction(tx, input.organizationId)
    const channelData = {
      archivedAt: null,
      deletedAt: null,
      label: PERSONAL_ASSISTANT_NAME,
      type: 'dm' as const,
      organizationId: input.organizationId,
      projectId: root.projectId,
      teamId: input.teamId,
      visibility: 'private' as const,
      systemChannelType: PERSONAL_ASSISTANT_CHANNEL_TYPE,
    }
    const channel = await tx.channel.upsert({
      where: { organizationId_teamId_dmKey: {
        organizationId: scope.organizationId, teamId: scope.teamId, dmKey,
      } },
      create: {
        ...channelData,
        dmKey,
        members: {
          create: {
            userId: input.userId,
          },
        },
      },
      update: channelData,
      select: { id: true },
    })

    await tx.channelMember.upsert({
      where: {
        channelId_userId: {
          channelId: channel.id,
          userId: input.userId,
        },
      },
      create: {
        channelId: channel.id,
        userId: input.userId,
      },
      update: {},
    })

    await tx.channelMember.deleteMany({
      where: {
        channelId: channel.id,
        userId: {
          not: input.userId,
        },
      },
    })

    return parseChannelId(channel.id)
  })
}

export const ensurePersonalAssistantBinding = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    channelId: string
  },
): Promise<void> => {
  const { scope } = await freshTeamAuthority()
  if (scope.principalKind !== 'user') throw new Error('PERSONAL_ASSISTANT_ORIGINAL_OWNER_REQUIRED')
  await prisma.agentBinding.createMany({
    data: [{ agentId: input.agentId, channelId: input.channelId, principalUserId: scope.principalId }],
    skipDuplicates: true,
  })
}

export const ensurePersonalAssistantBootstrap = async (
  prisma: PrismaClient,
  input: PersonalAssistantBootstrapInput,
): Promise<PersonalAssistantBootstrapResult> => {
  const { scope } = await freshTeamAuthority()
  if (scope.organizationId !== input.organizationId || scope.principalKind !== 'user'
    || scope.principalId !== input.userId) throw new Error('PERSONAL_ASSISTANT_ORIGINAL_OWNER_REQUIRED')
  const systemTeamId = await ensureSystemTeam(prisma, {
    lockKey: 'personal_assistant_system_team',
    name: PERSONAL_ASSISTANT_SYSTEM_TEAM_NAME,
    organizationId: input.organizationId,
  })
  const agentId = await ensurePersonalAssistantAgent(prisma, input.organizationId, input.agentConfig)
  const channelId = await ensurePersonalAssistantChannel(prisma, {
    organizationId: input.organizationId,
    teamId: systemTeamId,
    userId: input.userId,
  })
  const threadId = await ensureDefaultThread(prisma, channelId)
  await ensurePersonalAssistantBinding(prisma, { agentId, channelId })

  return {
    agentId,
    channelId,
    threadId: parseThreadId(threadId),
  }
}
