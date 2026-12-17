import type { PrismaClient } from '@prisma/client'
import type { SyncResult } from '@nessie/comms-connect'
import { dispatchEmailArrivals, type ArrivalConnection } from './comms-arrival-triggers.js'
import { mailArrivalReceipt } from './comms-mail-receipt.js'
import { persistNormalizedEvents, recordSubscriptions } from './comms-persistence.js'
import { dispatchSlackArrivals } from './slack-arrival-triggers.js'
import type { SyncPhase } from './comms-sync-checkpoint.js'

type PageClient = Pick<PrismaClient,
  'agentTrigger' | 'commsEvent' | 'commsResource' | 'commsSubscription' | 'commsSyncJob' | '$executeRaw'>

/** Native mail and Slack receipts, durable arrival wakes and provider page progress
 * are one commit. UI delivery is outside this transaction and is never authority. */
export const persistCommsSyncPage = async (
  prisma: PrismaClient,
  connection: ArrivalConnection & { provider: 'google' | 'microsoft' | 'slack' },
  jobId: string,
  phase: SyncPhase,
  result: SyncResult,
): Promise<void> => {
  const nativeMail = connection.provider === 'google' || connection.provider === 'microsoft'
  const slack = connection.provider === 'slack' && connection.teamId
    ? { ...connection, teamId: connection.teamId } : null
  const write = async (client: PageClient): Promise<void> => {
    const persisted = await persistNormalizedEvents(client,
      { connectionId: connection.id, organizationId: connection.organizationId },
      nativeMail ? result.events.map(mailArrivalReceipt) : result.events)
    // Historical imports stay inert. A duplicate receipt never creates a wake.
    if (phase !== 'history' && persisted.inserted > 0) {
      const originals = new Map(result.events.map((event) => [event.canonicalMessageId, event]))
      const inserted = persisted.insertedEvents.flatMap((receipt) => {
        const original = originals.get(receipt.canonicalMessageId)
        return original ? [original] : []
      })
      await dispatchEmailArrivals(client, connection, inserted)
      if (slack) await dispatchSlackArrivals(client, slack, inserted)
    }
    if (result.subscriptions?.length) await recordSubscriptions(client, connection, result.subscriptions)
    const checkpoint = result.checkpoint
    await client.commsSyncJob.update({ where: { id: jobId }, data: {
      cursor: checkpoint.cursor ?? null,
      oldestImportedAt: checkpoint.oldestImportedAt ? new Date(checkpoint.oldestImportedAt) : null,
      newestImportedAt: checkpoint.newestImportedAt ? new Date(checkpoint.newestImportedAt) : null,
      status: 'running',
    } })
  }
  if (nativeMail || slack) await prisma.$transaction(write)
  else await write(prisma)
}
