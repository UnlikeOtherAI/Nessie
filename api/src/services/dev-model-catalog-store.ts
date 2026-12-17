import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  DEV_MODEL_CATALOG_SETTING_KEY,
  ownRecordLookup,
  StoredDevModelCatalogSchema,
  type DevModelDiscoverySource,
  type StoredDevModelCatalog,
} from '@nessie/schemas/dev-model-preferences'

import type { DiscoverySnapshot } from './dev-model-discovery.js'

export const devModelAdvisoryLockKey = (
  namespace: 'prefs' | 'catalog',
  organizationId: string,
  teamId: string,
): bigint => {
  const hash = createHash('sha256')
    .update(`dev.modelPreferences:${namespace}:${organizationId}:${teamId}`)
    .digest()
  return hash.readBigInt64BE(0)
}

export const parseStoredCatalog = (raw: unknown): StoredDevModelCatalog => {
  if (raw === undefined || raw === null) return { version: 1, sources: {} }
  const parsed = StoredDevModelCatalogSchema.safeParse(raw)
  return parsed.success ? parsed.data : { version: 1, sources: {} }
}

const isNewerOrEqualTimestamp = (candidateIso: string, existingIso: string): boolean => {
  const candMs = Date.parse(candidateIso)
  const prevMs = Date.parse(existingIso)
  if (!Number.isFinite(candMs) || !Number.isFinite(prevMs)) return true
  return candMs >= prevMs
}

const executorIdFromSourceId = (sourceId: string): string | null => {
  if (!sourceId.startsWith('exec-cli:')) return null
  const parts = sourceId.split(':')
  return parts.length >= 3 && parts[1] ? parts[1] : null
}

const isCachedSourceStillRetained = (
  sourceId: string,
  prev: DevModelDiscoverySource,
  discovery: DiscoverySnapshot,
): boolean => {
  // Never retain cached sources whose category entitlement could not be confirmed.
  if (!discovery.entitlementComplete[prev.sourceKind]) return false
  if (prev.sourceKind === 'executor_cli') {
    const execId = executorIdFromSourceId(sourceId)
    if (!execId || !discovery.entitledExecutorIds.has(execId)) return false
    return discovery.entitledSourceIds.has(sourceId) || !discovery.freshCatalogExecutorIds.has(execId)
  }
  if (prev.sourceKind === 't3_env') {
    return discovery.entitledSourceIds.has(sourceId) && discovery.unreachableSourceIds.has(sourceId)
  }
  return discovery.entitledSourceIds.has(sourceId)
}

/**
 * Merges fresh discovery evidence into the persisted catalog:
 * - Monotonic discovery-start guard: an earlier discovery that finishes after a newer
 *   refresh cannot re-insert sources pruned by the newer refresh.
 * - Per-source monotonic freshness: an older `checkedAt` never overwrites a newer one.
 * - Strict entitlement pruning: revoked, private, removed, or unconfirmed sources are
 *   dropped immediately; only still-entitled-but-unreachable sources retain cached evidence.
 */
export const mergeCatalogSources = (
  existing: StoredDevModelCatalog,
  discovery: DiscoverySnapshot,
): { next: StoredDevModelCatalog; changed: boolean } => {
  if (existing.discoveredAt && !isNewerOrEqualTimestamp(discovery.startedAt, existing.discoveredAt)) {
    return { next: existing, changed: false }
  }
  const nextMap = new Map<string, DevModelDiscoverySource>()
  for (const [sourceId, observed] of Object.entries(discovery.observedSources)) {
    const prev = ownRecordLookup(existing.sources, sourceId)
    if (prev && !isNewerOrEqualTimestamp(observed.checkedAt, prev.checkedAt)) {
      nextMap.set(sourceId, prev)
    } else {
      nextMap.set(sourceId, observed)
    }
  }
  for (const [sourceId, prev] of Object.entries(existing.sources)) {
    if (nextMap.has(sourceId)) continue
    if (isCachedSourceStillRetained(sourceId, prev, discovery)) {
      nextMap.set(sourceId, prev)
    }
  }
  const validated = StoredDevModelCatalogSchema.parse({
    version: 1,
    discoveredAt: discovery.startedAt,
    sources: Object.fromEntries(nextMap),
  })
  const changed = JSON.stringify(validated.sources) !== JSON.stringify(existing.sources)
    || validated.discoveredAt !== existing.discoveredAt
  return { next: validated, changed }
}

/**
 * Merges fresh discovery evidence into the separate `dev.modelPreferences.catalog`
 * setting under its own advisory lock. Never reads or writes `dev.modelPreferences`
 * (rows/revision), eliminating any GET/PUT overwrite race.
 */
export const syncTeamCatalog = async (
  prisma: PrismaClient,
  organizationId: string,
  teamId: string,
  actorId: string,
  discovery: DiscoverySnapshot,
): Promise<StoredDevModelCatalog> => {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${devModelAdvisoryLockKey('catalog', organizationId, teamId)})`
    const existingRow = await tx.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: DEV_MODEL_CATALOG_SETTING_KEY },
      select: { id: true, value: true },
    })
    const existingCatalog = parseStoredCatalog(existingRow?.value)
    const { next, changed } = mergeCatalogSources(existingCatalog, discovery)
    if (!changed) return existingCatalog

    if (existingRow) {
      await tx.scopedSetting.update({
        where: { id: existingRow.id },
        data: {
          value: next as unknown as Prisma.InputJsonObject,
          updatedByUserId: actorId,
        },
      })
    } else {
      await tx.scopedSetting.create({
        data: {
          organizationId,
          scope: 'team',
          teamId,
          key: DEV_MODEL_CATALOG_SETTING_KEY,
          value: next as unknown as Prisma.InputJsonObject,
          locked: false,
          updatedByUserId: actorId,
        },
      })
    }
    return next
  })
}
