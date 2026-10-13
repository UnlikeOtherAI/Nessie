import { Prisma } from '@prisma/client'
import {
  resolveLiveEntitlementDecision, type ResolveLiveEntitlementsInput, type UoaLiveEntitlementsPrisma,
  type ResolveLiveEntitlementsDeps,
} from './uoa-live-entitlements.js'

/** Read-side authority is current UOA membership, never the role at delivery time. */
export const canReadCommercialNotices = async (
  prisma: UoaLiveEntitlementsPrisma, reader: ResolveLiveEntitlementsInput, deps: ResolveLiveEntitlementsDeps = {},
): Promise<boolean> => {
  const decision = await resolveLiveEntitlementDecision(prisma, reader, deps)
  return decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
    && ['owner', 'admin'].includes(decision.entitlements.organizationRole)
}

/** Generic credit attention/funding rows have no commercialNotice and remain readable. */
export const commercialNoticeMetadataWhere = (allowed = false) => allowed ? {} : {
  metadata: { path: ['commercialNotice'], equals: Prisma.AnyNull },
}
