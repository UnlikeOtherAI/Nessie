import type { Prisma } from '@prisma/client'
import {
  ConnectionHealthReasonSchema,
  GoogleCapabilityIdSchema,
  MicrosoftCapabilityIdSchema,
  type CommsCapabilityState,
  type CommsConnectionDetail,
  type CommsConnectionSummary,
  type CommsResourceRecord,
  type CommsSyncJobRecord,
} from '@nessie/schemas'
import { GOOGLE_CAPABILITIES, capabilityIsGranted } from '@nessie/schemas/google-capabilities'
import { MICROSOFT_CAPABILITIES, microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'

/**
 * Response mappers for the communications connector surface. These translate
 * Prisma rows into the shared HTTP contract and are the single place that
 * guarantees credential material never leaks into a response — no mapper here
 * reads the `CommsConnectionCredential` relation.
 */

type ConnectionRow = Prisma.CommsConnectionGetPayload<object>
type ResourceRow = Prisma.CommsResourceGetPayload<object>
type SyncJobRow = Prisma.CommsSyncJobGetPayload<object>

const toStringArray = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []

export const serializeResource = (row: ResourceRow): CommsResourceRecord => ({
  id: row.id,
  resourceType: row.resourceType,
  externalId: row.externalId,
  name: row.name,
  visibility: row.visibility,
  userHasAccess: row.userHasAccess,
  syncEnabled: row.syncEnabled,
})

export const serializeSyncJob = (row: SyncJobRow): CommsSyncJobRecord => ({
  id: row.id,
  resourceId: row.resourceId,
  phase: row.phase,
  status: row.status,
  oldestImportedAt: row.oldestImportedAt?.toISOString() ?? null,
  newestImportedAt: row.newestImportedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

export type ResourceCounts = { total: number; synced: number }

export const serializeConnectionSummary = (
  row: ConnectionRow,
  counts: ResourceCounts,
): CommsConnectionSummary => ({
  id: row.id,
  provider: row.provider,
  status: row.status,
  externalTenantId: row.externalTenantId,
  externalUserId: row.externalUserId,
  grantedScopes: toStringArray(row.grantedScopes),
  // Why the account stopped working, named by its remedy; null while it works.
  healthReason: ConnectionHealthReasonSchema.safeParse(row.healthReason).data ?? null,
  initialSyncCompletedAt: row.initialSyncCompletedAt?.toISOString() ?? null,
  lastSuccessfulSyncAt: row.lastSuccessfulSyncAt?.toISOString() ?? null,
  resourceCount: counts.total,
  syncedResourceCount: counts.synced,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

/**
 * Project the capability catalog against one connection's actual grant.
 *
 * `granted` reads `grantedScopes` — what the provider returned — never the
 * requested set, because a person can un-tick individual scopes on Google's
 * consent screen. `declined` is what separates "you said no" from "never
 * asked", which is the difference between a useful Permissions row and a
 * confusing one. `blocked` is local and independent: Google cannot partially
 * revoke, so a blocked capability's scope is usually still live.
 */
export const serializeCapabilities = (
  row: ConnectionRow,
): CommsCapabilityState[] => {
  const granted = toStringArray(row.grantedScopes)
  const requested = new Set(toStringArray(row.requestedCapabilities))
  const blocked = new Set(toStringArray(row.disabledCapabilities))
  const state = (
    capability: { id: CommsCapabilityState['id']; label: string; explains: string; risk: CommsCapabilityState['risk'] },
    isGranted: boolean,
  ): CommsCapabilityState => ({
    id: capability.id,
    label: capability.label,
    explains: capability.explains,
    risk: capability.risk,
    granted: isGranted,
    declined: !isGranted && requested.has(capability.id),
    blocked: blocked.has(capability.id),
  })
  if (row.provider === 'google') {
    return GOOGLE_CAPABILITIES.map((capability) =>
      state(capability, capabilityIsGranted(capability.id, granted)))
  }
  if (row.provider === 'microsoft') {
    return MICROSOFT_CAPABILITIES.map((capability) => ({
      ...state(capability, microsoftCapabilityIsGranted(capability.id, granted)),
      adminConsent: capability.adminConsent,
    }))
  }
  return []
}

/** The capability ids a provider's catalog knows; a block outside it is refused. */
export const isProviderCapability = (provider: string, id: string): boolean =>
  provider === 'google'
    ? GoogleCapabilityIdSchema.safeParse(id).success
    : provider === 'microsoft' && MicrosoftCapabilityIdSchema.safeParse(id).success

/** Capability ids stored on a row, ignoring anything not in its provider's catalog. */
export const readDisabledCapabilities = (row: ConnectionRow): string[] =>
  toStringArray(row.disabledCapabilities).filter((entry) => isProviderCapability(row.provider, entry))

export const serializeConnectionDetail = (
  row: ConnectionRow,
  resources: ResourceRow[],
  syncJobs: SyncJobRow[],
): CommsConnectionDetail => {
  const synced = resources.filter((resource) => resource.syncEnabled).length
  return {
    ...serializeConnectionSummary(row, { total: resources.length, synced }),
    resources: resources.map(serializeResource),
    recentSyncJobs: syncJobs.map(serializeSyncJob),
    capabilities: serializeCapabilities(row),
  }
}
