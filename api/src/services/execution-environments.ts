import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  ExecutionEnvironmentAllocateJobPayload,
} from '@nessie/schemas'
import { parseAgentId, parseChannelId, parseOrganizationId, parseRunId } from '@nessie/schemas'
import type {
  ExecutionEnvironmentInstanceRecord,
  ExecutionEnvironmentTemplateRecord,
  ExecutionLeaseRecord,
  ExecutionRunnerRecord,
  ExecutionUsageLedgerRecord,
} from '../contracts/execution.js'
import { agentWorkingInTeamWhere, channelInTeamWhere, enqueueQueueJob, selectedTeamIdOf } from '@nessie/db'
import { buildAgentVisibilityWhere } from '@nessie/team-admin'
import { parseOptional } from './contract-helpers.js'

export const EXECUTION_ENVIRONMENT_ERROR_CODES = {
  CHANNEL_NOT_FOUND: 'EXECUTION_ENVIRONMENT_CHANNEL_NOT_FOUND',
  AGENT_NOT_FOUND: 'EXECUTION_ENVIRONMENT_AGENT_NOT_FOUND',
  RUN_NOT_FOUND: 'EXECUTION_ENVIRONMENT_RUN_NOT_FOUND',
  WORKFLOW_RUN_NOT_FOUND: 'EXECUTION_ENVIRONMENT_WORKFLOW_RUN_NOT_FOUND',
  WORKFLOW_STEP_RUN_NOT_FOUND: 'EXECUTION_ENVIRONMENT_WORKFLOW_STEP_RUN_NOT_FOUND',
  WORKFLOW_STEP_RUN_MISMATCH: 'EXECUTION_ENVIRONMENT_WORKFLOW_STEP_RUN_MISMATCH',
} as const

export class ExecutionEnvironmentError extends Error {
  override readonly name = 'ExecutionEnvironmentError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const mapExecutionEnvironmentTemplate = (template: {
  channelId: string | null
  createdAt: Date
  createdByActorId: string
  createdByActorType: string
  description: string | null
  enabled: boolean
  id: string
  image: string | null
  launchConfig: unknown
  mode: 'container' | 'function' | 'vm'
  name: string
  organizationId: string
  pricingConfig: unknown
  projectId: string | null
  provider: 'docker' | 'gcloud'
  teamId: string | null
  updatedAt: Date
}): ExecutionEnvironmentTemplateRecord => ({
  id: template.id,
  organizationId: parseOrganizationId(template.organizationId),
  projectId: template.projectId ?? undefined,
  teamId: template.teamId ?? undefined,
  channelId: parseOptional(template.channelId, parseChannelId),
  name: template.name,
  description: template.description ?? undefined,
  provider: template.provider,
  mode: template.mode,
  image: template.image ?? undefined,
  launchConfig: asObject(template.launchConfig),
  pricingConfig: asObject(template.pricingConfig),
  enabled: template.enabled,
  createdByActorType: template.createdByActorType,
  createdByActorId: template.createdByActorId,
  createdAt: template.createdAt.toISOString(),
  updatedAt: template.updatedAt.toISOString(),
})

