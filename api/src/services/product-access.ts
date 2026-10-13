import type { PrismaClient } from '@prisma/client'
import { commercialClientFor, companyStorageMeasured, readCompanyStorageUsage } from '@nessie/runtime'
import { isUoaDeploymentConfigured } from '@nessie/runtime'
import { ProductAccessSchema, type AuthorizedActionContext, type ProductAccess } from '@nessie/schemas'
import { resolveBillingTeam } from './billing-team.js'

export const readProductAccess = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, options: { fresh?: boolean } = { fresh: true },
): Promise<ProductAccess> => {
  const unknown: ProductAccess = {
    availability: 'unavailable', validUntil: null,
    historyWindowDays: 14, membership: 'unavailable', uploads: 'unavailable',
    canReadCommercialNotices: false,
    storageCapacityBytes: null, storageUsedBytes: null, databaseMeasuredAt: null,
    storageExpansionSetupRequired: false,
  }
  const localOrg = await prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (localOrg && !localOrg.externalOrgId && !actor.actionContext.uoaIdentity && !isUoaDeploymentConfigured()) return {
    ...unknown, availability: 'local', historyWindowDays: null, membership: 'admitted', uploads: 'allowed',
  }
  try {
    const team = await resolveBillingTeam(prisma, actor)
    const entitlement = await commercialClientFor(prisma).entitlement(team.externalOrgId, {
      organizationId: team.externalOrgId, teamId: team.externalTeamId,
      userId: team.sessionIdentity.subject, tokenVersion: team.sessionIdentity.tokenVersion,
    }, options)
    const usage = await readCompanyStorageUsage(prisma, actor.tenant.organizationId)
    return ProductAccessSchema.parse({
      availability: 'available', validUntil: entitlement.valid_until, historyWindowDays: entitlement.history_window_days,
      membership: entitlement.seats.admitted ? 'admitted' : 'waiting',
      uploads: entitlement.storage.can_upload ? 'allowed' : 'restricted',
      canReadCommercialNotices: entitlement.viewer === 'manager',
      storageCapacityBytes: entitlement.storage.capacity_bytes,
      storageExpansionSetupRequired: entitlement.storage.expansion_setup_required,
      storageUsedBytes: companyStorageMeasured(usage) ? (usage.blobBytes + usage.databaseBytes).toString() : null,
      databaseMeasuredAt: usage?.databaseMeasuredAt?.toISOString() ?? null,
    })
  } catch { return unknown }
}
