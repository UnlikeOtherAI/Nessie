import {
  FOLDER_SYNC_MERGE_MAX_BYTES,
  FOLDER_SYNC_TIMING,
  type SyncPage,
} from '@nessie/schemas'

import { PHASE, operationKeyFor, pageKeyFor, quarantineCopyName } from './reconcile-model.js'
import { localUnchanged, type LocalState, type RemoteState } from './reconcile-classify.js'
import { readOnlyReasonCode, type ReconcileContext } from './reconcile-context.js'
import { baseName, idTag, isWithin, nameKey, parentPath, titleForLocalName } from './path-mapping.js'
import type { ExpectedLocal, ReconcileAction, RemoteParent, SyncEntry } from './types.js'

/**
 * One entry's row of the conflict matrix (plan §3): its local change L and
 * remote change R decide its actions. `reconciler.ts` classifies every entry
 * and precomputes the cross-entry decisions (which deleted folders come back,
 * which spaces were lost) before this runs top-down.
 */

export type EntryPlanState = {
  entry: SyncEntry
  L: LocalState | null
  R: RemoteState
  /** The page's mapped path; null when the page is gone or unmappable. */
  mapped: string | null
}

/** Cross-entry decisions, made before any entry is planned. */
export type EntryDecisions = {
  /** Locally deleted entries that come back (R4, C3, C5a, R1). */
  restore: ReadonlySet<string>
  /** Folders deleted in Nessie that are recreated around kept content (C5b). */
  recreate: ReadonlySet<string>
  /** Recreated folders whose only kept content is new local items: the row goes on the folder. */
  recreateRowOnFolder: ReadonlySet<string>
  /** Folders deleted in Nessie that cannot go to the trash whole (something inside stays). */
  keepWhole: ReadonlySet<string>
  /** Folders deleted locally whose whole subtree is archived by one archive. */
  archivedFolders: string[]
  /** Folders deleted in Nessie whose whole directory goes to the trash. */
  trashedFolders: string[]
  /** Archives the brake decides on. */
  archives: ArchiveCandidate[]
  /**
   * Untracked live folders a recreated folder adopted instead of making a
   * twin: another computer recreated it first, at the same path.
   */
  adoptedTwins: string[]
}

export type ArchiveCandidate = {
  action: Extract<ReconcileAction, { type: 'archiveRemote' }>
  /** Entries this archive removes (a folder archives its subtree). */
  affected: number
  spaceId: string
}

const SYNC_COMMENT = (computer: string) => `Synced from ${computer}`
const MERGE_COMMENT = (computer: string) => `Merged edits from ${computer}`

/**
 * R3 applies to exact Markdown documents and text files within the merge cap,
 * and only while the base text is held locally (A7): a missing base is R2,
 * never a fabricated ancestor.
 */
const mergeable = (entry: SyncEntry, page: SyncPage, size: number, hasBase: boolean): boolean => {
  if (!hasBase || entry.base.versionId === null || !page.head) return false
  if (size > FOLDER_SYNC_MERGE_MAX_BYTES || page.head.byteLength > FOLDER_SYNC_MERGE_MAX_BYTES) return false
  if (entry.kind === 'document') return page.fidelity === 'exact'
  return entry.kind === 'file'
    && (page.head.mime.startsWith('text/') || ['md', 'markdown', 'txt'].includes(page.head.extension ?? ''))
}

const isAncestorIn = (relPath: string, folders: readonly string[]): boolean =>
  folders.some((folder) => relPath !== folder && isWithin(relPath, folder))

export class EntryPlanner {
  constructor(
    private readonly ctx: ReconcileContext,
    private readonly decisions: EntryDecisions,
    /** Entries this pass settled with nothing to do. */
    private readonly settled: Set<string>,
  ) {}

  private get plan() { return this.ctx.plan }