export const mapExecutionEnvironmentInstance = (instance: {
  agentId: string | null
  channelId: string | null
  createdAt: Date
  errorMessage: string | null
  id: string
  lastHeartbeatAt: Date | null
  launchConfig: unknown
  launchedByActorId: string
  launchedByActorType: string
  metadata: unknown
  organizationId: string
  projectId: string | null
  providerInstanceRef: string | null
  readyAt: Date | null
  runId: string | null
  startedAt: Date | null
  status: 'failed' | 'pending' | 'provisioning' | 'ready' | 'terminated'
  teamId: string | null
  templateId: string
  terminatedAt: Date | null
  updatedAt: Date
  workflowRunId: string | null
  workflowStepRunId: string | null
}): ExecutionEnvironmentInstanceRecord => ({
  id: instance.id,
  templateId: instance.templateId,
  organizationId: parseOrganizationId(instance.organizationId),
  projectId: instance.projectId ?? undefined,
  teamId: instance.teamId ?? undefined,
  channelId: parseOptional(instance.channelId, parseChannelId),
  workflowRunId: instance.workflowRunId ?? undefined,
  workflowStepRunId: instance.workflowStepRunId ?? undefined,
  runId: parseOptional(instance.runId, parseRunId),
  agentId: parseOptional(instance.agentId, parseAgentId),
  status: instance.status,
  launchedByActorType: instance.launchedByActorType,
  launchedByActorId: instance.launchedByActorId,
  providerInstanceRef: instance.providerInstanceRef ?? undefined,
  launchConfig: asObject(instance.launchConfig),
  metadata: asObject(instance.metadata),
  errorMessage: instance.errorMessage ?? undefined,
  startedAt: instance.startedAt?.toISOString(),
  readyAt: instance.readyAt?.toISOString(),
  terminatedAt: instance.terminatedAt?.toISOString(),
  lastHeartbeatAt: instance.lastHeartbeatAt?.toISOString(),
  createdAt: instance.createdAt.toISOString(),
  updatedAt: instance.updatedAt.toISOString(),
})

const mapExecutionRunner = (runner: {
  capabilities: unknown
  createdAt: Date
  heartbeatAt: Date | null
  id: string
  label: string
  metadata: unknown
  organizationId: string | null
  provider: 'docker' | 'gcloud'
  status: 'active' | 'draining' | 'offline'
  updatedAt: Date
}): ExecutionRunnerRecord => ({
  id: runner.id,
  organizationId: runner.organizationId
    ? parseOrganizationId(runner.organizationId)
    : undefined,
  provider: runner.provider,
  label: runner.label,
  capabilities: asObject(runner.capabilities),
  status: runner.status,
  heartbeatAt: runner.heartbeatAt?.toISOString(),
  metadata: asObject(runner.metadata),
  createdAt: runner.createdAt.toISOString(),
  updatedAt: runner.updatedAt.toISOString(),
})

const mapExecutionLease = (lease: {
  acknowledgedAt: Date | null
  completedAt: Date | null
  createdAt: Date
  expiresAt: Date
  id: string
  instanceId: string
  leaseToken: string
  runnerId: string
  status: 'acknowledged' | 'completed' | 'expired' | 'issued' | 'revoked'
  updatedAt: Date
}): ExecutionLeaseRecord => ({
  id: lease.id,
  instanceId: lease.instanceId,
  runnerId: lease.runnerId,
  status: lease.status,
  leaseToken: lease.leaseToken,
  expiresAt: lease.expiresAt.toISOString(),
  acknowledgedAt: lease.acknowledgedAt?.toISOString(),
  completedAt: lease.completedAt?.toISOString(),
  createdAt: lease.createdAt.toISOString(),
  updatedAt: lease.updatedAt.toISOString(),
})

const mapExecutionUsageLedger = (entry: {
  actorId: string
  actorType: string
  agentId: string | null
  channelId: string | null
  costAmount: Prisma.Decimal | null
  currency: string | null
  id: string
  instanceId: string
  metadata: unknown
  meterType: string
  organizationId: string
  projectId: string | null
  quantity: Prisma.Decimal
  recordedAt: Date
  runId: string | null
  teamId: string | null
  templateId: string
  unitPrice: Prisma.Decimal | null
  workflowRunId: string | null
  workflowStepRunId: string | null
}): ExecutionUsageLedgerRecord => ({
  id: entry.id,
  instanceId: entry.instanceId,
  templateId: entry.templateId,
  organizationId: parseOrganizationId(entry.organizationId),
  projectId: entry.projectId ?? undefined,
  teamId: entry.teamId ?? undefined,
  channelId: parseOptional(entry.channelId, parseChannelId),
  workflowRunId: entry.workflowRunId ?? undefined,
  workflowStepRunId: entry.workflowStepRunId ?? undefined,
  runId: parseOptional(entry.runId, parseRunId),
  agentId: parseOptional(entry.agentId, parseAgentId),
  actorType: entry.actorType,
  actorId: entry.actorId,
  meterType: entry.meterType,
  quantity: entry.quantity.toNumber(),
  unitPrice: entry.unitPrice?.toNumber() ?? undefined,
  costAmount: entry.costAmount?.toNumber() ?? undefined,
  currency: entry.currency ?? undefined,
  metadata: asObject(entry.metadata),
  recordedAt: entry.recordedAt.toISOString(),
})

