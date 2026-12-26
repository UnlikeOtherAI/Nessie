import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  ExecutionEnvironmentTerminateJobPayload,
} from '@nessie/schemas'
import type { ExecutionEnvironmentInstanceRecord } from '../contracts/execution.js'
import { enqueueQueueJob, selectedTeamIdOf } from '@nessie/db'
import { instanceVisibleWhere, mapExecutionEnvironmentInstance } from './execution-environments.js'

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const requestExecutionEnvironmentTermination = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: {
    instanceId: string
  },
): Promise<ExecutionEnvironmentInstanceRecord | null> => {
  const instance = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM execution_environment_instances
      WHERE id = ${input.instanceId}::uuid AND organization_id = ${actorContext.tenant.organizationId}::uuid FOR UPDATE`
    const existing = await tx.executionEnvironmentInstance.findFirst({
      where: {
        id: input.instanceId,
        ...instanceVisibleWhere({
          organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          userId: actorContext.actor.actorId,
        }),
      },
    })
    if (!existing) {
      return null
    }

    if (existing.status === 'terminated') {
      return existing
    }

    const metadata = asObject(existing.metadata)
    const baseKey = `execution-environment:terminate:${existing.id}`
    const previousKey = typeof metadata.terminationJobKey === 'string' ? metadata.terminationJobKey : baseKey
    const previous = await tx.queueJob.findFirst({
      where: { idempotencyKey: previousKey }, select: { status: true },
    })
    const settledUnverified = existing.status === 'failed' && metadata.terminationUnverifiedAt && !metadata.terminationRequestedAt
    if (!settledUnverified && (previous?.status === 'pending' || previous?.status === 'processing')) return existing
    const key = previous ? `${baseKey}:${randomUUID()}` : previousKey
    const updated = await tx.executionEnvironmentInstance.update({
      where: { id: existing.id },
      data: {
        metadata: {
          ...metadata,
          terminationJobKey: key,
          terminationRequestedAt: new Date().toISOString(),
          terminationRequestedBy: {
            actorId: actorContext.actor.actorId,
            actorType: actorContext.actor.actorType,
          },
        } as Prisma.InputJsonValue,
      },
    })

    const payload: ExecutionEnvironmentTerminateJobPayload = {
      actorContext,
      instanceId: existing.id,
    }
    await enqueueQueueJob(tx, {
      idempotencyKey: key,
      payload,
      topic: 'execution.environment.terminate',
    })

    return updated
  })

  return instance ? mapExecutionEnvironmentInstance(instance) : null
}
