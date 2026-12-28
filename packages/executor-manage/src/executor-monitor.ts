import type { Prisma, PrismaClient } from '@prisma/client'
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
  now: Date, encryption?: EncryptionKeyRingInput, privateT3 = false,
) => {
  const capturedAt = input.monitor ? new Date(input.monitor.capturedAt) : null
  const limit = Date.parse(input.observedAt) + 5_000
  const devAt = input.monitor?.dev ? Date.parse(input.monitor.dev.capturedAt) : null
  if (capturedAt && capturedAt.getTime() > limit || devAt !== null && devAt > limit) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.HEARTBEAT_STALE, 'Monitor sample is from the future.')
  }
  const watching = Boolean(executor.monitorRequestedUntil && executor.monitorRequestedUntil > now)
  if (input.monitor && watching && !encryption) throw new Error('Monitor encryption is not configured.')
  const { dev, ...legacy } = input.monitor ?? {}
  const allowancesAllowed = privateT3 && input.monitorVersion === 1
  const safeDev = dev && { ...dev }
  if (safeDev && !allowancesAllowed) delete safeDev.t3Allowances
  return {
    data: watching && input.monitor && capturedAt && encryption
      && (!executor.monitorObservedAt || capturedAt > executor.monitorObservedAt) ? {
        monitorCiphertext: encryptExecutorCommandJson(encryption, { ...legacy, ci: undefined }),
        devMonitorCiphertext: safeDev ? encryptExecutorCommandJson(encryption, safeDev) : null,
        monitorObservedAt: capturedAt,
      } : {},
    response: input.monitorVersion === 1 ? { devMonitorSupported: true as const,
      ...(allowancesAllowed ? { t3AllowancesSupported: true as const } : {}), monitorRequest: watching
      ? { expiresAt: executor.monitorRequestedUntil!.toISOString() } : null } : {},
  }
}

/** Callers pass only machine IDs from their authorised, selected-team read. */
export async function requestExecutorMonitor(db: Pick<Prisma.TransactionClient, 'executor'>,
  ids: string[], now: Date, ttl = EXECUTOR_MONITOR_VIEW_TTL_MS) {
  if (!ids.length) return
  const deadline = new Date(now.getTime() + ttl)
  await db.executor.updateMany({ where: {
    id: { in: ids }, removedAt: null, status: { in: ['online', 'draining'] },
    OR: [{ monitorRequestedUntil: null }, { monitorRequestedUntil: { lt: deadline } }],
  }, data: { monitorRequestedUntil: deadline } })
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
  await requestExecutorMonitor(prisma, [executorId], now)
  const subscriptionsVisible = found.executor.pairedByViewer === true
  let parsed
  if (row?.monitorCiphertext) try {
    parsed = ExecutorMonitorSnapshotSchema.safeParse(decryptExecutorCommandJson(encryption, row.monitorCiphertext))
  } catch { /* An unreadable observation cannot establish current machine state. */ }
  const online = (found.executor.status === 'online' || found.executor.status === 'draining')
    && Boolean(found.executor.lastSeenAt && now.getTime() - Date.parse(found.executor.lastSeenAt) < 60_000)
  const snapshot = parsed?.success ? parsed.data : null
  return {
    online, subscriptionsVisible,
    stale: !online || !snapshot || now.getTime() - Date.parse(snapshot.capturedAt) > 30_000,
    snapshot: snapshot ? { ...snapshot, ci: undefined, dev: undefined,
      subscriptions: subscriptionsVisible ? snapshot.subscriptions : [],
      ...(subscriptionsVisible ? {} : { subscriptionsIncomplete: undefined }) } : null,
  }
}
