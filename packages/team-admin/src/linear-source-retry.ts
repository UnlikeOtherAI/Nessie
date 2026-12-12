import type { PrismaClient } from '@prisma/client'
import { PreparedUoaReadExpired } from '@nessie/runtime'
import { setTimeout as delay } from 'node:timers/promises'

export class LinearSourceContentionError extends Error {
  constructor() { super('LINEAR_SOURCE_BUSY_RETRY') }
}
export const LINEAR_SOURCE_RETRY_LIMIT = 64
export const LINEAR_SOURCE_RETRY_WINDOW_MS = 20_000

export const isLinearSourceLockUnavailable = (cause: unknown): boolean => {
  if (!cause || typeof cause !== 'object') return false
  const error = cause as { code?: unknown; meta?: { code?: unknown } }
  return error.code === '55P03' || error.code === 'P2010' && error.meta?.code === '55P03'
}
export const isLinearSourceReadRetry = (cause: unknown): boolean =>
  cause instanceof PreparedUoaReadExpired || isLinearSourceLockUnavailable(cause)
  || cause instanceof Error && cause.message === 'LINEAR_SOURCE_CHANGED_RETRY'

/** Wait only on the source fence, in a separate transaction holding no task/project/pool locks.
 * No authority is acquired here. The caller prepares a fresh canonical read after this probe releases. */
export const waitForLinearSourceRetry = async (
  prisma: PrismaClient, sourceId: string, cause: unknown, startedAt: number,
): Promise<boolean> => {
  if (Date.now() - startedAt >= LINEAR_SOURCE_RETRY_WINDOW_MS) throw new LinearSourceContentionError()
  if (!isLinearSourceLockUnavailable(cause)) { await delay(25); return true }
  while (Date.now() - startedAt < LINEAR_SOURCE_RETRY_WINDOW_MS) {
    const remaining = LINEAR_SOURCE_RETRY_WINDOW_MS - (Date.now() - startedAt)
    try {
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', ${`${Math.min(500, remaining)}ms`}, true)`
        await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${sourceId}::uuid FOR NO KEY UPDATE`
      }, { timeout: 1_500 })
      return true
    } catch (error) {
      if (!isLinearSourceLockUnavailable(error)) throw error
      await delay(25)
    }
  }
  throw new LinearSourceContentionError()
}
