import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AdmissionPrismaClient } from './admission-lock.js'
import { companyStorageMeasured, companyStorageExpansionMeasured, readCompanyStorageUsage } from './company-storage.js'
import { commercialClientFor } from './uoa-commercial-client.js'
import { isUoaDeploymentConfigured } from './uoa-live-entitlements.js'
import type { StorageQuotaDenial } from './storage-quota.js'

export type CompanyStorageReceipt = { kind: 'local' } | {
  kind: 'uoa'; capacityBytes: bigint; validUntil: number; organizationId: string
}
export class CompanyStorageReceiptChanged extends Error {}

const denial = (code: string, reason: string, usedBytes = 0n, limitBytes = 0n): StorageQuotaDenial => ({
  allowed: false, code, reason, usedBytes, limitBytes,
})

/** All network work precedes the admission lock. Only UOA decides expansions and their payments. */
export const prepareCompanyStorageAdmission = async (
  prisma: PrismaClient, organizationId: string, addBytes: bigint, operationId = randomUUID(),
): Promise<{ receipt: CompanyStorageReceipt } | { denied: StorageQuotaDenial }> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return { denied: denial('STORAGE_ACCESS_UNAVAILABLE', 'Storage access could not be checked. Try again.') }
  if (!organization.externalOrgId && !isUoaDeploymentConfigured()) return { receipt: { kind: 'local' } }
  if (!organization.externalOrgId) return {
    denied: denial('STORAGE_ACCESS_UNAVAILABLE', 'Storage access could not be checked. Try again.'),
  }
  try {
    const client = commercialClientFor(prisma)
    const entitlement = await client.entitlement(organization.externalOrgId, undefined, { fresh: true })
    const capacity = BigInt(entitlement.storage.capacity_bytes)
    if (!entitlement.storage.can_upload) return {
      denied: denial('STORAGE_UPLOADS_UNAVAILABLE', 'Your organisation cannot upload files right now. Contact an administrator.',
        0n, capacity),
    }
    const usage = await readCompanyStorageUsage(prisma, organizationId)
    if (!companyStorageMeasured(usage)) return {
      denied: denial('STORAGE_MEASUREMENT_PENDING', 'Storage usage is being checked. Please try the upload again shortly.'),
    }
    const used = usage.blobBytes + usage.databaseBytes
    const minimum = used + addBytes
    let capacityBytes = capacity
    let validUntil = Date.parse(entitlement.valid_until)
    if (minimum > capacity) {
      if (!companyStorageExpansionMeasured(usage)) return { denied: denial('STORAGE_MEASUREMENT_PENDING',
        'Storage usage needs its daily check before more storage can be purchased. Please try again shortly.', used, capacity) }
      const expansion = await client.ensureStorage(organization.externalOrgId,
        `${operationId}:${usage.revision.toString()}`, minimum)
      if (expansion.state !== 'admitted') return { denied: denial(
        expansion.state === 'setup_required' ? 'STORAGE_SETUP_REQUIRED' : 'STORAGE_EXPANSION_PENDING',
        expansion.state === 'setup_required'
          ? 'Your organisation is out of storage. An administrator can set up more storage in Credits and billing.'
          : 'More storage is being arranged. Please try again shortly.', used, capacity,
      ) }
      capacityBytes = BigInt(expansion.capacity_bytes)
      if (expansion.grace_ends_at) validUntil = Math.min(validUntil, Date.parse(expansion.grace_ends_at))
    }
    if (validUntil <= Date.now()) throw new CompanyStorageReceiptChanged()
    return { receipt: { kind: 'uoa', capacityBytes, validUntil, organizationId } }
  } catch {
    return { denied: denial('STORAGE_ACCESS_UNAVAILABLE', 'Storage access could not be checked. Please try again.') }
  }
}

/** The locked indexed recheck sees concurrent uploads before admitting this one. */
export const checkCompanyStorageReceipt = async (
  tx: AdmissionPrismaClient, receipt: CompanyStorageReceipt, organizationId: string, addBytes: bigint,
): Promise<void> => {
  if (receipt.kind === 'local') return
  if (receipt.organizationId !== organizationId || receipt.validUntil <= Date.now()) {
    throw new CompanyStorageReceiptChanged()
  }
  const usage = await readCompanyStorageUsage(tx, organizationId)
  if (!companyStorageMeasured(usage) || usage.blobBytes + usage.databaseBytes + addBytes > receipt.capacityBytes) {
    throw new CompanyStorageReceiptChanged()
  }
}
