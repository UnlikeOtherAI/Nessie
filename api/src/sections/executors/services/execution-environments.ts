import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  ExecutionEnvironmentAllocateJobPayload,
} from '@nessie/schemas'
import { enqueueQueueJob } from '@nessie/db'
import { buildAgentVisibilityWhere } from '@nessie/team-admin'

import type {
  ExecutionEnvironmentInstanceRecord,
  ExecutionEnvironmentTemplateRecord,
  ExecutionLeaseRecord,
  ExecutionRunnerRecord,
  ExecutionUsageLedgerRecord,
} from '../contracts/execution.js'
import {
  mapExecutionEnvironmentInstance,
  mapExecutionEnvironmentTemplate,
  mapExecutionLease,
  mapExecutionRunner,
  mapExecutionUsageLedger,
} from './execution-environment-mappers.js'

export { mapExecutionEnvironmentInstance } from './execution-environment-mappers.js'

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

const validateChannelOwnership = async (
  prisma: Prisma.TransactionClient | PrismaClient,
  organizationId: string,
  channelId?: string,
): Promise<void> => {
  if (!channelId) {
    return
  }

  const channel = await prisma.channel.findFirst({
    where: {
      id: channelId,
      organizationId,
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
  userId: string
}

const visibleRunWhere = (visibility: AgentVisibility): Prisma.RunWhereInput => ({
  agent: buildAgentVisibilityWhere(visibility),
  thread: {
    channel: {
      organizationId: visibility.organizationId,
      OR: [
        { visibility: 'public' },
        { members: { some: { userId: visibility.userId } } },
      ],
    },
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
        AND: [buildAgentVisibilityWhere(visibility)],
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
        organizationId: visibility.organizationId,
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
        workflowRun: {
          organizationId: visibility.organizationId,
        },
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
): Promise<ExecutionEnvironmentTemplateRecord[]> => {
  const templates = await prisma.executionEnvironmentTemplate.findMany({
    where: { organizationId },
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
    actorContext.tenant.organizationId,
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

export const listExecutionEnvironmentInstances = async (
  prisma: PrismaClient,
  visibility: AgentVisibility,
  input: {
    workflowRunId?: string
  },
): Promise<ExecutionEnvironmentInstanceRecord[]> => {
  const instances = await prisma.executionEnvironmentInstance.findMany({
    where: {
      organizationId: visibility.organizationId,
      ...(input.workflowRunId ? { workflowRunId: input.workflowRunId } : {}),
      AND: [
        {
          OR: [
            { agentId: null },
            { agent: { is: buildAgentVisibilityWhere(visibility) } },
          ],
        },
        {
          OR: [
            { runId: null },
            { run: { is: visibleRunWhere(visibility) } },
          ],
        },
      ],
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
  const instance = await prisma.$transaction(async (tx) => {
    const template = await tx.executionEnvironmentTemplate.findFirst({
      where: {
        id: input.templateId,
        organizationId: actorContext.tenant.organizationId,
        enabled: true,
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
      actorContext.tenant.organizationId,
      input.channelId ?? template.channelId ?? undefined,
    )
    await validateExecutionEnvironmentReferences(tx, {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    }, input)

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
  organizationId: string,
  input: {
    instanceId?: string
    workflowRunId?: string
  },
): Promise<ExecutionUsageLedgerRecord[]> => {
  const entries = await prisma.executionUsageLedger.findMany({
    where: {
      organizationId,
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
 * `GET /api/ops/health` and the `organizationId: null` catalog arm draw. An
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
  organizationId: string,
  input: {
    instanceId?: string
  },
): Promise<ExecutionLeaseRecord[]> => {
  const leases = await prisma.executionLease.findMany({
    where: {
      instance: {
        organizationId,
      },
      ...(input.instanceId ? { instanceId: input.instanceId } : {}),
    },
    orderBy: [{ createdAt: 'desc' }],
  })

  return leases.map(mapExecutionLease)
}