  planEntry(state: EntryPlanState): void {
    const { entry, L, R } = state
    if (L === null) return
    if (entry.detail?.retryAt !== undefined && this.ctx.input.now < entry.detail.retryAt) return
    if (L.link) {
      this.plan.setState(entry, 'error', { code: 'link_not_synced', message: 'A link replaced this file.' })
      this.plan.record('link_not_synced', { pageId: entry.pageId, relPath: entry.relPath }, 'link')
      return
    }
    if (R.page && R.page.kind !== 'folder' && R.page.head === null) return
    if (R.page && state.mapped === null) {
      this.plan.setState(entry, 'error', { code: 'name_not_supported', message: 'This page has no path on disk.' })
      this.plan.record('name_not_supported', { pageId: entry.pageId, relPath: entry.relPath }, R.page.title)
      return
    }
    const cur = this.ctx.current(L.item?.relPath ?? entry.relPath)
    const changedHere = L.change === 'modified' || L.change === 'moved'
    if (changedHere && (!L.stable || L.needsHash)) {
      this.waiting(entry, L, cur)
      return
    }
    if (R.change === 'access_lost') return
    if (R.change === 'deleted') this.remoteDeleted(state, cur)
    else if (L.change === 'deleted') this.localDeleted(state)
    else this.present(state, cur)
  }

  private waiting(entry: SyncEntry, L: LocalState, cur: string): void {
    const since = L.item?.unopenableSinceMs ?? null
    if (since !== null && this.ctx.input.now - since >= FOLDER_SYNC_TIMING.waitingReportedAfterMs) {
      this.plan.record('file_in_use', { pageId: entry.pageId, relPath: cur }, String(since))
      this.plan.setState(entry, 'waiting', { code: 'file_in_use', message: 'Waiting for the file to close.' })
    } else {
      this.plan.setState(entry, 'waiting', { code: 'not_stable', message: 'Waiting for the file to settle.' })
    }
    if (entry.kind === 'folder' && L.item) {
      this.ctx.registerFolder(L.item.relPath, {
        spaceId: entry.spaceId, parent: { type: 'existing', pageId: entry.pageId },
      })
    }
  }

  private tooLarge(entry: SyncEntry, L: LocalState, cur: string): boolean {
    if (!L.item || L.item.size <= this.ctx.input.maxUploadBytes) return false
    if (entry) this.plan.setState(entry, 'error', { code: 'too_large', message: 'Too large to upload.' })
    this.plan.record('too_large', { pageId: entry?.pageId ?? null, relPath: cur }, L.contentHash ?? '')
    return true
  }

  private expectNow(L: LocalState, entry: SyncEntry): ExpectedLocal | null {
    return L.item ? this.ctx.expectItem(L.item, L.contentHash) : this.ctx.expectEntryLocal(entry)
  }

  // ── R deleted: archived in Nessie (R4, R5, C2, C5b) ──────────────────────

  private remoteDeleted(state: EntryPlanState, cur: string): void {
    const { entry, L } = state
    if (L!.change === 'deleted') {
      this.plan.add(PHASE.bookkeeping, { type: 'forgetEntry', pageId: entry.pageId, relPath: entry.relPath })
      return
    }
    if (isAncestorIn(entry.relPath, this.decisions.trashedFolders)) return
    const underRecreated = this.recreatedAncestor(entry)
    if (entry.kind === 'folder') {
      if (this.decisions.recreate.has(entry.pageId)) {
        const twin = L!.item ? this.ctx.twinAt(cur, this.decisions.adoptedTwins) : null
        if (twin?.kind === 'folder') this.adoptTwin(entry, L!, twin, cur)
        else this.recreate(entry, L!, cur)
        if (this.decisions.recreateRowOnFolder.has(entry.pageId)) {
          this.plan.record('folder_deleted_in_nessie_child_recreated', { pageId: entry.pageId, relPath: cur }, entry.pageId)
        }
      } else if (!this.decisions.keepWhole.has(entry.pageId)) {
        this.trash(entry, L!, cur)
        this.decisions.trashedFolders.push(entry.relPath)
      }
      return
    }
    if (!L!.contentChanged && L!.change !== 'moved') {
      this.trash(entry, L!, cur)
      return
    }
    if (this.tooLarge(entry, L!, cur)) return
    const twin = L!.item ? this.ctx.twinAt(cur, this.decisions.adoptedTwins) : null
    if (twin && twin.kind !== 'folder') {
      // Another computer recreated it here first: the twin takes the path and
      // this file is adopted or kept beside it, as any item in its way (C6).
      this.plan.add(PHASE.bookkeeping, { type: 'forgetEntry', pageId: entry.pageId, relPath: entry.relPath })
      this.ctx.release(L!.item!)
      return
    }
    this.recreate(entry, L!, cur)
    const reason = underRecreated ? 'folder_deleted_in_nessie_child_recreated' : 'deleted_in_nessie_edit_kept'
    this.plan.record(reason, { pageId: entry.pageId, relPath: cur }, L!.contentHash ?? cur)
  }

