import type { McpCatalogAuthMethod, McpCatalogProtocol, Prisma, PrismaClient } from '@prisma/client'
import { nessieAppCatalogName, type NessieAppEntry, type NessieAppManifest } from '@nessie/nessie-apps'

import { canonicalCatalogJson } from '../owned-catalog/material.js'
import {
  nessieAppRowHash,
  nessieAppRowMaterial,
  type NessieAppRowMaterial,
  type NessieAppSyncContext,
} from './row-material.js'

/**
 * Write Nessie's own apps (`@nessie/nessie-apps`) into the catalogue
 * (docs/standards/app-store.md → "Nessie's apps"). It runs at deploy, after
 * the migrations and before the rollout, where the seeds it replaced ran; no
 * request reads the manifest files.
 *
 * - **One writer at a time.** The work holds one transaction-scoped advisory
 *   lock, so N replicas or two deploys never interleave: the second waits,
 *   then finds every row already at its hash and writes nothing.
 * - **Only what changed.** A row stores the hash of the content it holds for
 *   its entry; an entry whose row matches is not written.
 * - **Removed means retired.** A row the manifest wrote earlier whose entry is
 *   gone is unpublished and hidden, never deleted, so every connection that
 *   names it keeps its reference.
 * - **A connector's connection freezes once used.** As the owned catalogue does
 *   (`mergeOwnedCatalogFields`), a vendor remote with connections keeps the
 *   address and sign-in those connections inherited; its listing still updates
 *   and the entry is reported frozen until a person moves the connections.
 * - **The public catalogue's rows stay its own.** A row the feed owns is never
 *   written; the projection in turn never adopts a manifest row.
 */

const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const LOCK_KEY = 'nessie-apps-sync'

export type NessieAppSyncResult = {
  created: string[]
  updated: string[]
  unchanged: number
  retired: string[]
  /** Product entries whose row its own migration has not created on this instance. */
  missing: string[]
  /** Connector entries whose new address or sign-in waits because connections use the old one. */
  frozen: string[]
  /**
   * Entries whose row the public catalogue already owns. The database keeps an
   * owned row the feed's (`protect_owned_mcp_catalog_projection`), so the sync
   * leaves it alone and says so; a manifest id is never one the feed can adopt.
   */
  heldByCatalogue: string[]
}

export type NessieAppSyncOptions = NessieAppSyncContext & {
  /** How long the sync may hold its transaction, the lock wait included. */
  timeoutMs?: number
}

type ExistingRow = {
  id: string
  name: string
  slug: string | null
  nessieAppHash: string | null
  nessieAppRetiredAt: Date | null
  ownedCatalogId: string | null
  protocol: McpCatalogProtocol
  authMethod: McpCatalogAuthMethod
  authConfig: Prisma.JsonValue
  defaultTransportConfig: Prisma.JsonValue
}

const EXISTING_SELECT = {
  id: true, name: true, slug: true, nessieAppHash: true, nessieAppRetiredAt: true, ownedCatalogId: true,
  protocol: true, authMethod: true, authConfig: true, defaultTransportConfig: true,
} as const

/**
 * A product's row was created by its own migration, which keyed its upsert on
 * the public name: an instance that already had a public row of that name
 * keeps a different id. The fallback is scoped to the row that product owns.
 */
const findProductRow = (tx: Prisma.TransactionClient, entry: Extract<NessieAppEntry, { kind: 'product' }>) =>
  tx.mcpCatalogEntry.findFirst({
    where: {
      name: entry.listing.name, visibility: 'public', organizationId: null,
      integratedProducts: { some: { slug: entry.product } },
    },
    orderBy: { createdAt: 'asc' },
    select: EXISTING_SELECT,
  })

/** Whether a different instance-wide public row already holds a name (unique there) or a slug (unique everywhere). */
const nameTaken = async (tx: Prisma.TransactionClient, name: string, exceptId: string): Promise<boolean> =>
  await tx.mcpCatalogEntry.findFirst({
    where: { name, visibility: 'public', organizationId: null, id: { not: exceptId } }, select: { id: true },
  }) !== null
