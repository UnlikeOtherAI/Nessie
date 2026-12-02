import type { Prisma, PrismaClient } from '@prisma/client'
import { parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'
import {
  acquireAgentToolPolicyLock,
  assertGenericAgentToolPolicyInput,
  ensurePersonalAssistantHome,
  grantNewAssistantPrivateMailboxAccess,
  mergeGenericAgentToolPolicy,
  PERSONAL_ASSISTANT_NAME,
} from '@nessie/team-admin'

import { reconcilePersonalAssistantDefaultToolGrants } from './personal-assistant-default-tool-grants.js'

const PERSONAL_ASSISTANT_AGENT_KIND = 'personal_assistant' as const
const PERSONAL_ASSISTANT_DELEGATION_MODE = 'act_as_requesting_user' as const
const PERSONAL_ASSISTANT_SURFACE_POLICY = 'dm_only' as const

export type PersonalAssistantAgentConfig = {
  role?: string
  systemPrompt?: string
  toolPolicy?: Record<string, boolean>
}

type PersonalAssistantAgentCurrentConfig = {
  role: string
  systemPrompt: string | null
  toolPolicy: Prisma.JsonValue | null
}

export type PersonalAssistantBootstrapInput = {
  agentConfig?: PersonalAssistantAgentConfig
  organizationId: string
  /** The real team the conversation is in: one per person per team. */
  teamId: string
  userId: string
}

export type PersonalAssistantBootstrapResult = {
  agentId: string
  channelId: string
  threadId: string
}

const createPersonalAssistantAgentData = (
  organizationId: string,
  config?: PersonalAssistantAgentConfig,
  current?: PersonalAssistantAgentCurrentConfig,
) => ({
  agentKind: PERSONAL_ASSISTANT_AGENT_KIND,
  delegationMode: PERSONAL_ASSISTANT_DELEGATION_MODE,
  // The organisation's models at the stored tier; a person's own model for
  // their assistant is their private choice (model funding), never this row.
  model: null,
  name: PERSONAL_ASSISTANT_NAME,
  organizationId,
  provider: null,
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
): Promise<string> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${organizationId}),
        hashtext('personal_assistant_agent')
      )
    `

    const existing = await tx.agent.findFirst({
      where: {
        organizationId,
        agentKind: PERSONAL_ASSISTANT_AGENT_KIND,
        systemManaged: true,
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })

    if (existing) {
      await acquireAgentToolPolicyLock(tx, existing.id)
      // Re-read after taking the shared per-agent policy lock. A targeted
      // grant may have committed after the org-level bootstrap lookup.
      const current = await tx.agent.findUniqueOrThrow({
        where: { id: existing.id },
        select: {
          id: true,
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
      data: createPersonalAssistantAgentData(organizationId, config),
      select: { id: true, organizationId: true },
    })
    await reconcilePersonalAssistantDefaultToolGrants(tx, {
      agentId: agent.id,
      organizationId: agent.organizationId,
    })
    // Mail connected before the assistant existed is its owner's assistant's from the start too.
    await grantNewAssistantPrivateMailboxAccess(tx, { agentId: agent.id, organizationId: agent.organizationId })
    return parseAgentId(agent.id)
  })

export const ensurePersonalAssistantBootstrap = async (
  prisma: PrismaClient,
  input: PersonalAssistantBootstrapInput,
): Promise<PersonalAssistantBootstrapResult> => {
  const agentId = await ensurePersonalAssistantAgent(prisma, input.organizationId, input.agentConfig)
  const home = await ensurePersonalAssistantHome(prisma, {
    agentId,
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
  })

  return {
    agentId,
    channelId: parseChannelId(home.channelId),
    threadId: parseThreadId(home.threadId),
  }
}
