import type { PrismaClient } from '@prisma/client'
import {
  isMailServiceUnavailable,
  needsReauthorization,
  resolveConnector,
  type CommsProviderId,
} from '@nessie/comms-connect'
import {
  commsMailSyncEnabled,
  disableCommsConnectionCapability,
  loadCommsSyncCredential,
} from '@nessie/team-admin'
import { authorizeCurrentCommsSync } from './comms-sync-authority.js'
import { enqueueQueueJob } from '@nessie/db'
import { COMMS_SYNC_INCREMENTAL_TOPIC } from '@nessie/schemas'
import type { CommsSubscriptionsRenewJobPayload } from '@nessie/schemas'
import { recordSubscriptions } from './comms-persistence.js'
import { claimCommsSync, releaseCommsSync, renewCommsSyncClaim } from './comms-sync-claim.js'

/** Recreate lost watches and renew daily; events never replace reconciliation. */
export const renewCommsSubscriptions = async (
  deps: { prisma: PrismaClient; humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission; resolveEntitlements?: typeof import('@nessie/runtime').resolveLiveEntitlementDecision; encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput },
  payload: CommsSubscriptionsRenewJobPayload,
): Promise<void> => {
  const now = new Date()
  const connections = await deps.prisma.commsConnection.findMany({
    where: {
      ...(payload.connectionId ? { id: payload.connectionId } : {}),
      provider: { in: ['google', 'microsoft'] }, status: 'active',
      OR: [
        { subscriptions: { none: { status: 'active' } } },
        { subscriptions: { some: {
          OR: [{ expiresAt: { lte: new Date(now.getTime() + (payload.withinMs ?? 60 * 60_000)) } },
            { updatedAt: { lte: new Date(now.getTime() - 24 * 60 * 60_000) } }],
        } } },
      ],
    },
    include: { subscriptions: { where: { status: 'active' } } },
  })
  for (const connection of connections) {
    if (!commsMailSyncEnabled(connection)) continue
    if (!await authorizeCurrentCommsSync(deps, connection)) continue
    const claimId = await claimCommsSync(deps.prisma, connection.id)
    if (!claimId) continue
    try {
      const connector = resolveConnector(connection.provider as CommsProviderId)
      const context = await loadCommsSyncCredential(deps.prisma, {
        connectionId: connection.id, encryptionSecret: deps.encryptionSecret,
      })
      await renewCommsSyncClaim(deps.prisma, connection.id, claimId)
      if (!await authorizeCurrentCommsSync(deps, connection)) continue
      const descriptors = await connector.renewSubscriptions({ ...context,
        subscriptions: connection.subscriptions.map((row) => ({
          externalSubscriptionId: row.externalSubscriptionId,
          expiresAt: row.expiresAt.toISOString(), ...(row.clientState ? { clientState: row.clientState } : {}),
        })),
      })
      if (!await authorizeCurrentCommsSync(deps, connection)) continue
      await renewCommsSyncClaim(deps.prisma, connection.id, claimId)
      await recordSubscriptions(deps.prisma, connection, descriptors)
      if (descriptors.length > 0 && connection.subscriptions.length === 0) await enqueueQueueJob(deps.prisma, {
        topic: COMMS_SYNC_INCREMENTAL_TOPIC, payload: { connectionId: connection.id, reconcile: true },
        idempotencyKey: `comms-watch-initial:${connection.id}:${descriptors[0]?.expiresAt}`,
      })
      if (descriptors.length > 0) await deps.prisma.commsSubscription.updateMany({
        where: {
          connectionId: connection.id, status: 'active',
          externalSubscriptionId: { notIn: descriptors.map((row) => row.externalSubscriptionId) },
        }, data: { status: 'expired' },
      })
    } catch (error) {
      if (needsReauthorization(error)) await deps.prisma.commsConnection.updateMany({
        where: { id: connection.id, status: 'active' }, data: { status: 'needs_reauthorization' },
      })
      else if (connection.provider === 'google' && isMailServiceUnavailable(error)) {
        await disableCommsConnectionCapability(deps.prisma, connection.id, 'gmail.read')
      }
      console.warn(`[comms-sync] watch renewal unavailable for connection ${connection.id}`)
    } finally { await releaseCommsSync(deps.prisma, connection.id, claimId) }
  }
}
