import { randomUUID } from 'node:crypto'
import type { McpCatalogEntry, Prisma } from '@prisma/client'

import type { OwnedCatalogSnapshot } from './client.js'
import { effectiveNessieApproval, effectiveNessieAuthorship } from './material.js'
import {
  legacyCatalogKey, mapOwnedCatalogFields, mergeOwnedCatalogFields, hasCatalogMaterialChange,
  ownedCatalogName, ownedCatalogSlug, selectCatalogRemote,
} from './mapping.js'

const NIL_UUID = '00000000-0000-0000-0000-000000000000'
type ProjectionRow = McpCatalogEntry & { _count: { instances: number } }
export type ProjectionCounts = { fetched: number; created: number; updated: number; skipped: number }

/** All writes use this transaction client. Losing its lock rolls back every projected row. */
export const applyOwnedCatalog = async (
  tx: Prisma.TransactionClient,
  snapshot: OwnedCatalogSnapshot,
  safeEntryIds: ReadonlySet<string>,
): Promise<ProjectionCounts> => {
  // Nessie's own manifest rows are never the feed's to adopt or update (`nessie-apps/sync.ts`): a feed
  // entry for the same service gets a row of its own, which listing hides beside Nessie's.
  const rows = await tx.mcpCatalogEntry.findMany({
    where: { organizationId: null, visibility: 'public', nessieAppKind: null },
    include: { _count: { select: { instances: true } } },
  })
  const byOwnedId = new Map(rows.flatMap((row) => row.ownedCatalogId ? [[row.ownedCatalogId, row] as const] : []))
  const byRegistry = new Map(rows.flatMap((row) => row.registryName ? [[row.registryName, row] as const] : []))
  const byName = new Map(rows.map((row) => [row.name, row]))
  const claimed = new Set<string>()
  const present = new Set(snapshot.entries.map((entry) => entry.id))
  const counts = { fetched: snapshot.entries.length, created: 0, updated: 0, skipped: 0 }
  const creates: Prisma.McpCatalogEntryCreateManyInput[] = []
  for (const entry of snapshot.entries) {
    const remote = selectCatalogRemote(entry)
    if (!remote || !safeEntryIds.has(entry.id)) {
      const previous = byOwnedId.get(entry.id)
      if (previous) await tx.mcpCatalogEntry.update({ where: { id: previous.id }, data: {
        ownedCatalogLifecycle: entry.lifecycle === 'active' ? 'unavailable' : entry.lifecycle,
        nessieApproved: false,
      } })
      counts.skipped += 1
      continue
    }
    const mapped = mapOwnedCatalogFields(entry, remote)
    const legacyKey = legacyCatalogKey(entry)
    let existing = byOwnedId.get(entry.id)
      ?? (entry.identity.kind === 'registry' ? byRegistry.get(entry.identity.name) : undefined)
      ?? (legacyKey ? byName.get(legacyKey) : undefined)
    if (existing && (claimed.has(existing.id) || (existing.ownedCatalogId && existing.ownedCatalogId !== entry.id))) {
      throw new Error('Public catalog contains conflicting explicit legacy bindings')
    }
    if (existing) claimed.add(existing.id)
    if (existing && hasCatalogMaterialChange(existing, mapped)) {
      // FOR UPDATE also excludes a concurrent instance's FK insert. Count again after taking it:
      // an account committed before this lock freezes its inherited connection material.
      await tx.$queryRaw`SELECT id FROM mcp_catalog_entries WHERE id = ${existing.id}::uuid FOR UPDATE`
      existing = await tx.mcpCatalogEntry.findUniqueOrThrow({
        where: { id: existing.id }, include: { _count: { select: { instances: true } } },
      })
    }
    const merged = existing ? mergeOwnedCatalogFields(existing, mapped, existing._count.instances > 0) : null
    const evidence = {
      trusted: snapshot.trusted, approval: entry.approval, authorship: entry.authorship,
      remoteId: remote.id, authDeclared: remote.auth.method !== 'unknown',
      sourceRefs: entry.sourceRefs, mapped, missingSince: null,
    }
    const provenance = {
      ownedCatalogId: entry.id,
      ownedCatalogRevision: snapshot.revision,
      ownedCatalogSequence: BigInt(snapshot.manifest.sequence),
      ownedCatalogMaterialDigest: entry.materialDigest,
      ownedCatalogLifecycle: entry.lifecycle,
      ownedCatalogEvidence: evidence as Prisma.InputJsonValue,
      nessieApproved: Boolean(effectiveNessieApproval({
        nessieApproved: entry.lifecycle === 'active' && entry.nessieApproved && (merged?.materialMatches ?? true),
        ownedCatalogMaterialDigest: entry.materialDigest, ownedCatalogEvidence: evidence, distribution: 'remote',
      })),
      madeByNessie: effectiveNessieAuthorship({
        madeByNessie: entry.madeByNessie, ownedCatalogId: entry.id, ownedCatalogEvidence: evidence,
      }),
      appSource: 'nessie_catalog' as const,
      upstream: { identity: entry.identity, sourceRefs: entry.sourceRefs } as Prisma.InputJsonValue,
      upstreamUpdatedAt: new Date(snapshot.manifest.generatedAt),
    }
    if (existing) {
      // A same-publication retry is a no-op. Local edits cannot be overwritten by reapplying it.
      if (existing.ownedCatalogSequence === provenance.ownedCatalogSequence) {
        if (existing.ownedCatalogLifecycle !== entry.lifecycle) {
          await tx.mcpCatalogEntry.update({
            where: { id: existing.id }, data: { ownedCatalogLifecycle: entry.lifecycle },
          })
          counts.updated += 1
        }
        continue
      }
      const result = await tx.mcpCatalogEntry.updateMany({
        where: { id: existing.id, ownedCatalogSequence: existing.ownedCatalogSequence, updatedAt: existing.updatedAt },
        data: { ...merged?.update, ...provenance,
          ...(merged && Object.keys(merged.update).length > 0 ? {
            activeContentReviewId: null, endorsedDigest: null, curationRevision: { increment: 1 },
          } : {}),
        },
      })
      if (result.count !== 1) throw new Error('Catalog projection changed during reconciliation')
      counts.updated += 1
    } else {
      creates.push({
        ...mapped, ...provenance,
        id: randomUUID(), name: ownedCatalogName(entry.id), slug: ownedCatalogSlug(entry),
        organizationId: null, ownerUserId: null, createdBy: NIL_UUID,
        visibility: 'public', status: 'published', distribution: 'remote', trustLevel: 'community',
        moderationState: entry.metadata.description.length >= 40 || legacyKey ? 'curated' : 'discovered',
        registryName: entry.identity.kind === 'registry' ? entry.identity.name : null,
      })
      counts.created += 1
      if (creates.length === 250) { await tx.mcpCatalogEntry.createMany({ data: creates }); creates.length = 0 }
    }
  }
  if (creates.length > 0) await tx.mcpCatalogEntry.createMany({ data: creates })
  await reconcileMissing(tx, rows, present, snapshot)
  return counts
}

/** Absence needs two complete publications at least a day apart; account records remain intact. */
const reconcileMissing = async (
  tx: Prisma.TransactionClient, rows: ProjectionRow[], present: Set<string>, snapshot: OwnedCatalogSnapshot,
): Promise<void> => {
  for (const row of rows) {
    if (!row.ownedCatalogId || present.has(row.ownedCatalogId)
      || row.ownedCatalogSequence === BigInt(snapshot.manifest.sequence)) continue
    const previous = row.ownedCatalogEvidence as Record<string, Prisma.InputJsonValue>
    const missingSince = typeof previous.missingSince === 'string' ? previous.missingSince : snapshot.manifest.generatedAt
    const withdrawn = Date.parse(snapshot.manifest.generatedAt) - Date.parse(missingSince) >= 24 * 60 * 60 * 1000
    await tx.mcpCatalogEntry.update({ where: { id: row.id }, data: {
      ownedCatalogSequence: BigInt(snapshot.manifest.sequence), ownedCatalogRevision: snapshot.revision,
      ownedCatalogEvidence: { ...previous, missingSince }, nessieApproved: false,
      ...(withdrawn ? { ownedCatalogLifecycle: 'withdrawn' } : {}),
    } })
  }
}
