import type { PrismaClient } from '@prisma/client'
import { ExecutorMonitorSnapshotSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import { decryptExecutorCommandJson } from './executor-command-codec.js'
import { getExecutorForUser } from './executor-records.js'

/** Ordinary machine visibility does not disclose the pairing owner's personal provider accounts. */
export const readExecutorMonitor = async (
  prisma: PrismaClient, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  executorId: string, now = new Date(),
) => {
  const found = await getExecutorForUser(prisma, actor, executorId)
  if (!found) return null
  const row = await prisma.executor.findUnique({ where: { id: executorId },
    select: { monitorCiphertext: true, monitorObservedAt: true } })
  const subscriptionsVisible = found.executor.pairedByViewer === true
  const parsed = row?.monitorCiphertext
    ? ExecutorMonitorSnapshotSchema.safeParse(decryptExecutorCommandJson(encryption, row.monitorCiphertext)) : null
  const online = (found.executor.status === 'online' || found.executor.status === 'draining')
    && Boolean(found.executor.lastSeenAt && now.getTime() - Date.parse(found.executor.lastSeenAt) < 60_000)
  const snapshot = parsed?.success ? parsed.data : null
  return {
    online, subscriptionsVisible,
    stale: !online || !snapshot || now.getTime() - Date.parse(snapshot.capturedAt) > 30_000,
    snapshot: snapshot ? { ...snapshot, subscriptions: subscriptionsVisible ? snapshot.subscriptions : [] } : null,
  }
}