const validateChannelOwnership = async (
  prisma: Prisma.TransactionClient | PrismaClient,
  visibility: AgentVisibility,
  channelId?: string,
): Promise<void> => {
  if (!channelId) {
    return
  }

  const channel = await prisma.channel.findFirst({
    where: {
      id: channelId,
      organizationId: visibility.organizationId,
      deletedAt: null,
      ...channelInTeamWhere(visibility.teamId, visibility.userId),
      OR: [
        { visibility: 'public' },
        { members: { some: { userId: visibility.userId } } },
      ],
    },
    select: { id: true },
  })

  if (!channel) {
    throw new ExecutionEnvironmentError(
      EXECUTION_ENVIRONMENT_ERROR_CODES.CHANNEL_NOT_FOUND,
      'Execution environment channel not found',
    )
  }
}

type AgentVisibility = {
  organizationId: string
  /** The selected team: a run in another team's room is not a reference here. */
  teamId: string
  userId: string
}

/** An agent of the selected team (or a system agent) this person may see. */
const visibleAgentWhere = (visibility: AgentVisibility): Prisma.AgentWhereInput => ({
  AND: [agentWorkingInTeamWhere(visibility.teamId, visibility.userId), buildAgentVisibilityWhere(visibility)],
})

const visibleRunWhere = (visibility: AgentVisibility): Prisma.RunWhereInput => ({
  agent: visibleAgentWhere(visibility),
  thread: {
    channel: {
      organizationId: visibility.organizationId,
      ...channelInTeamWhere(visibility.teamId, visibility.userId),
      OR: [
        { visibility: 'public' },
        { members: { some: { userId: visibility.userId } } },
      ],
    },
  },
})

const workflowRunVisibleWhere = (visibility: AgentVisibility): Prisma.WorkflowRunWhereInput => ({
  organizationId: visibility.organizationId,
  installation: {
    OR: [
      { teamId: visibility.teamId },
      { teamId: null, channel: { is: channelInTeamWhere(visibility.teamId, visibility.userId) } },
      { teamId: null, channelId: null },
    ],
  },
})

const validateExecutionEnvironmentReferences = async (
  prisma: Prisma.TransactionClient,
  visibility: AgentVisibility,
  input: {
    agentId?: string
    runId?: string
    workflowRunId?: string
    workflowStepRunId?: string
  },
): Promise<void> => {
  if (input.agentId) {
    const agent = await prisma.agent.findFirst({
      where: {
        id: input.agentId,
        organizationId: visibility.organizationId,
        AND: [visibleAgentWhere(visibility)],
      },
      select: { id: true },
    })
    if (!agent) {
      throw new ExecutionEnvironmentError(
        EXECUTION_ENVIRONMENT_ERROR_CODES.AGENT_NOT_FOUND,
        'Execution environment agent not found',
      )
    }
  }

  if (input.runId) {
    const run = await prisma.run.findFirst({
      where: {
        id: input.runId,
        ...visibleRunWhere(visibility),
      },
      select: { id: true },
    })
    if (!run) {
      throw new ExecutionEnvironmentError(
        EXECUTION_ENVIRONMENT_ERROR_CODES.RUN_NOT_FOUND,
        'Execution environment run not found',
      )
    }
  }

  if (input.workflowRunId) {
    const workflowRun = await prisma.workflowRun.findFirst({
      where: {
        id: input.workflowRunId,
        ...workflowRunVisibleWhere(visibility),
      },
      select: { id: true },
    })
    if (!workflowRun) {
      throw new ExecutionEnvironmentError(
        EXECUTION_ENVIRONMENT_ERROR_CODES.WORKFLOW_RUN_NOT_FOUND,
        'Execution environment workflow run not found',
      )
    }
  }

  if (input.workflowStepRunId) {
    const workflowStepRun = await prisma.workflowStepRun.findFirst({
      where: {
        id: input.workflowStepRunId,
        workflowRun: workflowRunVisibleWhere(visibility),
      },
      select: {
        workflowRunId: true,
      },
    })
    if (!workflowStepRun) {
      throw new ExecutionEnvironmentError(
        EXECUTION_ENVIRONMENT_ERROR_CODES.WORKFLOW_STEP_RUN_NOT_FOUND,
        'Execution environment workflow step run not found',
      )
    }
    if (input.workflowRunId && workflowStepRun.workflowRunId !== input.workflowRunId) {
      throw new ExecutionEnvironmentError(
        EXECUTION_ENVIRONMENT_ERROR_CODES.WORKFLOW_STEP_RUN_MISMATCH,
        'Execution environment workflow step run does not belong to the workflow run',
      )
    }
  }
}

