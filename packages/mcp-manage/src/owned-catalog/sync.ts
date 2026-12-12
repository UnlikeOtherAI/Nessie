import type { PrismaClient } from '@prisma/client'

import { validatePublicHostname } from '@nessie/runtime'
import { fetchOwnedCatalog, type OwnedCatalogFetchOptions, type OwnedCatalogSnapshot } from './client.js'
import { selectCatalogRemote } from './mapping.js'
import { applyOwnedCatalog } from './projection.js'

export const OWNED_CATALOG_SYNC_SOURCE = 'nessie-catalog'
export const OWNED_CATALOG_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000
export type OwnedCatalogSyncResult = {
  ran: boolean; runId: string | null; outcome: 'complete' | 'failed' | 'contended' | 'fresh'
  serversFetched: number; serversCreated: number; serversUpdated: number; serversSkipped: number
  error: string | null
}
export type OwnedCatalogSyncOptions = OwnedCatalogFetchOptions & {
  force?: boolean
  onStarted?: (runId: string) => void
  fetchSnapshot?: () => Promise<OwnedCatalogSnapshot>
  assertEndpointSafe?: (url: string) => Promise<unknown>
}

const emptyResult = (outcome: OwnedCatalogSyncResult['outcome']): OwnedCatalogSyncResult => ({
  ran: false, runId: null, outcome, serversFetched: 0, serversCreated: 0,
  serversUpdated: 0, serversSkipped: 0, error: null,
})

/** Discovery admission never contacts the advertised servers. Every connection performs pinned DNS validation. */
const admissibleEntries = async (
  snapshot: OwnedCatalogSnapshot, assertSafe: (url: string) => Promise<unknown>,
): Promise<Set<string>> => {
  const verdicts = new Map<string, Promise<boolean>>()
  const safe = new Set<string>()
  for (let index = 0; index < snapshot.entries.length; index += 20) {
    await Promise.all(snapshot.entries.slice(index, index + 20).map(async (entry) => {
      const remote = selectCatalogRemote(entry)
      if (!remote) return
      const origin = new URL(remote.url).origin
      let verdict = verdicts.get(origin)
      if (!verdict) {
        verdict = boundedEndpointAdmission(remote.url, assertSafe)
        verdicts.set(origin, verdict)
      }
      if (await verdict) safe.add(entry.id)
    }))
  }
  return safe
}

const boundedEndpointAdmission = async (
  url: string, assertSafe: (url: string) => Promise<unknown>,
): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      assertSafe(url).then(() => true, () => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 5_000) }),
    ])
  } finally { if (timer) clearTimeout(timer) }
}

/** One complete artifact becomes one atomic projection. API, worker and CLI share this lock and watermark. */
export const syncOwnedCatalog = async (
  prisma: PrismaClient, options: OwnedCatalogSyncOptions = {},
): Promise<OwnedCatalogSyncResult> => {
  if (!options.force) {
    const last = await prisma.mcpRegistrySyncRun.findFirst({
      where: { source: OWNED_CATALOG_SYNC_SOURCE, successfulAt: { not: null } },
      orderBy: { successfulAt: 'desc' }, select: { successfulAt: true },
    })
    if (last?.successfulAt && Date.now() - last.successfulAt.getTime() < OWNED_CATALOG_SYNC_INTERVAL_MS) {
      return emptyResult('fresh')
    }
  }
  const run = await prisma.mcpRegistrySyncRun.create({
    data: { source: OWNED_CATALOG_SYNC_SOURCE, outcome: 'running' },
  })
  options.onStarted?.(run.id)
  try {
    const snapshot = await (options.fetchSnapshot?.() ?? fetchOwnedCatalog(options))
    const safe = await admissibleEntries(snapshot, options.assertEndpointSafe ?? (async (url) => {
      validatePublicHostname(new URL(url).hostname)
    }))
    const result = await prisma.$transaction(async (tx) => {
      // Same bigint key as the old session lock. Every statement below uses tx, never the outer Prisma client.
      // A deadline or lost backend aborts the projection itself, so an orphan promise cannot keep writing.
      const lock = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended('mcp-registry-sync', 0)) AS locked`
      if (!lock[0]?.locked) return { ...emptyResult('contended'), runId: run.id }
      const last = await tx.mcpRegistrySyncRun.findFirst({
        where: { source: OWNED_CATALOG_SYNC_SOURCE, successfulAt: { not: null } },
        orderBy: { feedSequence: 'desc' },
      })
      if (last?.feedSequence && (BigInt(snapshot.manifest.sequence) < last.feedSequence
        || (BigInt(snapshot.manifest.sequence) === last.feedSequence
          && snapshot.manifest.catalogSha256 !== last.feedDigest))) {
        throw new Error('Catalog publication rollback or sequence equivocation refused')
      }
      const counts = await applyOwnedCatalog(tx, snapshot, safe)
      const finished = new Date()
      await tx.mcpRegistrySyncRun.update({ where: { id: run.id }, data: {
        completedAt: finished, successfulAt: finished, outcome: 'complete',
        feedRevision: snapshot.revision, feedSequence: BigInt(snapshot.manifest.sequence),
        feedDigest: snapshot.manifest.catalogSha256, serversFetched: counts.fetched,
        serversCreated: counts.created, serversUpdated: counts.updated,
      } })
      return { ran: true, runId: run.id, outcome: 'complete' as const, serversFetched: counts.fetched,
        serversCreated: counts.created, serversUpdated: counts.updated, serversSkipped: counts.skipped, error: null }
    }, { timeout: 15 * 60 * 1000, maxWait: 10_000 })
    if (result.outcome === 'contended') await prisma.mcpRegistrySyncRun.update({ where: { id: run.id },
      data: { completedAt: new Date(), outcome: 'contended' } })
    return result
  } catch {
    // Do not persist upstream payloads, configuration or arbitrary provider errors in an operational log.
    const error = 'Public catalog refresh failed; the previous complete projection remains active'
    await prisma.mcpRegistrySyncRun.update({ where: { id: run.id },
      data: { completedAt: new Date(), outcome: 'failed', error, serversFailed: 1 } })
    return { ...emptyResult('failed'), ran: true, runId: run.id, error }
  }
}