  private recreatedAncestor(entry: SyncEntry): boolean {
    let parentId = entry.parentPageId
    while (parentId !== null) {
      if (this.decisions.recreate.has(parentId)) return true
      parentId = this.ctx.input.entries.find((candidate) => candidate.pageId === parentId)?.parentPageId ?? null
    }
    return false
  }

  private trash(entry: SyncEntry, L: LocalState, cur: string): void {
    this.plan.add(PHASE.vacate, {
      type: 'trashLocal',
      pageId: entry.pageId,
      relPath: cur,
      expect: { base: entry.base, local: this.expectNow(L, entry) },
    }, cur)
  }

  /** Another computer recreated this folder first: the local folder becomes that page's. */
  private adoptTwin(entry: SyncEntry, L: LocalState, twin: SyncPage, cur: string): void {
    this.decisions.adoptedTwins.push(twin.id)
    this.plan.add(PHASE.bookkeeping, { type: 'forgetEntry', pageId: entry.pageId, relPath: entry.relPath })
    this.plan.add(PHASE.materialize, { type: 'adopt', pageId: twin.id, relPath: cur, base: this.ctx.headBase(twin) }, cur)
    this.ctx.registerFolder(L.item!.relPath, { spaceId: twin.spaceId, parent: { type: 'existing', pageId: twin.id } })
  }

  /** A new page for content Nessie deleted; the old entry is dropped and the file re-tracked. */
  private recreate(entry: SyncEntry, L: LocalState, cur: string): void {
    const resolved = this.ctx.parentFor(parentPath(cur))
    const title = titleForLocalName(baseName(cur), entry.kind) ?? entry.title
    if (!resolved) return
    const pageKey = pageKeyFor(this.ctx.input.passId, cur)
    this.plan.add(PHASE.bookkeeping, { type: 'forgetEntry', pageId: entry.pageId, relPath: entry.relPath })
    this.plan.add(PHASE.creates, {
      type: 'createRemote',
      pageKey,
      relPath: cur,
      kind: entry.kind === 'folder' ? 'folder' : entry.kind === 'document' ? 'document' : 'file',
      spaceId: resolved.spaceId,
      parent: resolved.parent,
      title,
      expect: { base: null, local: this.expectNow(L, entry) },
    }, cur)
    if (entry.kind === 'folder' && L.item) {
      this.ctx.registerFolder(L.item.relPath, { spaceId: resolved.spaceId, parent: { type: 'pending', pageKey } })
    }
  }

  // ── L deleted, page present (R5, R4/C3, C5a, R1) ─────────────────────────

  private localDeleted(state: EntryPlanState): void {
    const { entry, R } = state
    const page = R.page!
    const want = this.ctx.wanted(state.mapped!)
    if (this.decisions.restore.has(entry.pageId)) {
      if (this.ctx.claim(page, want) === 'wait') return
      this.ctx.materialize(page, want, entry.kind === 'folder' ? null : entry.base)
      if (entry.kind === 'folder') {
        this.ctx.registerFolder(want, { spaceId: page.spaceId, parent: { type: 'existing', pageId: page.id } })
      }
      this.restoreRow(entry, R, want)
      return
    }
    if (isAncestorIn(entry.relPath, this.decisions.archivedFolders)) return
    this.decisions.archives.push({
      action: {
        type: 'archiveRemote',
        pageId: entry.pageId,
        operationKey: operationKeyFor('archive', entry.pageId, page.revision, ''),
        relPath: entry.relPath,
        heldDeleteBatchId: null,
        descendantCount: this.ctx.descendantCount(entry.pageId),
        expect: { base: this.ctx.rebased(entry, page), local: null },
      },
      affected: entry.kind === 'folder'
        ? this.ctx.input.entries.filter((other) => isWithin(other.relPath, entry.relPath)).length
        : 1,
      spaceId: entry.spaceId,
    })
    if (entry.kind === 'folder') this.decisions.archivedFolders.push(entry.relPath)
  }

