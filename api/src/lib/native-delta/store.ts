import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import type { PrismaClient } from '@prisma/client'
import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

const SNAPSHOT_SECRET_PURPOSE = 'native.delta.snapshot'
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000
const TOUCH_THRESHOLD_MS = 12 * 60 * 60 * 1000
const MIN_SNAPSHOT_BYTES = 512
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024
const RETAINED_VERSIONS_PER_REQUEST = 2
const MAX_SNAPSHOTS_PER_SCOPE = 500
const SWEEP_BATCH_SIZE = 5_000

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type SnapshotDelegate = {
  findUnique: PrismaClient['nativeDeltaSnapshot']['findUnique']
  findFirst: PrismaClient['nativeDeltaSnapshot']['findFirst']
  findMany: PrismaClient['nativeDeltaSnapshot']['findMany']
  create: PrismaClient['nativeDeltaSnapshot']['create']
  updateMany: PrismaClient['nativeDeltaSnapshot']['updateMany']
  deleteMany: PrismaClient['nativeDeltaSnapshot']['deleteMany']
}

const snapshotModel = (prisma: PrismaClient): SnapshotDelegate | null => {
  const candidate = (prisma as unknown as { nativeDeltaSnapshot?: SnapshotDelegate }).nativeDeltaSnapshot
  return candidate && typeof candidate.findUnique === 'function' ? candidate : null
}

const isIgnorableStorageError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const code = (error as { code?: unknown }).code
  // P2021/P2022: table/column not migrated yet during blue-green rolling deploy or partial test fake.
  return code === 'P2021' || code === 'P2022'
}

export type LoadedNativeDeltaSnapshot = {
  id: string
  contentHash: string
  value: unknown
}

export const loadNativeDeltaSnapshot = async (
  prisma: PrismaClient,
  encryption: EncryptionKeyRingInput,
  input: { id: string; scopeHash: string; requestHash: string },
): Promise<LoadedNativeDeltaSnapshot | null> => {
  if (!UUID_REGEX.test(input.id)) return null
  const model = snapshotModel(prisma)
  if (!model) return null
  try {
    const row = await model.findUnique({ where: { id: input.id } })
    if (!row) return null
    if (row.scopeHash !== input.scopeHash || row.requestHash !== input.requestHash) return null
    if (row.expiresAt.getTime() <= Date.now()) return null
    const base64 = openSecret(encryption, row.payload, SNAPSHOT_SECRET_PURPOSE)
    const raw = (await gunzipAsync(Buffer.from(base64, 'base64'))).toString('utf8')
    return {
      id: row.id,
      contentHash: row.contentHash,
      value: JSON.parse(raw) as unknown,
    }
  } catch (error) {
    if (isIgnorableStorageError(error)) return null
    return null
  }
}

export const saveNativeDeltaSnapshot = async (
  prisma: PrismaClient,
  encryption: EncryptionKeyRingInput,
  input: { scopeHash: string; requestHash: string; contentHash: string; canonicalJson: string },
): Promise<string | null> => {
  const rawBytes = Buffer.byteLength(input.canonicalJson, 'utf8')
  if (rawBytes < MIN_SNAPSHOT_BYTES || rawBytes > MAX_SNAPSHOT_BYTES) return null
  const model = snapshotModel(prisma)
  if (!model) return null
  try {
    const now = Date.now()
    const expiresAt = new Date(now + SNAPSHOT_TTL_MS)
    // Content-hash dedupe: multiple devices polling the same unchanged resource
    // share one snapshot id instead of thrashing inserts and evicting each other.
    if (typeof model.findFirst === 'function') {
      const reusable = await model.findFirst({
        where: {
          scopeHash: input.scopeHash,
          requestHash: input.requestHash,
          contentHash: input.contentHash,
        },
        select: { id: true, expiresAt: true },
      })
      if (reusable) {
        if (reusable.expiresAt.getTime() - now < TOUCH_THRESHOLD_MS) {
          await model.updateMany({ where: { id: reusable.id }, data: { expiresAt } })
        }
        return reusable.id
      }
    }

    const id = randomUUID()
    const compressed = await gzipAsync(Buffer.from(input.canonicalJson, 'utf8'), { level: 6 })
    const sealed = sealSecret(encryption, compressed.toString('base64'), SNAPSHOT_SECRET_PURPOSE)
    try {
      await model.create({
        data: {
          id,
          scopeHash: input.scopeHash,
          requestHash: input.requestHash,
          contentHash: input.contentHash,
          payload: sealed,
          byteSize: rawBytes,
          expiresAt,
        },
      })
    } catch (error) {
      // Concurrent insert of identical contentHash: reuse the winning row.
      if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002' && typeof model.findFirst === 'function') {
        const winner = await model.findFirst({
          where: {
            scopeHash: input.scopeHash,
            requestHash: input.requestHash,
            contentHash: input.contentHash,
          },
          select: { id: true },
        })
        if (winner) return winner.id
      }
      throw error
    }

    // Bound stored history per (scope, request) AND per scopeHash overall without blocking the response.
    void (async () => {
      const existing = await model.findMany({
        where: { scopeHash: input.scopeHash, requestHash: input.requestHash },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
        skip: RETAINED_VERSIONS_PER_REQUEST,
      })
      if (existing.length > 0) {
        await model.deleteMany({ where: { id: { in: existing.map((r) => r.id) } } })
      }
      const scopeOverflow = await model.findMany({
        where: { scopeHash: input.scopeHash },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
        skip: MAX_SNAPSHOTS_PER_SCOPE,
        take: 100,
      })
      if (scopeOverflow.length > 0) {
        await model.deleteMany({ where: { id: { in: scopeOverflow.map((r) => r.id) } } })
      }
    })().catch(() => undefined)
    return id
  } catch (error) {
    if (isIgnorableStorageError(error)) return null
    return null
  }
}

export const touchNativeDeltaSnapshot = async (
  prisma: PrismaClient,
  input: { id: string; scopeHash: string; requestHash: string },
): Promise<boolean> => {
  if (!UUID_REGEX.test(input.id)) return false
  const model = snapshotModel(prisma)
  if (!model) return false
  try {
    const now = Date.now()
    const row = await model.findUnique({
      where: { id: input.id },
      select: { scopeHash: true, requestHash: true, expiresAt: true },
    })
    if (!row || row.scopeHash !== input.scopeHash || row.requestHash !== input.requestHash) {
      return false
    }
    if (row.expiresAt.getTime() <= now) return false
    // Debounce TTL extension: avoid writing an UPDATE on every 304 while >12h remain.
    if (row.expiresAt.getTime() - now < TOUCH_THRESHOLD_MS) {
      await model.updateMany({
        where: { id: input.id },
        data: { expiresAt: new Date(now + SNAPSHOT_TTL_MS) },
      })
    }
    return true
  } catch {
    return false
  }
}

export const sweepExpiredNativeDeltaSnapshots = async (prisma: PrismaClient): Promise<number> => {
  const model = snapshotModel(prisma)
  if (!model) return 0
  let total = 0
  try {
    const cutoff = new Date()
    for (let round = 0; round < 10; round += 1) {
      const batch = await model.findMany({
        where: { expiresAt: { lte: cutoff } },
        select: { id: true },
        take: SWEEP_BATCH_SIZE,
      })
      if (batch.length === 0) break
      const res = await model.deleteMany({ where: { id: { in: batch.map((r) => r.id) } } })
      total += res.count
      if (batch.length < SWEEP_BATCH_SIZE) break
    }
    return total
  } catch (error) {
    if (!isIgnorableStorageError(error)) throw error
    return total
  }
}
