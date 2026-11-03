import type { FolderSyncConflictResolution, SyncPage } from '@nessie/schemas'

import type { StateSecurityDeps } from '../state-security.js'
import type { EngineStore } from './engine-store.js'
import { confinedPath, hashFile, installFile, lstatOrNull, trashItem } from './local-fs.js'
import type { ConflictBook } from './report.js'
import type { FolderSyncPaths } from './state-files.js'
import { recordTrashed } from './trash-book.js'

/**
 * A person's Keep mine / Keep Nessie's (A4, A12.2, C32). The choice acts on
 * the row as the person saw it: it applies only while the row's `occurredAt`,
 * the head version it was decided against and the copy's bytes still match.
 * Otherwise the row is re-reported open with a new `occurredAt` and the person
 * decides again. Applying a choice only changes local files; the next pass
 * carries it to Nessie the ordinary way — a trashed copy archives its page, a
 * canonical file holding the copy's bytes uploads.
 */

export type ResolutionRequest = {
  clientConflictId: string
  resolution: FolderSyncConflictResolution
  /** The `occurredAt` the person saw; null from the local console, which shows the live row. */
  expectedOccurredAt: string | null
}

export type ResolveContext = {
  teamDir: string
  paths: FolderSyncPaths
  store: EngineStore
  pages: ReadonlyMap<string, SyncPage>
  book: ConflictBook
  now: () => number
  security: StateSecurityDeps
}

export type ResolutionOutcome = 'resolved' | 'reopened' | 'not_found'

export const applyResolution = async (ctx: ResolveContext, request: ResolutionRequest): Promise<ResolutionOutcome> => {
  const row = ctx.book.get(request.clientConflictId)
  if (!row || row.state === 'resolved') return 'not_found'
  const report = row.report
  const clearOpenConflict = async () => {
    for (const entry of ctx.store.entries()) {
      if (entry.openConflict?.clientConflictId === report.clientConflictId) {
        await ctx.store.put({ ...entry, openConflict: null, state: entry.state === 'conflict' || entry.state === 'preserved' ? 'synced' : entry.state })
      }
    }
  }
  if (request.resolution === 'dismiss' || report.kind === 'info' || report.kind === 'error') {
    await clearOpenConflict()
    await ctx.book.resolve(report.clientConflictId, request.resolution)
    return 'resolved'
  }

  const copyPath = report.copy ? confinedPath(ctx.teamDir, report.copy.relPath) : null
  const copyFound = copyPath ? await lstatOrNull(copyPath) : null
  const copyHash = copyFound?.type === 'file' ? await hashFile(copyPath!) : null
  const head = report.pageId ? ctx.pages.get(report.pageId)?.head?.versionId ?? null : null
  const stale = (request.expectedOccurredAt !== null && request.expectedOccurredAt !== report.occurredAt)
    || (report.kind === 'conflicted_copy' && report.headVersionId !== undefined && report.headVersionId !== head)
    || (report.copy?.contentHash !== undefined && copyHash !== null && copyHash !== report.copy.contentHash)
    || (request.resolution === 'keep_mine' && report.kind === 'conflicted_copy' && copyHash === null)
  if (stale) {
    await ctx.book.reopen(report.clientConflictId, {
      ...report,
      occurredAt: new Date(ctx.now()).toISOString(),
      headVersionId: head,
      ...(report.copy
        ? {
          copy: {
            relPath: report.copy.relPath, pageId: report.copy.pageId, ...(copyHash ? { contentHash: copyHash } : {}),
          },
        }
        : {}),
    })
    return 'reopened'
  }

  if (report.kind === 'conflicted_copy' && request.resolution === 'keep_mine' && copyPath && copyHash) {
    // The canonical file takes the copy's bytes; the next pass uploads it as a new version.
    const canonical = confinedPath(ctx.teamDir, report.relPath)
    const current = await lstatOrNull(canonical)
    const currentHash = current?.type === 'file' ? await hashFile(canonical) : null
    await installFile(ctx.teamDir, copyPath, canonical, { expectHash: currentHash, readOnly: false, keepSource: true })
  }
  if (report.kind === 'conflicted_copy' && request.resolution === 'keep_nessie' && report.pageId) {
    // The canonical file may still hold edits made while the row was open, kept
    // in the copy (A4). Keep Nessie's must not send them as the canonical page:
    // the entry agrees on Nessie's version and the next pass fetches its bytes.
    const entry = ctx.store.entry(report.pageId)
    const canonical = entry ? confinedPath(ctx.teamDir, entry.relPath) : null
    const found = canonical ? await lstatOrNull(canonical) : null
    const hash = found?.type === 'file' ? await hashFile(canonical!) : null
    if (entry && hash !== null && hash !== entry.base.contentHash && hash === entry.openConflict?.copyHash) {
      await ctx.store.put({ ...entry, base: { ...entry.base, contentHash: hash } })
    }
  }
  const discardCopy = report.copy && copyFound
    && (report.kind === 'conflicted_copy' || request.resolution === 'keep_nessie')
  if (discardCopy) {
    const kept = await trashItem(
      ctx.paths.trash, ctx.teamDir, report.copy!.relPath,
      { fileId: copyFound!.fileId, contentHash: copyHash }, ctx.now(),
    )
    await recordTrashed(ctx.paths, report.copy!.relPath, kept, ctx.now(), ctx.security)
  }
  await clearOpenConflict()
  await ctx.book.resolve(report.clientConflictId, request.resolution)
  return 'resolved'
}