  private restoreRow(entry: SyncEntry, R: RemoteState, want: string): void {
    const page = R.page!
    const discriminator = `${entry.base.versionId ?? ''}:${page.head?.versionId ?? ''}:${page.revision}`
    if (page.readOnly) {
      this.plan.record(readOnlyReasonCode(page.readOnlyReason), { pageId: entry.pageId, relPath: want }, discriminator)
      return
    }
    if (!R.contentChanged && !R.moved) return
    const parentDeleted = this.decisions.restore.has(entry.parentPageId ?? '')
    const reason = parentDeleted && entry.kind !== 'folder' ? 'folder_deleted_here_child_restored' : 'deleted_here_restored'
    this.plan.record(reason, { pageId: entry.pageId, relPath: want }, discriminator)
  }

  // ── Both present ─────────────────────────────────────────────────────────

  private present(state: EntryPlanState, cur: string): void {
    const { entry, L, R } = state
    const page = R.page!
    const local = L!
    const mapped = state.mapped!
    const want = this.ctx.wanted(mapped)
    const readOnly = page.readOnly || entry.kind === 'spreadsheet'
    const ownLocal = local.change === 'moved' ? this.localStructure(entry, local, cur) : null
    if (ownLocal === 'unplaceable') {
      this.ctx.release(local.item!)
      this.localDeleted({ ...state, L: { ...local, change: 'deleted', item: null } })
      return
    }
    const remoteRenamed = page.parentPageId !== entry.parentPageId || page.spaceId !== entry.spaceId
      || page.title !== entry.title || baseName(mapped).normalize('NFC') !== baseName(entry.relPath).normalize('NFC')

    // R1: a read-only page's local edit or rename is never sent.
    if (readOnly && (local.contentChanged || ownLocal)) {
      if (local.contentChanged) {
        const slash = cur.lastIndexOf('/')
        const copy = this.ctx.reserve(`${cur.slice(0, slash + 1)}${quarantineCopyName(cur.slice(slash + 1), this.ctx.stamp)}`)
        this.plan.add(PHASE.vacate, {
          type: 'quarantine',
          pageId: entry.pageId,
          relPath: cur,
          copyRelPath: copy,
          reason: readOnlyReasonCode(page.readOnlyReason ?? (entry.kind === 'spreadsheet' ? 'spreadsheet' : null)),
          expect: { base: entry.base, local: this.expectNow(local, entry) },
        }, cur)
        this.ctx.movedLocally(cur, copy)
        if (this.ctx.claim(page, want) !== 'wait') this.ctx.materialize(page, want, entry.base)
      } else {
        this.moveLocal(entry, cur, want, local)
        this.plan.record(readOnlyReasonCode(page.readOnlyReason), { pageId: entry.pageId, relPath: want }, cur)
      }
      return
    }

    // A4: while a conflict row is open, divergence goes to its copy page.
    const open = this.openConflict(entry)
    if (open && local.contentChanged && entry.kind !== 'folder') {
      this.divergeIntoCopy(entry, local, page, R, cur, open)
      return
    }

    // Both sides changed it to the same bytes (C33): nothing to send, nothing to keep apart.
    const sameAsHead = local.contentChanged && R.contentChanged && local.contentHash !== null
      && local.contentHash === page.head?.contentHash
    // C1, C24: both sides changed the content.
    if (local.contentChanged && R.contentChanged && !sameAsHead) {
      this.bothChanged(entry, local, page, cur, want, ownLocal !== null || remoteRenamed || cur !== want)
      return
    }

    // Structure (R6): server wins a name both sides changed (C4).
    let finalPath = cur
    if (ownLocal && remoteRenamed) {
      // A name both sides changed to the same name in another case is still
      // Nessie's spelling; only a different name is worth a row.
      if (cur !== want) finalPath = this.moveLocal(entry, cur, want, local)
      if (nameKey(cur) !== nameKey(want)) {
        this.plan.record('renamed_in_nessie', { pageId: entry.pageId, relPath: finalPath }, `${page.revision}:${cur}`)
      } else if (cur === want && entry.kind !== 'folder' && !local.contentChanged && !R.contentChanged) {
        // Both sides made the same rename: the entry takes the new place.
        const base = this.ctx.rebased(entry, page)
        this.plan.add(PHASE.materialize, { type: 'adopt', pageId: entry.pageId, relPath: cur, base }, cur)
      }
    } else if (ownLocal) {
      this.plan.add(PHASE.remoteMoves, {
        type: 'moveRemote',
        pageId: entry.pageId,
        operationKey: operationKeyFor('move', entry.pageId, page.revision, ownLocal.spaceId,
          JSON.stringify(ownLocal.parent), ownLocal.title),
        fromRelPath: entry.relPath,
        toRelPath: cur,
        spaceId: ownLocal.spaceId,
        parent: ownLocal.parent,
        title: ownLocal.title,
        expect: { base: this.ctx.headBase(page), local: this.expectNow(local, entry) },
      }, cur)
      this.ctx.movedRemotely(want, cur)
    } else if (cur !== want) {
      finalPath = this.moveLocal(entry, cur, want, local)
    }
    if (entry.kind === 'folder') {
      this.ctx.registerFolder(local.item?.relPath ?? entry.relPath, {
        spaceId: page.spaceId, parent: { type: 'existing', pageId: entry.pageId },
      })
      if (!this.plan.touches(entry.pageId)) this.settled.add(entry.pageId)
      return
    }

    // Content.
    if (sameAsHead) {
      this.plan.add(PHASE.materialize, { type: 'adopt', pageId: entry.pageId, relPath: finalPath, base: this.ctx.headBase(page) }, finalPath)
    } else if (local.contentChanged) {
      if (this.tooLarge(entry, local, finalPath)) return
      this.plan.add(PHASE.content, {
        type: 'upload',
        pageId: entry.pageId,
        operationKey: operationKeyFor('upload', entry.pageId, page.revision, local.contentHash ?? ''),
        relPath: finalPath,
        kind: entry.kind === 'document' ? 'document' : 'file',
        changeComment: SYNC_COMMENT(this.ctx.input.computerLabel),
        expect: { base: this.ctx.rebased(entry, page), local: this.expectNow(local, entry) },
      }, finalPath)
    } else if ((!ownLocal || remoteRenamed)
      && (R.contentChanged || R.renderingChanged || page.readOnly !== (entry.remote?.readOnly ?? page.readOnly))) {
      // (A move this pass sends first: replacing the file now would fail the move's
      // check and leave the entry at the new path under the old parent.)
      this.plan.add(PHASE.materialize, {
        type: 'download',
        pageId: entry.pageId,
        versionId: page.head!.versionId,
        relPath: finalPath,
        contentHash: page.head!.contentHash,
        byteLength: page.head!.byteLength,
        readOnly: page.readOnly,
        expect: { base: entry.base, local: this.expectNow(local, entry) },
      }, finalPath)
    }
    if (!this.plan.touches(entry.pageId)) this.settled.add(entry.pageId)
  }

