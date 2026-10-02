import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInSelectedTeamWhere, buildAgentVisibilityWhere } from '@nessie/db'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'
import {
  AgentToolPolicyTargetSchema,
  type AgentToolPolicyTarget,
} from '@nessie/schemas'
import {
  acquireAgentToolPolicyLock,
  AGENT_TOOL_POLICY_ERROR_CODES,
  AgentToolPolicyError,
  mergeAgentToolPolicy,
  normalizeToolPolicy,
} from './agent-tool-policy-core.js'

const mapTarget = (agent: {
  agentKind: 'personal_assistant' | 'shared'
  id: string
  name: string
  role: string
  toolPolicy: unknown
}): AgentToolPolicyTarget =>
  AgentToolPolicyTargetSchema.parse({
    id: agent.id,
    agentKind: agent.agentKind,
    name: agent.name,
    role: agent.role,
    toolPolicy: normalizeToolPolicy(agent.toolPolicy),
  })

/**
 * Tool-policy administration intentionally has its own minimal target list.
 * The normal agent endpoint keeps system-managed Personal Assistant records
 * hidden because their private bindings/activity are not an admin list surface.
 */
export const listAgentToolPolicyTargets = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  /** The selected team: the shared agents listed are that team's alone. */
  teamId: string | null,
): Promise<AgentToolPolicyTarget[]> => {
  const agents = await prisma.agent.findMany({
    where: {
      AND: [buildAgentVisibilityWhere({ organizationId, userId })],
      organizationId,
      OR: [
        {
          agentKind: 'personal_assistant',
          systemManaged: true,
        },
        {
          agentKind: 'shared',
          systemManaged: false,
          AND: [agentInSelectedTeamWhere(teamId)],
        },
      ],
    },
    orderBy: [{ agentKind: 'asc' }, { name: 'asc' }, { createdAt: 'asc' }],
    select: {
      agentKind: true,
      id: true,
      name: true,
      role: true,
      toolPolicy: true,
    },
  })
  return agents.map(mapTarget)
}

type AgentToolPolicyMutation = {
  agentId: string
  /** Human requests supply a viewer; bootstrap maintenance does not. */
  actorUserId?: string
  /** The viewer's selected team; when given, a shared agent must be in it. */
  actorTeamId?: string | null
  organizationId: string
  update: (
    current: Record<string, boolean>,
    tx: Prisma.TransactionClient,
  ) => Promise<Record<string, boolean>> | Record<string, boolean>
}

export const mutateAgentToolPolicyInTransaction = async (
  tx: Prisma.TransactionClient,
  input: AgentToolPolicyMutation,
): Promise<AgentToolPolicyTarget> => {
    await acquireAgentToolPolicyLock(tx, input.agentId)

    const agent = await tx.agent.findFirst({
      where: {
        id: input.agentId,
        organizationId: input.organizationId,
        ...(input.actorUserId
          ? {
              AND: [
                buildAgentVisibilityWhere({
                  organizationId: input.organizationId,
                  userId: input.actorUserId,
                }),
              ],
            }
          : {}),
        OR: [
          {
            agentKind: 'personal_assistant',
            systemManaged: true,
          },
          {
            agentKind: 'shared',
            systemManaged: false,
            ...(input.actorTeamId !== undefined ? { AND: [agentInSelectedTeamWhere(input.actorTeamId)] } : {}),
          },
        ],
      },
      select: {
        agentKind: true,
        id: true,
        name: true,
        role: true,
        toolPolicy: true,
      },
    })
    if (!agent) {
      throw new AgentToolPolicyError(
        AGENT_TOOL_POLICY_ERROR_CODES.AGENT_NOT_FOUND,
        'Agent is not an editable tool-policy target in this organization.',
      )
    }

    const nextPolicy = await input.update(
      normalizeToolPolicy(agent.toolPolicy),
      tx,
    )
    const updated = await tx.agent.update({
      where: { id: agent.id },
      data: {
        toolPolicy: normalizeToolPolicy(nextPolicy) as Prisma.InputJsonValue,
      },
      select: {
        agentKind: true,
        id: true,
        name: true,
        role: true,
        toolPolicy: true,
      },
    })
    // The tool policy and the connector grants synchronized with it are part of
    // what a standing policy's author agreed to: a change pauses their access.
    await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
      actor: { userId: input.actorUserId ?? null }, agentId: agent.id,
    })
    return mapTarget(updated)
}

export const mutateAgentToolPolicy = (
  prisma: PrismaClient,
  input: AgentToolPolicyMutation,
): Promise<AgentToolPolicyTarget> =>
  prisma.$transaction((tx) => mutateAgentToolPolicyInTransaction(tx, input))

export const setAgentToolPolicyKeys = (
  prisma: PrismaClient,
  input: {
    agentId: string
    actorUserId?: string
    actorTeamId?: string | null
    enabled: boolean
    organizationId: string
    policyKeys: readonly string[]
  },
): Promise<AgentToolPolicyTarget> =>
  mutateAgentToolPolicy(prisma, {
    agentId: input.agentId,
    actorUserId: input.actorUserId,
    ...(input.actorTeamId !== undefined ? { actorTeamId: input.actorTeamId } : {}),
    organizationId: input.organizationId,
    update: (current) =>
      mergeAgentToolPolicy(current, input.policyKeys, input.enabled),
  })
