import { Prisma, type PrismaClient } from '@prisma/client'
import { agentInTeamWhere, buildAgentVisibilityWhere } from '@nessie/db'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'
import { CFO_SLUG, DASHBOARD_DESIGNER_SLUG } from './global-agent-blueprints.js'
import { APP_RELEASE_AGENT_SLUG } from './app-release-agent.js'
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
 * The Personal Assistant and selected built-in specialists accept protected grants without
 * exposing private bindings/activity or changing other global agents' definitions.
 */
export const listAgentToolPolicyTargets = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  /** The selected team: the shared agents listed are that team's alone. */
  teamId: string,
): Promise<AgentToolPolicyTarget[]> => {
  const agents = await prisma.agent.findMany({
    where: {
      AND: [buildAgentVisibilityWhere({ organizationId, userId })],
      deletedAt: null,
      organizationId,
      OR: [
        {
          agentKind: 'personal_assistant',
          systemManaged: true,
        },
        {
          agentKind: 'shared', systemManaged: true,
          systemSlug: { in: [CFO_SLUG, DASHBOARD_DESIGNER_SLUG, APP_RELEASE_AGENT_SLUG] },
        },
        {
          agentKind: 'shared',
          systemManaged: false,
          AND: [agentInTeamWhere(teamId, userId)],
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

/**
 * Who changes a policy. A person's request names them and the team they stand
 * in, together: a shared agent of another team is not a target
 * (docs/standards/team-model.md). Bootstrap maintenance acts as nobody.
 */
export type AgentToolPolicyActor =
  | { actorUserId: string; actorTeamId: string }
  | { actorUserId?: undefined; actorTeamId?: undefined }

type AgentToolPolicyMutation = AgentToolPolicyActor & {
  agentId: string
  organizationId: string
  update: (
    current: Record<string, boolean>,
    tx: Prisma.TransactionClient,
  ) => Promise<Record<string, boolean>> | Record<string, boolean>
}

/** The actor half of an input, kept as one of its two shapes. */
export const actorOf = (input: AgentToolPolicyActor): AgentToolPolicyActor =>
  input.actorUserId !== undefined
    ? { actorUserId: input.actorUserId, actorTeamId: input.actorTeamId }
    : {}

export const mutateAgentToolPolicyInTransaction = async (
  tx: Prisma.TransactionClient,
  input: AgentToolPolicyMutation,
): Promise<AgentToolPolicyTarget> => {
    await acquireAgentToolPolicyLock(tx, input.agentId)

    const agent = await tx.agent.findFirst({
      where: {
        id: input.agentId,
        deletedAt: null,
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
            agentKind: 'shared', systemManaged: true,
            systemSlug: { in: [CFO_SLUG, DASHBOARD_DESIGNER_SLUG, APP_RELEASE_AGENT_SLUG] },
          },
          {
            agentKind: 'shared',
            systemManaged: false,
            ...(input.actorUserId !== undefined ? { AND: [agentInTeamWhere(input.actorTeamId,
              input.actorUserId)] } : {}),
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
  input: AgentToolPolicyActor & {
    agentId: string
    enabled: boolean
    organizationId: string
    policyKeys: readonly string[]
  },
): Promise<AgentToolPolicyTarget> =>
  mutateAgentToolPolicy(prisma, {
    ...actorOf(input),
    agentId: input.agentId,
    organizationId: input.organizationId,
    update: (current) =>
      mergeAgentToolPolicy(current, input.policyKeys, input.enabled),
  })
