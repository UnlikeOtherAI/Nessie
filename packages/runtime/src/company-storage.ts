import { Prisma } from '@prisma/client'
import type { AdmissionPrismaClient } from './admission-lock.js'

export type CompanyStorageUsage = {
  blobBytes: bigint
  databaseBytes: bigint | null
  databaseMeasuredAt: Date | null
  revision: bigint
}

/** Indexed product meter. A missing/stale database measurement is unknown, never zero. */
export const readCompanyStorageUsage = async (
  prisma: AdmissionPrismaClient, organizationId: string,
): Promise<CompanyStorageUsage | null> => {
  const rows = await prisma.$queryRaw<Array<{
    blob_bytes: bigint; database_bytes: bigint | null
    database_measured_at: Date | null; revision: bigint
  }>>(Prisma.sql`SELECT blob_bytes, database_bytes, database_measured_at, revision
    FROM organization_storage_usage WHERE organization_id = ${organizationId}::uuid`)
  const row = rows[0]
  return row ? {
    blobBytes: row.blob_bytes, databaseBytes: row.database_bytes,
    databaseMeasuredAt: row.database_measured_at, revision: row.revision,
  } : null
}

/** The latest complete daily snapshot remains useful headroom after a failed scan.
 * Its age is disclosed, never interpreted as a commercial downgrade. */
export const companyStorageMeasured = (
  usage: CompanyStorageUsage | null, now = Date.now(),
): usage is CompanyStorageUsage & { databaseBytes: bigint; databaseMeasuredAt: Date } =>
  usage !== null && usage.databaseBytes !== null && usage.databaseMeasuredAt !== null
  && usage.databaseMeasuredAt.getTime() <= now