const slugTaken = async (tx: Prisma.TransactionClient, slug: string, exceptId: string): Promise<boolean> =>
  await tx.mcpCatalogEntry.findFirst({ where: { slug, id: { not: exceptId } }, select: { id: true } }) !== null

/**
 * The connection material a frozen connector keeps: what its row holds now.
 * Only a vendor remote freezes; Nessie's own code changes with its definition.
 */
const effectiveRow = async (
  tx: Prisma.TransactionClient, row: ExistingRow, planned: NessieAppRowMaterial,
): Promise<{ written: NessieAppRowMaterial; frozen: boolean }> => {
  if (!planned.remote || !planned.material) return { written: planned, frozen: false }
  // Both JSON columns are NOT NULL, so what a row holds is a value it can be written back as.
  const current = {
    protocol: row.protocol, authMethod: row.authMethod, authConfig: row.authConfig as Prisma.InputJsonValue,
    defaultTransportConfig: row.defaultTransportConfig as Prisma.InputJsonValue,
  }
  const next = {
    protocol: planned.material.protocol, authMethod: planned.material.authMethod,
    authConfig: planned.material.authConfig, defaultTransportConfig: planned.material.defaultTransportConfig,
  }
  if (canonicalCatalogJson(current) === canonicalCatalogJson(next)) return { written: planned, frozen: false }
  // FOR UPDATE also waits out a concurrent connection's foreign-key insert, so the count below is final.
  await tx.$queryRaw`SELECT id FROM mcp_catalog_entries WHERE id = ${row.id}::uuid FOR UPDATE`
  const connections = await tx.mcpServerInstance.count({ where: { catalogEntryId: row.id } })
  if (connections === 0) return { written: planned, frozen: false }
  return { written: { ...planned, material: { ...planned.material, ...current } }, frozen: true }
}

