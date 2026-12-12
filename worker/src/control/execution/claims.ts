import { QueueRetryAfterError } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { type PrismaClient } from '@prisma/client'
import { DEFAULT_LEASE_TTL_MS, DEFAULT_RUNNER_STALE_MS, selectRunner } from './leases.js'
import { mergeMetadata } from './metadata.js'
import { asObject, parseString } from './stored-json.js'
import type { ProvisioningContext, TerminationContext } from './types.js'

export const loadProvisioningContext = async (
  prisma: PrismaClient,
  instanceId: string,
  runnerLabelPrefix: string,
): Promise<ProvisioningContext | null> => {
  const now = new Date()

  return prisma.$transaction(async (tx) => {
    // Serialize selection and generation changes. A current lease survives
    // redelivery, including while its provider call is still in flight.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext('execution_environment_instance'),
        hashtext(${instanceId})
      )
    `

    const instance = await tx.executionEnvironmentInstance.findUnique({
      where: { id: instanceId },
      include: {
        template: {
          select: {
            id: true,
            image: true,
            launchConfig: true,
            mode: true,
            pricingConfig: true,
            provider: true,
          },
        },
      },
    })
    if (!instance) {
      return null
    }
    if (!['pending', 'provisioning'].includes(instance.status)) {
      return null
    }

    if (instance.status === 'provisioning') {
      // An expired generation cannot later commit or expire its successor.
      await tx.executionLease.updateMany({ where: {
        instanceId, status: { in: ['issued', 'acknowledged'] }, expiresAt: { lte: now },
      }, data: { status: 'revoked', completedAt: now } })
      if (await tx.executionLease.count({ where: { instanceId, status: { in: ['issued', 'acknowledged'] } } })) {
        throw new QueueRetryAfterError('EXECUTION_ALLOCATION_IN_PROGRESS', 5_000)
      }
    }

    // Termination and expiry can change the instance while this claim waits
    // for a lease. Take the resource lock after the lease, as settlement does.
    const claimable = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM execution_environment_instances WHERE id = ${instanceId}::uuid
        AND status IN ('pending', 'provisioning') AND metadata->>'terminationRequestedAt' IS NULL FOR UPDATE
    `
    if (!claimable.length) return null

    const runner = await selectRunner(tx, {
      organizationId: instance.organizationId,
      provider: instance.template.provider,
      runnerLabelPrefix,
    })
    if (!runner) {
      const remoteRunner = await tx.executionRunner.findFirst({
        where: {
          provider: instance.template.provider,
          status: 'active',
          heartbeatAt: {
            gt: new Date(Date.now() - DEFAULT_RUNNER_STALE_MS),
          },
          OR: [{ organizationId: instance.organizationId }, { organizationId: null }],
        },
        select: { id: true },
      })

      if (remoteRunner) {
        throw new QueueRetryAfterError('EXECUTION_RUNNER_NOT_LOCAL', 5_000)
      }

      await tx.executionEnvironmentInstance.update({
        where: { id: instance.id },
        data: {
          status: 'failed',
          errorMessage: `NO_${instance.template.provider.toUpperCase()}_RUNNER`,
          startedAt: instance.startedAt ?? now,
          lastHeartbeatAt: now,
        },
      })
      return null
    }

    const daemonId = parseString(asObject(runner.metadata)['dockerDaemonId'])
    const owner = mergeMetadata(instance.metadata, {
      runnerId: runner.id, runnerLabel: runner.label, ...(daemonId ? { dockerDaemonId: daemonId } : {}),
    })
    await tx.executionEnvironmentInstance.update({
      where: { id: instance.id },
      data: {
        status: 'provisioning',
        startedAt: instance.startedAt ?? now,
        lastHeartbeatAt: now,
        metadata: owner,
      },
    })

    const lease = await tx.executionLease.create({
      data: {
        expiresAt: new Date(now.getTime() + DEFAULT_LEASE_TTL_MS),
        instanceId: instance.id,
        leaseToken: randomUUID(),
        runnerId: runner.id,
        status: 'issued',
      },
    })

    return {
      instance: { ...instance, metadata: owner },
      leaseId: lease.id,
      runnerId: runner.id,
    }
  })
}

export const loadTerminationContext = async (
  prisma: PrismaClient,
  instanceId: string,
): Promise<TerminationContext | null> =>
  prisma.executionEnvironmentInstance
    .findUnique({
      where: { id: instanceId },
      include: {
        template: {
          select: {
            id: true,
            image: true,
            launchConfig: true,
            mode: true,
            pricingConfig: true,
            provider: true,
          },
        },
      },
    })
    .then((instance) => (instance ? { instance } : null))
