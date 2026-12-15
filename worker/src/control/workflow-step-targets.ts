import { Prisma } from '@prisma/client'
import {
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

export class WorkflowTargetUnavailableError extends Error {}

export const parseWorkflowStartedByActorType = (
  value: string,
): 'agent' | 'service' | 'user' => {
  if (value === 'agent' || value === 'service' || value === 'user') {
    return value
  }

  throw new Error(`WORKFLOW_ACTOR_TYPE_INVALID:${value}`)
}

export const buildWorkflowExecutionActorContext = (input: {
  channelId?: string | null
  organizationId: string
  projectId?: string | null
  stepRunId: string
  teamId?: string | null
  workflowRunId: string
  workflowStartedByActorId: string
  workflowStartedByActorType: string
}): AuthorizedActionContext => ({
  actor: {
    actorId: input.workflowStartedByActorId,
    actorType: parseWorkflowStartedByActorType(input.workflowStartedByActorType),
  },
  tenant: {
    organizationId: parseOrganizationId(input.organizationId),
    ...(input.projectId ? { projectId: parseProjectId(input.projectId) } : {}),
    ...(input.teamId ? { teamId: parseTeamId(input.teamId) } : {}),
    ...(input.channelId ? { channelId: parseChannelId(input.channelId) } : {}),
  },
  actionContext: {
    requestId: `workflow-environment:${input.stepRunId}`,
    correlationId: input.workflowRunId,
    ...(input.channelId ? { channelId: parseChannelId(input.channelId) } : {}),
    purpose: 'workflow.environment.allocate',
    sessionId: input.workflowRunId,
  },
})

export const createWorkflowMailboxMessage = async (
  prisma: Prisma.TransactionClient,
  input: {
    actorId: string
    actorType: 'agent' | 'service' | 'user'
    body: string
    channelId?: string | null
    fromAgentId?: string | null
    organizationId: string
    subject?: string
    threadId?: string
    toAgentId: string
    workflowRunId: string
    workflowStepRunId: string
  },
): Promise<{ id: string }> => {
  const correlationId = `workflow-step:${input.workflowStepRunId}`

  try {
    return await prisma.agentMailboxMessage.create({
      data: {
        organizationId: input.organizationId,
        workflowRunId: input.workflowRunId,
        workflowStepRunId: input.workflowStepRunId,
        actorId: input.actorId,
        actorType: input.actorType,
        fromAgentId: input.fromAgentId ?? undefined,
        toAgentId: input.toAgentId,
        channelId: input.channelId ?? undefined,
        threadId: input.threadId,
        subject: input.subject,
        body: input.body,
        correlationId,
      },
      select: { id: true },
    })
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const existing = await prisma.agentMailboxMessage.findFirst({
        where: {
          organizationId: input.organizationId,
          toAgentId: input.toAgentId,
          correlationId,
        },
        select: { id: true },
      })
      if (existing) {
        return existing
      }
    }
    throw error
  }
}

// W28: the agent_task target check runs INSIDE the mailbox transaction (a
// channel or binding deleted between a pre-check and the insert was a race)
// and fails with one org-generic message — the old per-check error strings
// confirmed or denied the existence of channel, thread and binding ids
// across the org boundary. Locked (FOR UPDATE) inside the tx so a
// concurrent unbind/delete cannot slip between the read and the insert.
export const assertWorkflowAgentTaskTargetInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    channelId: string
    organizationId: string
    threadId?: string
    toAgentId: string
  },
): Promise<void> => {
  // Sequential, in a fixed lock order (channel → binding → thread) so two
  // concurrent runs cannot deadlock against each other.
  const channels = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM channels
    WHERE id = ${input.channelId}::uuid
      AND organization_id = ${input.organizationId}::uuid
      AND system_channel_type IS NULL
    FOR UPDATE
  `
  const bindings =
    channels.length > 0
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT ab.id FROM agent_bindings ab
          JOIN agents a ON a.id = ab.agent_id AND a.agent_kind = 'shared'
          WHERE ab.agent_id = ${input.toAgentId}::uuid
            AND ab.channel_id = ${input.channelId}::uuid
          FOR UPDATE OF ab
        `
      : []
  const threads =
    channels.length > 0 && input.threadId
      ? await tx.$queryRaw<Array<{ id: string }>>`
          SELECT t.id FROM threads t
          WHERE t.id = ${input.threadId}::uuid
            AND t.channel_id = ${input.channelId}::uuid
          FOR UPDATE OF t
        `
      : input.threadId
        ? []
        : [{ id: '' }]

  if (
    channels.length === 0 ||
    bindings.length === 0 ||
    threads.length === 0
  ) {
    // Org-generic on purpose: which leg failed must not leak whether the
    // referenced channel/thread/binding exists in another organization.
    throw new WorkflowTargetUnavailableError('Agent task target is unavailable for this workflow run.')
  }
}

export const validateWorkflowEnvironmentLaunch = async (
  prisma: Prisma.TransactionClient,
  input: {
    channelId?: string
    organizationId: string
    templateId: string
  },
): Promise<{
    template: {
      id: string
      mode: 'container' | 'function' | 'vm'
      provider: 'docker' | 'gcloud'
    }
  }> => {
  const template = await prisma.executionEnvironmentTemplate.findFirst({
    where: {
      id: input.templateId,
      organizationId: input.organizationId,
      enabled: true,
    },
    select: {
      id: true,
      mode: true,
      provider: true,
    },
  })
  if (!template) {
    throw new WorkflowTargetUnavailableError('WORKFLOW_ENVIRONMENT_TEMPLATE_NOT_FOUND')
  }

  if (input.channelId) {
    const channel = await prisma.channel.findFirst({
      where: {
        id: input.channelId,
        organizationId: input.organizationId,
      },
      select: { id: true },
    })
    if (!channel) {
      throw new WorkflowTargetUnavailableError('WORKFLOW_ENVIRONMENT_CHANNEL_NOT_FOUND')
    }
  }

  return { template }
}