  /** C1: merge text cleanly (R3), otherwise keep both (R2). */
  private bothChanged(
    entry: SyncEntry, local: LocalState, page: SyncPage, cur: string, want: string, structureChanged: boolean,
  ): void {
    if (this.tooLarge(entry, local, cur)) return
    const copy = this.ctx.reserve(this.ctx.conflictedCopyPath(cur))
    const expectLocal = this.expectNow(local, entry)
    const conflictCopy = {
      type: 'conflictCopy' as const,
      pageId: entry.pageId,
      relPath: cur,
      copyRelPath: copy,
      reason: 'edited_on_both_sides' as const,
      expect: { base: entry.base, local: expectLocal },
    }
    const merge = !structureChanged && mergeable(
      entry, page, local.item?.size ?? Number.POSITIVE_INFINITY, this.ctx.input.mergeBases.has(entry.pageId),
    )
    if (merge) {
      this.plan.add(PHASE.content, {
        type: 'merge',
        pageId: entry.pageId,
        operationKey: operationKeyFor('merge', entry.pageId, page.revision, local.contentHash ?? '', page.head!.versionId),
        relPath: cur,
        baseVersionId: entry.base.versionId!,
        remoteVersionId: page.head!.versionId,
        changeComment: MERGE_COMMENT(this.ctx.input.computerLabel),
        expect: { base: this.ctx.headBase(page), local: expectLocal },
        fallback: conflictCopy,
      }, cur)
    } else {
      this.plan.add(PHASE.vacate, conflictCopy, cur)
    }
    // Keep both (A12.9): copy aside → create the copy page → download the
    // head. After a merge fallback the copy exists and the path is free;
    // after a clean merge neither holds, so the follow-ups fail their checks
    // and drop.
    this.ctx.movedLocally(cur, copy)
    const resolved = this.ctx.parentFor(parentPath(copy))
    const title = titleForLocalName(baseName(copy), entry.kind)
    if (resolved && title !== null) this.createCopyPage(entry, copy, resolved, title, expectLocal, merge)
    if (this.ctx.claim(page, want) !== 'wait') this.ctx.materialize(page, want, entry.base, PHASE.mergeFollowUps)
  }

