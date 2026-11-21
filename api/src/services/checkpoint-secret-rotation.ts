import { Prisma, type PrismaClient } from '@prisma/client'
import {
  checkpointPurpose, decodeCheckpointState, encodeCheckpointState, type EncryptionKeyRingInput,
} from '@nessie/runtime'
import { countsFor, rotatePages, type AtRestSecretRotationResult } from './at-rest-secret-rotation-core.js'

type WorkerKey = { runId: string; workerKey: string }

export const rotateCheckpointSecrets = async (
  prisma: Pick<PrismaClient, 'runCheckpoint' | 'runWorkerContext'>,
  encryption: EncryptionKeyRingInput,
  result: AtRestSecretRotationResult,
  options: { batchSize: number; runIds?: readonly string[] },
): Promise<void> => {
  const runScope = options.runIds ? { in: [...options.runIds] } : {}
  const present = { crashState: { not: Prisma.AnyNull } }
  const replacement = async (json: Prisma.JsonValue, archive: Uint8Array | null, purpose: string) => {
    const state = await decodeCheckpointState(json, archive, purpose, encryption)
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid checkpoint state')
    return encodeCheckpointState(state, purpose, encryption)
  }

  // Page only identifiers. Fetch and re-seal one potentially large archive at a time.
  await rotatePages(
    'run_checkpoints',
    async after => (await prisma.runCheckpoint.findMany({
      where: { runId: { ...runScope, ...(after ? { gt: after } : {}) },
        OR: [present, { crashStateArchive: { not: null } }] },
      select: { runId: true }, orderBy: { runId: 'asc' }, take: options.batchSize,
    })).map(({ runId }) => ({ id: runId, row: runId })),
    async runId => {
      const row = await prisma.runCheckpoint.findUnique({
        where: { runId }, select: { crashState: true, crashStateArchive: true },
      })
      if (!row || (row.crashState === null && row.crashStateArchive === null)) return false
      const archive = await replacement(row.crashState, row.crashStateArchive, checkpointPurpose(runId))
      const updated = await prisma.runCheckpoint.updateMany({
        where: { runId, crashState: { equals: row.crashState ?? Prisma.AnyNull },
          crashStateArchive: row.crashStateArchive },
        data: { crashState: Prisma.DbNull, crashStateArchive: archive },
      })
      return updated.count === 1
    },
    countsFor(result, 'run_checkpoints'),
  )

  await rotatePages<WorkerKey, WorkerKey>(
    'run_worker_contexts',
    async after => (await prisma.runWorkerContext.findMany({
      where: { runId: runScope, OR: [present, { crashArchive: { not: null } }],
        ...(after ? { AND: [{ OR: [{ runId: { gt: after.runId } },
          { runId: after.runId, workerKey: { gt: after.workerKey } }] }] } : {}) },
      select: { runId: true, workerKey: true },
      orderBy: [{ runId: 'asc' }, { workerKey: 'asc' }], take: options.batchSize,
    })).map(key => ({ id: key, row: key })),
    async key => {
      const row = await prisma.runWorkerContext.findUnique({
        where: { runId_workerKey: key }, select: { crashState: true, crashArchive: true },
      })
      if (!row || (row.crashState === null && row.crashArchive === null)) return false
      const archive = await replacement(row.crashState, row.crashArchive, checkpointPurpose(key.runId, key.workerKey))
      const updated = await prisma.runWorkerContext.updateMany({
        where: { ...key, crashState: { equals: row.crashState ?? Prisma.AnyNull }, crashArchive: row.crashArchive },
        data: { crashState: Prisma.DbNull, crashArchive: archive },
      })
      return updated.count === 1
    },
    countsFor(result, 'run_worker_contexts'),
  )
}
