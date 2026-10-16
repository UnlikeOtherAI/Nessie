import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value,
  (_key, entry: unknown) => typeof entry === 'bigint' ? entry.toString() : entry) ?? 'null')

type BodyRead = { id: string | null; bytes: number }
const bodiesIn = (value: unknown): BodyRead[] => {
  if (Array.isArray(value)) return value.flatMap(bodiesIn)
  if (!value || typeof value !== 'object' || value instanceof Date) return []
  const row = value as Record<string, unknown>
  const own = typeof row.body === 'string'
    ? [{ id: typeof row.id === 'string' ? row.id : null, bytes: Buffer.byteLength(row.body) }] : []
  return [...own, ...Object.values(row).flatMap(bodiesIn)]
}

export type DirectoryReadMeasurement = {
  queries: string[]
  operations: Array<{ model: string | null; operation: string; rows: number; resultBytes: number }>
  bodyReads: BodyRead[]
}

/** Counts materialized Prisma results, not estimated PostgreSQL wire/scan bytes. */
export const createDirectoryMeasurement = () => {
  const raw = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let active: DirectoryReadMeasurement | null = null
  const markers = new Map<string, () => void>()
  raw.$on('query', event => {
    const marker = [...markers.keys()].find(key => event.query.includes(key))
    if (marker) { markers.get(marker)?.(); markers.delete(marker) }
    else active?.queries.push(event.query)
  })
  const measured = raw.$extends({ query: { async $allOperations({ model, operation, args, query }) {
    const result: unknown = await query(args)
    if (active) {
      active.operations.push({ model: model ?? null, operation,
        rows: Array.isArray(result) ? result.length : result === null ? 0 : 1, resultBytes: bytes(result) })
      active.bodyReads.push(...bodiesIn(result))
    }
    return result
  } } })
  const drain = async () => {
    const marker = `directory_measure_${randomUUID().replaceAll('-', '')}`
    let timeout: ReturnType<typeof setTimeout> | undefined
    const received = new Promise<void>((resolve, reject) => {
      markers.set(marker, resolve)
      timeout = setTimeout(() => reject(new Error('Directory query-log marker timed out')), 10_000)
    })
    try { await Promise.all([raw.$queryRawUnsafe(`SELECT 1 /* ${marker} */`), received]) }
    finally { clearTimeout(timeout); markers.delete(marker) }
  }
  return {
    // Prisma's extension preserves the delegates used by this fixture and the
    // provider; the cast adapts its generated extension type at the test seam.
    prisma: measured as unknown as PrismaClient,
    disconnect: () => raw.$disconnect(),
    async measure<T>(read: () => Promise<T>): Promise<{ value: T; measurement: DirectoryReadMeasurement }> {
      if (active) throw new Error('Directory measurements cannot overlap')
      await drain()
      const measurement: DirectoryReadMeasurement = { queries: [], operations: [], bodyReads: [] }
      active = measurement
      try {
        const value = await read()
        await drain()
        return { value, measurement }
      } finally { active = null }
    },
  }
}