/** Preserve installed account IDs while retiring the remote OAuth contract and its tool rows. */
const retireStripeRemote = async (tx: Prisma.TransactionClient, catalogEntryId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM mcp_catalog_entries WHERE id = ${catalogEntryId}::uuid FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE catalog_entry_id = ${catalogEntryId}::uuid FOR UPDATE`
  const instances = { catalogEntryId }
  await tx.toolRegistryEntry.updateMany({
    where: { mcpInstance: { is: instances } },
    data: { enabled: false, status: 'pending_review' },
  })
  // The native connector uses restricted keys. Never reuse an old OAuth override as a shared API key.
  await tx.mcpServerCredentialOverride.deleteMany({ where: { instance: { is: instances } } })
  await tx.mcpServerInstance.updateMany({
    where: instances,
    data: { transportConfig: {}, credentialRef: null, discoveredTools: [], catalogueRevision: null,
      healthLastCheckedAt: null, healthFailureCount: 0 },
  })
  await tx.mcpServerInstance.updateMany({
    where: { ...instances, lifecycleState: { not: 'paused' } },
    data: { lifecycleState: 'error', lastError: 'Reconnect Stripe with a restricted API key.' },
  })
}

const applyEntries = async (
  tx: Prisma.TransactionClient, manifest: NessieAppManifest, options: NessieAppSyncOptions,
): Promise<NessieAppSyncResult & { live: Set<string> }> => {
  const result: NessieAppSyncResult & { live: Set<string> } = {
    created: [], updated: [], unchanged: 0, retired: [], missing: [], frozen: [], heldByCatalogue: [], live: new Set(),
  }
  const rows = new Map((await tx.mcpCatalogEntry.findMany({
    where: { id: { in: manifest.entries.map((entry) => entry.catalogId) } }, select: EXISTING_SELECT,
  })).map((row) => [row.id, row]))

  for (const entry of manifest.entries) {
    const planned = nessieAppRowMaterial(entry, options)
    const row = rows.get(entry.catalogId)
      ?? (entry.kind === 'product' && !planned.material ? await findProductRow(tx, entry) : null)

    if (!row) {
      // A product's own migration creates its row; the manifest only lists it.
      if (!planned.material) { result.missing.push(entry.slug); continue }
      const preferred = nessieAppCatalogName(entry)
      const name = await nameTaken(tx, preferred, entry.catalogId) ? `nessie-${entry.slug}` : preferred
      const slug = await slugTaken(tx, entry.slug, entry.catalogId) ? null : entry.slug
      await tx.mcpCatalogEntry.create({ data: {
        ...planned.material, ...planned.listing,
        id: entry.catalogId, name, slug, organizationId: null, ownerUserId: null, createdBy: NIL_UUID,
        nessieAppHash: nessieAppRowHash(planned),
      } })
      result.created.push(entry.slug)
      result.live.add(entry.catalogId)
      continue
    }

    result.live.add(row.id)
    if (row.ownedCatalogId !== null) { result.heldByCatalogue.push(entry.slug); continue }
    const { written, frozen } = await effectiveRow(tx, row, planned)
    if (frozen) result.frozen.push(entry.slug)
    const hash = nessieAppRowHash(written)
    if (row.nessieAppHash === hash && row.nessieAppRetiredAt === null) {
      result.unchanged += 1
      continue
    }
    if (entry.kind === 'first_party' && entry.provider === 'stripe' && row.authMethod === 'oauth2') {
      await retireStripeRemote(tx, row.id)
    }
    // `slug` is the immutable address behind /admin/apps/:slug: filled where the row has none, never rewritten.
    const fillSlug = row.slug === null && !await slugTaken(tx, entry.slug, row.id)
    await tx.mcpCatalogEntry.update({ where: { id: row.id }, data: {
      ...written.material, ...written.listing,
      ...(fillSlug ? { slug: entry.slug } : {}),
      // An entry put back republishes its row, a product's listing-only row included.
      ...(row.nessieAppRetiredAt !== null ? { status: 'published' as const } : {}),
      nessieAppHash: hash,
      // Changed content revokes old review evidence and fences stale curation candidates.
      activeContentReviewId: null, endorsedDigest: null, curationRevision: { increment: 1 },
    } })
    result.updated.push(entry.slug)
  }
  return result
}

/** Rows an earlier sync wrote whose entries are gone: unpublished and hidden, kept for their connections. */
const retireRemoved = async (tx: Prisma.TransactionClient, live: ReadonlySet<string>): Promise<string[]> => {
  const removed = await tx.mcpCatalogEntry.findMany({
    where: { nessieAppKind: { not: null }, nessieAppRetiredAt: null, id: { notIn: [...live] } },
    select: { id: true, slug: true, name: true },
  })
  for (const row of removed) {
    await tx.mcpCatalogEntry.update({ where: { id: row.id }, data: {
      status: 'deprecated', moderationState: 'hidden', featured: false, featuredOrder: null,
      nessieAppRetiredAt: new Date(), nessieAppHash: null,
    } })
  }
  return removed.map((row) => row.slug ?? row.name)
}

/**
 * The `deep-crm` product row (migration 20260929100000) names its catalogue
 * entry, which is what makes the pair a managed product. On a fresh database
 * that migration ran before the entry existed, so it is linked here.
 */
const linkDeepCrmProduct = async (
  tx: Prisma.TransactionClient, manifest: NessieAppManifest, live: ReadonlySet<string>,
): Promise<void> => {
  const entry = manifest.entries.find((candidate) => candidate.kind === 'product' && candidate.product === 'deep-crm')
  if (!entry || !live.has(entry.catalogId)) return
  await tx.integratedProduct.updateMany({
    where: { slug: 'deep-crm', mcpCatalogEntryId: null }, data: { mcpCatalogEntryId: entry.catalogId },
  })
}

export const syncNessieApps = async (
  prisma: PrismaClient, manifest: NessieAppManifest, options: NessieAppSyncOptions,
): Promise<NessieAppSyncResult> =>
  prisma.$transaction(async (tx) => {
    // Every statement below uses tx. A second sync blocks here until the first commits.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK_KEY}, 0))`
    const { live, ...result } = await applyEntries(tx, manifest, options)
    result.retired = await retireRemoved(tx, live)
    await linkDeepCrmProduct(tx, manifest, live)
    return result
  }, { timeout: options.timeoutMs ?? 10 * 60 * 1000, maxWait: 60_000 })
