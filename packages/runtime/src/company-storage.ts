import { Prisma } from '@prisma/client'
import type { AdmissionPrismaClient } from './admission-lock.js'
import { COMPANY_CONTENT_MEASURE_VERSION } from './company-content-inventory.js'

export type CompanyStorageUsage = {
  blobBytes: bigint
  databaseBytes: bigint | null
  databaseMeasuredAt: Date | null
  databaseMeasureVersion: number | null
  revision: bigint
}

/** Indexed product meter. A missing/stale database measurement is unknown, never zero. */
export const readCompanyStorageUsage = async (
  prisma: AdmissionPrismaClient, organizationId: string,
): Promise<CompanyStorageUsage | null> => {
  const rows = await prisma.$queryRaw<Array<{
    blob_bytes: bigint; database_bytes: bigint | null
    database_measured_at: Date | null; database_measure_version: number | null; revision: bigint
  }>>(Prisma.sql`SELECT blob_bytes, database_bytes, database_measured_at, database_measure_version, revision
    FROM organization_storage_usage WHERE organization_id = ${organizationId}::uuid`)
  const row = rows[0]
  return row ? {
    blobBytes: row.blob_bytes, databaseBytes: row.database_bytes,
    databaseMeasuredAt: row.database_measured_at, revision: row.revision,
    databaseMeasureVersion: row.database_measure_version,
  } : null
}

/** The latest complete daily snapshot remains useful headroom after a failed scan.
 * Its age is disclosed, never interpreted as a commercial downgrade. */
export const companyStorageMeasured = (
  usage: CompanyStorageUsage | null, now = Date.now(),
): usage is CompanyStorageUsage & { databaseBytes: bigint; databaseMeasuredAt: Date } =>
  usage !== null && usage.databaseBytes !== null && usage.databaseMeasuredAt !== null
  && usage.databaseMeasuredAt.getTime() <= now
  && usage.databaseMeasureVersion === COMPANY_CONTENT_MEASURE_VERSION

/** New paid allocation waits for the daily database scan when it is due.
 * A failed scan never turns the last complete meter into zero or a billing downgrade. */
export const companyStorageExpansionMeasured = (
  usage: CompanyStorageUsage | null, now = Date.now(),
): boolean => companyStorageMeasured(usage, now)
  && usage.databaseMeasuredAt.getTime() > now - 24 * 60 * 60_000

