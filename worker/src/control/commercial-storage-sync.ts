import type { PrismaClient } from '@prisma/client'
import {
  companyStorageMeasured, companyStorageExpansionMeasured, readCompanyStorageUsage,
  type createCommercialClient,
} from '@nessie/runtime'

/** Current immediate blob counter plus latest complete daily DB snapshot. Never a failed-scan zero. */
export const synchronizeCommercialStorage = async (
  prisma: PrismaClient, authority: Pick<ReturnType<typeof createCommercialClient>,
  'observeStorage' | 'ensureStorage' | 'entitlement'>,
  organizationId: string, externalOrgId: string,
): Promise<void> => {
  const usage = await readCompanyStorageUsage(prisma, organizationId)
  if (!companyStorageMeasured(usage)) return
  const rows = await prisma.$queryRaw<Array<{ synchronized_revision: bigint | null }>>`
    SELECT synchronized_revision FROM commercial_work_state WHERE organization_id = ${organizationId}::uuid`
  if (!rows.length) return
  if (rows[0]!.synchronized_revision === null || rows[0]!.synchronized_revision! < usage.revision) {
    await authority.observeStorage({ product: 'nessie', organisation_id: externalOrgId,
      observation_id: `nessie-storage:${organizationId}:${usage.revision}`, revision: usage.revision.toString(),
      // The observation explicitly dates the retained database snapshot; current blobs are separately revised.
      observed_at: usage.databaseMeasuredAt.toISOString(),
      measurement_version: `nessie-logical-content-v${usage.databaseMeasureVersion}`,
      blob_bytes: usage.blobBytes.toString(), database_bytes: usage.databaseBytes.toString(),
    })
    await prisma.$executeRaw`UPDATE commercial_work_state SET
      synchronized_revision = GREATEST(COALESCE(synchronized_revision, 0), ${usage.revision})
      WHERE organization_id = ${organizationId}::uuid`
  }
  const entitlement = await authority.entitlement(externalOrgId, undefined, { fresh: true })
  const total = usage.blobBytes + usage.databaseBytes
  if (entitlement.storage.can_upload && total > BigInt(entitlement.storage.capacity_bytes)) {
    // A stable company+required-capacity operation survives repeat jobs and changed observations.
    // UOA alone checks the separate storage mandate and serializes its logical subscription purchase.
    const requiredBlocks = (total + 999_999_999_999n) / 1_000_000_000_000n
    // Recheck at egress: observation/entitlement transport may have crossed the daily scan deadline.
    // The retained observation and purchased headroom remain usable while measurement recovers.
    if (!companyStorageExpansionMeasured(usage)) return
    await authority.ensureStorage(externalOrgId,
      `nessie-storage-capacity:${externalOrgId}:${requiredBlocks}`, requiredBlocks * 1_000_000_000_000n)
    // Pending collection can recover without a new observation or resetting its original incident.
  }
}