  private createCopyPage(
    entry: SyncEntry, copy: string, resolved: { spaceId: string; parent: RemoteParent }, title: string,
    expectLocal: ExpectedLocal | null, merge: boolean,
  ): void {
    this.plan.add(merge ? PHASE.mergeFollowUps : PHASE.creates, {
      type: 'createRemote',
      pageKey: pageKeyFor(this.ctx.input.passId, copy),
      relPath: copy,
      kind: entry.kind === 'document' ? 'document' : 'file',
      spaceId: resolved.spaceId,
      parent: resolved.parent,
      title,
      expect: { base: null, local: expectLocal },
    }, copy)
  }

  /** The entry's open conflict, unless its copy page has since gone from Nessie. */
  private openConflict(entry: SyncEntry): NonNullable<SyncEntry['openConflict']> | null {
    const open = entry.openConflict ?? null
    if (!open) return null
    if (open.copyPageId !== null && !this.ctx.pages.has(open.copyPageId)) return null
    return open
  }

  /**
   * A4: the canonical file moved on again while its conflict row is open (an
   * editor still saving it). The new bytes become a new version of the copy
   * page; the canonical page is not written. Once the copy holds them, a newer
   * Nessie head may replace the canonical file again — the bytes are kept.
   */
  private divergeIntoCopy(
    entry: SyncEntry, local: LocalState, page: SyncPage, R: RemoteState, cur: string,
    open: NonNullable<SyncEntry['openConflict']>,
  ): void {
    const detail = { code: 'edited_on_both_sides' as const, message: 'Your edits go to the conflicted copy.' }
    if (open.copyPageId === null) {
      this.plan.setState(entry, 'conflict', detail)
      return
    }
    const copyPage = this.ctx.pages.get(open.copyPageId)!
    const preserved = local.contentHash !== null
      && (local.contentHash === copyPage.head?.contentHash || local.contentHash === open.copyHash)
    this.plan.setState(entry, preserved ? 'preserved' : 'conflict', detail)
    if (preserved) {
      if (R.contentChanged && this.ctx.claim(page, cur) !== 'wait') {
        this.plan.add(PHASE.materialize, {
          type: 'download',
          pageId: entry.pageId,
          versionId: page.head!.versionId,
          relPath: cur,
          contentHash: page.head!.contentHash,
          byteLength: page.head!.byteLength,
          readOnly: page.readOnly,
          expect: { base: entry.base, local: this.expectNow(local, entry) },
        }, cur)
      }
      return
    }
    if (this.tooLarge(entry, local, cur)) return
    this.plan.add(PHASE.content, {
      type: 'upload',
      pageId: copyPage.id,
      operationKey: operationKeyFor('upload', copyPage.id, copyPage.revision, local.contentHash ?? ''),
      relPath: cur,
      kind: entry.kind === 'document' ? 'document' : 'file',
      changeComment: SYNC_COMMENT(this.ctx.input.computerLabel),
      expect: { base: this.ctx.headBase(copyPage), local: this.expectNow(local, entry) },
    }, cur)
  }