export const listExecutionEnvironmentTemplates = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId?: string,
): Promise<ExecutionEnvironmentTemplateRecord[]> => {
  const templates = await prisma.executionEnvironmentTemplate.findMany({
    where: {
      organizationId,
      ...(teamId ? { OR: [{ teamId }, { teamId: null }] } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
  })

  return templates.map(mapExecutionEnvironmentTemplate)
}

export const createExecutionEnvironmentTemplate = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: {
    channelId?: string
    description?: string
    enabled?: boolean
    image?: string
    launchConfig?: Record<string, unknown>
    mode: 'container' | 'function' | 'vm'
    name: string
    pricingConfig?: Record<string, unknown>
    provider: 'docker' | 'gcloud'
  },
): Promise<ExecutionEnvironmentTemplateRecord> => {
  await validateChannelOwnership(
    prisma,
    {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    },
    input.channelId,
  )

  const template = await prisma.executionEnvironmentTemplate.create({
    data: {
      organizationId: actorContext.tenant.organizationId,
      projectId: actorContext.tenant.projectId,
      teamId: actorContext.tenant.teamId,
      channelId: input.channelId,
      name: input.name,
      description: input.description,
      provider: input.provider,
      mode: input.mode,
      image: input.image,
      launchConfig: (input.launchConfig ?? {}) as Prisma.InputJsonValue,
      pricingConfig: (input.pricingConfig ?? {}) as Prisma.InputJsonValue,
      enabled: input.enabled ?? true,
      createdByActorType: actorContext.actor.actorType,
      createdByActorId: actorContext.actor.actorId,
    },
  })

  return mapExecutionEnvironmentTemplate(template)
}

/**
 * The instances the viewer reads: the selected team's — by the team it was
 * started in, else its agent's and run's — never a sibling team's
 * (docs/standards/team-model.md). Usage and leases read through it.
 */
export const instanceVisibleWhere = (visibility: AgentVisibility): Prisma.ExecutionEnvironmentInstanceWhereInput => ({
  organizationId: visibility.organizationId,
  AND: [
    { OR: [{ teamId: visibility.teamId }, { teamId: null, NOT: { agentId: null, runId: null } }] },
    {
      OR: [
        { agentId: null },
        { agent: { is: visibleAgentWhere(visibility) } },
      ],
    },
    {
      OR: [
        { runId: null },
        { run: { is: visibleRunWhere(visibility) } },
      ],
    },
  ],
})

export const listExecutionEnvironmentInstances = async (
  prisma: PrismaClient,
  visibility: AgentVisibility,
  input: {
    workflowRunId?: string
  },
): Promise<ExecutionEnvironmentInstanceRecord[]> => {
  const instances = await prisma.executionEnvironmentInstance.findMany({
    where: {
      ...instanceVisibleWhere(visibility),
      ...(input.workflowRunId ? { workflowRunId: input.workflowRunId } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
  })

  return instances.map(mapExecutionEnvironmentInstance)
}

export const requestExecutionEnvironmentLaunch = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: {
    agentId?: string
    channelId?: string
    launchConfig?: Record<string, unknown>
    runId?: string
    templateId: string
    workflowRunId?: string
    workflowStepRunId?: string
  },
): Promise<ExecutionEnvironmentInstanceRecord | null> => {
  const visibility: AgentVisibility = {
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
  }
  const instance = await prisma.$transaction(async (tx) => {
    const template = await tx.executionEnvironmentTemplate.findFirst({
      where: {
        id: input.templateId,
        organizationId: visibility.organizationId,
        enabled: true,
        OR: [{ teamId: visibility.teamId }, { teamId: null }],
      },
      select: {
        channelId: true,
        id: true,
      },
    })
    if (!template) {
      return null
    }

    await validateChannelOwnership(
      tx,
      visibility,
      input.channelId ?? template.channelId ?? undefined,
    )
    await validateExecutionEnvironmentReferences(tx, visibility, input)

    const instanceRow = await tx.executionEnvironmentInstance.create({
      data: {
        templateId: template.id,
        organizationId: actorContext.tenant.organizationId,
        projectId: actorContext.tenant.projectId,
        teamId: actorContext.tenant.teamId,
        channelId: input.channelId ?? template.channelId,
        workflowRunId: input.workflowRunId,
        workflowStepRunId: input.workflowStepRunId,
        runId: input.runId,
        agentId: input.agentId,
        launchedByActorType: actorContext.actor.actorType,
        launchedByActorId: actorContext.actor.actorId,
        launchConfig: (input.launchConfig ?? {}) as Prisma.InputJsonValue,
      },
    })

    const payload: ExecutionEnvironmentAllocateJobPayload = {
      actorContext,
      instanceId: instanceRow.id,
    }
    await enqueueQueueJob(tx, {
      idempotencyKey: `execution-environment:${instanceRow.id}`,
      payload,
      topic: 'execution.environment.allocate',
    })

    return instanceRow
  })

  return instance ? mapExecutionEnvironmentInstance(instance) : null
}

export const listExecutionUsageLedger = async (
  prisma: PrismaClient,
  visibility: AgentVisibility,
  input: {
    instanceId?: string
    workflowRunId?: string
  },
): Promise<ExecutionUsageLedgerRecord[]> => {
  const entries = await prisma.executionUsageLedger.findMany({
    where: {
      organizationId: visibility.organizationId,
      instance: { is: instanceVisibleWhere(visibility) },
      ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      ...(input.workflowRunId ? { workflowRunId: input.workflowRunId } : {}),
    },
    orderBy: [{ recordedAt: 'desc' }],
  })

  return entries.map(mapExecutionUsageLedger)
}

/**
 * Runners with `organizationId: null` are the instance's own shared host fleet:
 * hostnames, capacity and heartbeats that belong to no tenant. Reading them is
 * therefore an instance-level decision (`User.superAdmin`), the same boundary
 * `GET /api/v1/billing-platform/ops/health` and the `organizationId: null` catalog arm draw. An
 * organisation owner administers exactly one tenant, so by default this returns
 * that tenant's own runners and nothing else.
 */
export const listExecutionRunners = async (
  prisma: PrismaClient,
  organizationId: string,
  options: { includeInstanceFleet: boolean },
): Promise<ExecutionRunnerRecord[]> => {
  const runners = await prisma.executionRunner.findMany({
    where: options.includeInstanceFleet
      ? { OR: [{ organizationId }, { organizationId: null }] }
      : { organizationId },
    orderBy: [{ createdAt: 'desc' }],
  })

  return runners.map(mapExecutionRunner)
}

export const listExecutionLeases = async (
  prisma: PrismaClient,
  visibility: AgentVisibility,
  input: {
    instanceId?: string
  },
): Promise<ExecutionLeaseRecord[]> => {
  const leases = await prisma.executionLease.findMany({
    where: {
      instance: { is: instanceVisibleWhere(visibility) },
      ...(input.instanceId ? { instanceId: input.instanceId } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
  })

  return leases.map(mapExecutionLease)
}
