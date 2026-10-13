import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  COMPANY_CONTENT_MEASURE_VERSION, COMPANY_CONTENT_TABLES, type CompanyContentTable,
} from './company-content-inventory.js'

const identifier = (value: string): string => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error('INVALID_CONTENT_INVENTORY_IDENTIFIER')
  return `"${value}"`
}

/** Only versioned, checked-in schema identifiers enter raw SQL; tenant ids stay parameters. */
export const companyContentMeasurementSql = (organizationId: string): Prisma.Sql => {
  const branches = COMPANY_CONTENT_TABLES.map((entry: CompanyContentTable) => {
    let from = `${identifier(entry.table)} c`
    let alias = 'c'
    for (const [index, step] of entry.path.entries()) {
      if (!step.target) break
      const next = `p${index}`
      from += ` JOIN ${identifier(step.target)} ${next} ON ${next}.id = ${alias}.${identifier(step.column)}`
      alias = next
    }
    const last = entry.path.at(-1)
    const owner = entry.ownerExpression ?? `${alias}.${identifier(last?.column ?? 'id')}`
    const json = entry.binary.reduce((value, column) => `${value} - '${column}'`, 'to_jsonb(c)')
    const binary = entry.binary.map(column => `COALESCE(octet_length(c.${identifier(column)}), 0)`)
    const bytes = [`octet_length((${json})::text)`, ...binary].join(' + ')
    return Prisma.sql`SELECT COALESCE(SUM(${Prisma.raw(bytes)}), 0)::bigint AS bytes
      FROM ${Prisma.raw(from)} WHERE ${Prisma.raw(owner)} = ${organizationId}::uuid`
  })
  return Prisma.sql`SELECT COALESCE(SUM(bytes), 0)::bigint AS bytes
    FROM (${Prisma.join(branches, ' UNION ALL ')}) content`
}

/** A durable claim survives restarts, expires on crash, and fences a late previous scan. */
export const measureDueCompanyStorage = async (
  prisma: PrismaClient, options: { limit?: number; organizationIds?: readonly string[] } = {},
): Promise<string[]> => {
  if (options.organizationIds?.length === 0) return []
  const ids = options.organizationIds?.map(id => Prisma.sql`${id}::uuid`)
  await prisma.$executeRaw(Prisma.sql`INSERT INTO organization_storage_usage (organization_id)
    SELECT id FROM organizations ${ids ? Prisma.sql`WHERE id IN (${Prisma.join(ids)})` : Prisma.empty}
    ON CONFLICT (organization_id) DO NOTHING`)
  const token = randomUUID()
  const limit = Math.max(1, Math.min(options.limit ?? 1, 10))
  const claimed = await prisma.$queryRaw<Array<{ organization_id: string }>>(Prisma.sql`
    WITH due AS (
      SELECT u.organization_id FROM organization_storage_usage u
      JOIN organizations o ON o.id = u.organization_id
      WHERE (database_measure_version IS DISTINCT FROM ${COMPANY_CONTENT_MEASURE_VERSION}
        OR database_measured_at IS NULL OR database_measured_at <= NOW() - INTERVAL '1 day')
        AND (measurement_lease_until IS NULL OR measurement_lease_until <= NOW())
        AND (measurement_retry_at IS NULL OR measurement_retry_at <= NOW())
        ${ids ? Prisma.sql`AND u.organization_id IN (${Prisma.join(ids)})` : Prisma.empty}
      ORDER BY COALESCE(measurement_retry_at, database_measured_at + INTERVAL '1 day', o.created_at),
        u.organization_id
      FOR UPDATE OF u SKIP LOCKED LIMIT ${limit}
    ) UPDATE organization_storage_usage u SET measurement_token = ${token}::uuid,
      measurement_lease_until = NOW() + INTERVAL '10 minutes'
    FROM due WHERE u.organization_id = due.organization_id RETURNING u.organization_id`)
  const completed: string[] = []
  for (const row of claimed) {
    try {
      const snapshot = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`
        const clock = await tx.$queryRaw<Array<{ measured_at: Date }>>`SELECT NOW() AS measured_at`
        const bytes = await tx.$queryRaw<Array<{ bytes: bigint }>>(
          companyContentMeasurementSql(row.organization_id),
        )
        if (!clock[0] || !bytes[0] || bytes[0].bytes < 0n) throw new Error('COMPANY_CONTENT_MEASUREMENT_FAILED')
        return { bytes: bytes[0].bytes, measuredAt: clock[0].measured_at }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 5 * 60_000 })
      // Update outside the long read snapshot: upload counters are never locked by a scan.
      const changed = await prisma.$executeRaw`UPDATE organization_storage_usage SET
        database_bytes = ${snapshot.bytes}, database_measured_at = ${snapshot.measuredAt},
        database_measure_version = ${COMPANY_CONTENT_MEASURE_VERSION},
        measurement_token = NULL, measurement_lease_until = NULL,
        measurement_retry_at = NULL,
        revision = revision + 1, updated_at = NOW()
        WHERE organization_id = ${row.organization_id}::uuid AND measurement_token = ${token}::uuid
          AND measurement_lease_until > NOW()
          AND (database_measured_at IS NULL OR database_measured_at < ${snapshot.measuredAt})`
      if (changed === 1) completed.push(row.organization_id)
    } catch {
      // Preserve the last complete snapshot and let other due companies progress.
      await prisma.$executeRaw`UPDATE organization_storage_usage SET measurement_token = NULL,
        measurement_lease_until = NULL, measurement_retry_at = NOW() + INTERVAL '5 minutes'
        WHERE organization_id = ${row.organization_id}::uuid AND measurement_token = ${token}::uuid`
    }
  }
  return completed
}