  /**
   * Move a tracked file to where Nessie now maps it. A path another tracked
   * file still holds is never overwritten: when that file is about to take
   * this one's place (two names swapped in Nessie), both go through a hidden
   * parking name first; otherwise this one waits a pass for the holder to
   * move. The executor's journal completes a parked move after a crash.
   */
  private moveLocal(entry: SyncEntry, cur: string, want: string, local: LocalState): string {
    if (this.ctx.claim(this.ctx.pages.get(entry.pageId)!, want, false) === 'wait') return cur
    const expect = { base: entry.base, local: this.expectNow(local, entry) }
    const holderPath = this.ctx.raw(want)
    // Exact paths: an NFD name and its NFC twin are two files, though one name key.
    // The holder is the entry at that path, or the one whose item was moved there (by its file id).
    // On a case-insensitive disk an item named like `want` in another case holds it too.
    const own = local.item?.relPath ?? entry.relPath
    const held = this.ctx.local.byPath.get(holderPath) ?? [...this.ctx.local.byPath.values()]
      .find((item) => item.relPath !== own && item.relPath.toLowerCase() === holderPath.toLowerCase())
    const holder = held && held.relPath !== own
      ? this.ctx.input.entries.find((other) => other.pageId !== entry.pageId && (other.relPath === holderPath
        || (held.fileId !== null && other.local?.fileId === held.fileId)))
      : undefined
    let from = cur
    const holderMapped = holder ? this.ctx.mapping.paths.get(holder.pageId) : undefined
    // A holder whose page is gone is trashed before any local move runs,
    // unless an edit keeps it there as a new page (C2, C5b): then wait a pass.
    if (holder && !holderMapped && this.keptInPlace(holder)) return cur
    // Into a path below its own name ("DOCS" into "Docs/DOCS" on a disk that ignores case): park it first.
    const intoItself = want.toLowerCase().startsWith(`${cur.toLowerCase()}/`)
    if ((holder && holderMapped) || intoItself) {
      if (!intoItself && nameKey(this.ctx.wanted(holderMapped!)) !== nameKey(cur)) return cur
      from = `${parentPath(cur)}/.nessie-sync-move-${idTag(entry.pageId)}`
      this.plan.add(PHASE.vacate, { type: 'moveLocal', pageId: entry.pageId, fromRelPath: cur, toRelPath: from, expect }, cur)
    }
    this.plan.add(PHASE.localMoves, { type: 'moveLocal', pageId: entry.pageId, fromRelPath: from, toRelPath: want, expect }, want)
    this.ctx.movedLocally(cur, want)
    return want
  }

  /** A tracked item whose page is gone that stays where it is (recreated), rather than going to the trash. */
  private keptInPlace(holder: SyncEntry): boolean {
    if (holder.kind === 'folder') return this.decisions.recreate.has(holder.pageId) || this.decisions.keepWhole.has(holder.pageId)
    const item = this.ctx.local.byPath.get(holder.relPath)
    const hash = item?.contentHash ?? (item && localUnchanged(holder.local, item) ? holder.local!.contentHash : null)
    return hash === null || hash !== holder.base.contentHash
  }

  /**
   * What a local move asks of the page: a new parent, space or title. Null
   * when the move changes none (an enclosing folder moved, or the name only
   * differs in Unicode normalisation); `unplaceable` when the item left every
   * space (it is then a delete of the page and a local item that cannot sync)
   * or went to another space: Nessie moves a page between spaces only by its own
   * transfer (the sync move route refuses `other_space`), so the page is
   * archived and the item becomes a new page where it now is.
   */
  private localStructure(
    entry: SyncEntry, local: LocalState, cur: string,
  ): { spaceId: string; parent: RemoteParent; title: string } | null | 'unplaceable' {
    const resolved = this.ctx.parentFor(parentPath(cur))
    if (!resolved || resolved.spaceId !== entry.spaceId) return 'unplaceable'
    const renamed = baseName(local.item!.relPath).normalize('NFC') !== baseName(entry.relPath).normalize('NFC')
    const title = renamed ? titleForLocalName(baseName(cur), entry.kind) : entry.title
    if (title === null) return 'unplaceable'
    const sameParent = resolved.parent.type === 'existing' && resolved.parent.pageId === entry.parentPageId
    if (sameParent && resolved.spaceId === entry.spaceId && title === entry.title) return null
    return { spaceId: resolved.spaceId, parent: resolved.parent, title }
  }
}
