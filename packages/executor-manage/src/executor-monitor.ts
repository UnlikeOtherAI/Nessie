import type { PrismaClient } from '@prisma/client'
import { EXECUTOR_MONITOR_VIEW_TTL_MS, ExecutorMonitorSnapshotSchema,
  type ExecutorMonitorSnapshot, type AuthorizedActionContext } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { getExecutorForUser } from './executor-records.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

/** Called only after heartbeat signature/epoch admission. Idle reports never reach storage. */
export const prepareExecutorMonitorHeartbeat = (
  executor: { monitorObservedAt: Date | null; monitorRequestedUntil: Date | null },
  input: { monitor?: ExecutorMonitorSnapshot; monitorVersion?: 1; observedAt: string },
  now: Date, encryption?: EncryptionKeyRingInput,
) => {
  const capturedAt = input.monitor ? new Date(input.monitor.capturedAt) : null
  if (capturedAt && capturedAt.getTime() > Date.parse(input.observedAt) + 5_000) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.HEARTBEAT_STALE, 'Monitor sample is from the future.')
  }
  const watching = Boolean(executor.monitorRequestedUntil && executor.monitorRequestedUntil > now)
  if (input.monitor && watching && !encryption) throw new Error('Monitor encryption is not configured.')
  return {
    data: watching && input.monitor && capturedAt && encryption
      && (!executor.monitorObservedAt || capturedAt > executor.monitorObservedAt) ? {
        monitorCiphertext: encryptExecutorCommandJson(encryption, { ...input.monitor, ci: undefined }),
        monitorObservedAt: capturedAt,
      } : {},
    response: input.monitorVersion === 1 ? { monitorRequest: watching
      ? { expiresAt: executor.monitorRequestedUntil!.toISOString() } : null } : {},
  }
}

/** Ordinary machine visibility does not disclose the pairing owner's personal provider accounts. */
export const readExecutorMonitor = async (
  prisma: PrismaClient, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  executorId: string, now = new Date(),
) => {
  const found = await getExecutorForUser(prisma, actor, executorId)
  if (!found) return null
  const row = await prisma.executor.findUnique({ where: { id: executorId },
    select: { monitorCiphertext: true, monitorObservedAt: true } })
  const deadline = new Date(now.getTime() + EXECUTOR_MONITOR_VIEW_TTL_MS)
  // One aggregate viewing lease for this computer; later viewers only extend it.
  await prisma.executor.updateMany({ where: { id: executorId, removedAt: null, status: { not: 'revoked' },
    OR: [{ monitorRequestedUntil: null }, { monitorRequestedUntil: { lt: deadline } }] },
  data: { monitorRequestedUntil: deadline } })
  const subscriptionsVisible = found.executor.pairedByViewer === true
  const parsed = row?.monitorCiphertext
    ? ExecutorMonitorSnapshotSchema.safeParse(decryptExecutorCommandJson(encryption, row.monitorCiphertext)) : null
  const online = (found.executor.status === 'online' || found.executor.status === 'draining')
    && Boolean(found.executor.lastSeenAt && now.getTime() - Date.parse(found.executor.lastSeenAt) < 60_000)
  const snapshot = parsed?.success ? parsed.data : null
  return {
    online, subscriptionsVisible,
    stale: !online || !snapshot || now.getTime() - Date.parse(snapshot.capturedAt) > 30_000,
    snapshot: snapshot ? { ...snapshot, ci: undefined,
      subscriptions: subscriptionsVisible ? snapshot.subscriptions : [],
      ...(subscriptionsVisible ? {} : { subscriptionsIncomplete: undefined }) } : null,
  }
}
