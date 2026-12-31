import { ICONS } from '../../../primitives/icons'
import type { LucideIcon } from 'lucide-react'
import { KNOWLEDGE_ICONS } from '../knowledge-icons'
import type {
  KnowledgeAccessSummary,
  KnowledgeIndexingState,
  KnowledgePageShareAccess,
} from '@nessie/schemas'
import { isArchiveFilename, spreadsheetSourceFor } from '../../../shared/file-icons'
import type { ContextMenuItem } from '../../../overlays/ContextMenu'
import { newFileTypeItems, type NewFileTypeContext } from './new-file-types'
import { finderText } from './finder-text'

/**
 * What a right-click offers, as data (menus-and-dialogs.md §2).
 *
 * A pure function of the row, the column it is in and what the viewer may do,
 * so every row of §2's tables is a unit test rather than a screenshot. The
 * hook that mounts it ({@link useFinderMenus}) owns the anchoring, the focus
 * and the dialogs; nothing about enablement or ordering lives there.
 *
 * Two rules the tables encode and this file enforces:
 *
 * 1. **"Sharing…" is one word everywhere, and what it opens is not.** The
 *    label never changes, so nobody hunts for a "Share" that is not there;
 *    {@link sharingSurfaceFor} decides whether the click lands on a surface
 *    that grants or one that reads out, and that decision is made from the
 *    item's access mode alone.
 * 2. **An item the server will refuse is not offered.** Where it has to be
 *    visible (the menu would otherwise be one item long), it is disabled with
 *    a reason on `title`, which is the design-system's cure for a grey
 *    control nobody can explain.
 */

export type FinderMenuKind = 'folder' | 'document' | 'file' | 'spreadsheet' | 'package'

/** The facts a row contributes; everything else comes from the column. */
export type FinderMenuPage = {
  publishedReadOnly?: boolean
  coreDocument?: boolean
  id: string
  title: string
  kind: FinderMenuKind
  status: 'draft' | 'published' | 'archived' | (string & {})
  indexing?: KnowledgeIndexingState
  /** A task folder names its ticket. */
  taskId?: string | null
  /** Shared with me only: the level the viewer holds over somebody else's page. */
  access?: KnowledgePageShareAccess
  /** A direct grant need not include any part of the owner's folder tree. */
  hasVisibleFolder?: boolean
}

/** A row of the root column; the variants differ in what they can be asked. */
export type FinderMenuRootRow =
  | { role: 'personal' }
  | { role: 'project'; projectId: string | null }
  | { role: 'shared'; canWrite: boolean; canManageAccess: boolean }
  | { role: 'agent'; agentId: string; canManageAccess: boolean }
  | { role: 'link' }

export type FinderMenuTarget =
  /** A page row in a folder column, or in Latest / Shared with me. */
  | { kind: 'page'; page: FinderMenuPage; virtual: boolean }
  /** Two or more rows selected together. */
  | { kind: 'selection'; pages: FinderMenuPage[] }
  | { kind: 'root-row'; row: FinderMenuRootRow }
  /** The empty background of a column. */
  | { kind: 'background'; column: 'root' | 'virtual' | 'folder' }

/**
 * What the viewer may do here. `canShare` is deliberately separate from
 * `canWrite`: writing is about the folder, sharing is about who owns it.
 */
export type FinderMenuCapabilities = {
  canWrite: boolean
  canManageAccess: boolean
  /** The access mode of the item — what "Sharing…" will open. */
  accessMode: KnowledgeAccessSummary['mode'] | 'unknown'
  /** The viewer may actually grant: their own personal documents. */
  canShare: boolean
  /** Only a person publishes. An agent's draft goes through the approval. */
  actorIsPerson: boolean
  /**
   * The viewer may set up a document trigger here — the Triggers routes' own
   * owner gate, as the space's Finder read answers it — and the space is one a
   * public project channel may watch.
   */
  canCreateDocumentTriggers?: boolean
}

/** Everything a menu item can do. The hook binds each to the current target. */
export type FinderMenuHandlers = {
  open: () => void
  openEditor: () => void
  getInfo: () => void
  sharing: () => void
  versionHistory: () => void
  publish: () => void
  rename: () => void
  moveTo?: () => void
  copyLink: () => void
  remove: () => void
  download: () => void
  uploadVersion: () => void
  unarchive?: () => void
  newFolderInside: () => void
  newDocumentInside: () => void
  /**
   * "Open as spreadsheet" on an uploaded `.xlsx`/`.csv`/`.tsv` file node: a
   * new spreadsheet page beside it, the file itself untouched. Absent where
   * the host has not mounted the conversion.
   */
  openAsSpreadsheet?: () => void
  uploadFiles?: () => void
  showInFolder: () => void
  removeShare: () => void
  retryIndexing: () => void
  refresh: () => void
  openTicket: () => void
  openProject?: () => void
  openAgent?: () => void
  newSharedFolder?: () => void
  spaceSettings: () => void
  newFolder?: () => void
  newDocument: () => void
  /**
   * The background menu's own "New …" rows, from `new-file-types.ts`. The
   * column supplies the folder they land in; the registry decides what the
   * answers are, so a kind added there appears here and in the toolbar at
   * once.
   */
  newFileTypeContext?: NewFileTypeContext
  /**
   * "Tell an agent when this changes…": the Triggers editor on a document
   * trigger for this folder or page. Absent where the host has not mounted it.
   */
  tellAgent?: () => void
  /** "Open review thread": set only for a page a document trigger reviewed in a thread the viewer may open. */
  openReviewThread?: () => void
}

export type FinderMenuInput = {
  target: FinderMenuTarget
  capabilities: FinderMenuCapabilities
  handlers: FinderMenuHandlers
}

/**
 * Whether "Sharing…" opens a surface that grants access or one that reads it
 * out. **This is the branch the owner asked for**, and it is deliberately one
 * expression: a personal document is the only thing a person hands to another
 * person, and everywhere else access follows the container's membership, so
 * the dialog reports rather than offers.
 *
 * `unknown` reads out. A surface that is not yet sure what it is looking at
 * must not show a grant control it may have to take away.
 */
export const sharingSurfaceFor = (
  accessMode: FinderMenuCapabilities['accessMode'],
  canShare: boolean,
): 'grant' | 'readout' => (accessMode === 'personal' && canShare ? 'grant' : 'readout')

const SEPARATOR: ContextMenuItem = { kind: 'separator' }

type FinderMenuItemOptions = Omit<Partial<Extract<ContextMenuItem, { kind: 'item' }>>, 'icon' | 'outlineIcon'> & {
  icon?: LucideIcon
  outlineIcon?: LucideIcon
}

const item = (
  id: string,
  label: string,
  onSelect: () => void,
  extra: FinderMenuItemOptions = {},
): ContextMenuItem => {
  const { icon, outlineIcon, ...props } = extra
  return {
    id,
    kind: 'item',
    label,
    onSelect,
    ...props,
    ...(outlineIcon || icon ? { outlineIcon: outlineIcon ?? icon } : {}),
  }
}

/** Drops the separators a removed group left behind, at both ends and doubled. */
const tidy = (items: ContextMenuItem[]): ContextMenuItem[] => {
  const out: ContextMenuItem[] = []
  for (const next of items) {
    if (next.kind === 'separator') {
      if (out.length === 0) continue
      if (out[out.length - 1]?.kind === 'separator') continue
    }
    out.push(next)
  }
  while (out[out.length - 1]?.kind === 'separator') out.pop()
  return out
}

const RETRYABLE = (indexing: KnowledgeIndexingState | undefined): boolean =>
  indexing?.state === 'failed'

/** The accessible name of the panel — "Actions for Lease.pdf". */
export const finderMenuLabel = (target: FinderMenuTarget): string => {
  switch (target.kind) {
    case 'page':
      return finderText('actionsForItem', 'Actions for {{title}}', { title: target.page.title })
    case 'selection':
      return finderText('actionsForItems', 'Actions for {{count}} items', { count: target.pages.length })
    case 'root-row':
      return finderText('actionsForFolder', 'Actions for this folder')
    case 'background':
      return target.column === 'root' ? finderText('actionsForDocuments', 'Actions for Documents') : finderText('actionsForFolder', 'Actions for this folder')
  }
}

// ── A page row ──────────────────────────────────────────────────────────────

const pageItems = (
  page: FinderMenuPage,
  virtual: boolean,
  caps: FinderMenuCapabilities,
  on: FinderMenuHandlers,
): ContextMenuItem[] => {
  if (page.publishedReadOnly) return [
    item('open', finderText('open', 'Open'), on.open, { icon: KNOWLEDGE_ICONS.fileText }),
  ]
  // A row reached through somebody else's share: `access` is what the server
  // will actually allow, and it outranks the column's `canWrite`.
  const grantee = page.access !== undefined
  const mayEdit = grantee ? page.access === 'edit' : caps.canWrite
  // The tree and the audience stay the owner's, whatever the level.
  const mayOwn = !grantee && caps.canWrite
  const folder = page.kind === 'folder'
  const file = page.kind === 'file'
  const sheet = page.kind === 'spreadsheet'
  const livePackage = page.kind === 'package'
  // A file node whose bytes could become a workbook — and the one extension
  // that looks like it could and cannot.
  const source = file ? spreadsheetSourceFor(page.title) : 'no'

  return tidy([
    item('open', finderText('open', 'Open'), on.open, {
      icon: folder ? KNOWLEDGE_ICONS.folderOpen : sheet ? KNOWLEDGE_ICONS.spreadsheet : KNOWLEDGE_ICONS.fileText,
    }),
    ...(file ? [item('download', finderText('download', 'Download'), on.download, {
      icon: KNOWLEDGE_ICONS.download,
      shortcut: 'Mod+Shift+S',
    })] : []),
    ...(file && isArchiveFilename(page.title) && mayEdit && page.hasVisibleFolder !== false && on.unarchive
      ? [item('unarchive', finderText('unarchive', 'Unarchive'), on.unarchive, {
        icon: KNOWLEDGE_ICONS.folderOpen,
      })] : []),
    // Building a workbook from an upload is additive — the file node stays,
    // so a person who wanted the bytes can still download exactly what they
    // uploaded — which is why it sits beside Download rather than replacing
    // it.
    ...(source !== 'no' && mayEdit && on.openAsSpreadsheet
      ? [item('open-as-spreadsheet', finderText('openAsSpreadsheet', 'Open as spreadsheet'), on.openAsSpreadsheet, {
        disabled: source === 'legacy-xls',
        // `disabledReason` is what the panel puts on `title`, so a keyboard
        // user hears why the row is grey instead of finding it merely dead.
        disabledReason: source === 'legacy-xls'
          ? finderText('legacyXlsReason', 'Old .xls files can’t be opened here — save it as .xlsx and upload that')
          : undefined,
        icon: KNOWLEDGE_ICONS.spreadsheet,
      })]
      : []),
    // On a virtual row the second item is the way back to where the row
    // actually lives; in a folder column it is the way into the editor.
    ...(virtual && page.hasVisibleFolder !== false
      ? [item('show-in-folder', finderText('showInFolder', 'Show in folder'), on.showInFolder, {
        icon: KNOWLEDGE_ICONS.search,
      })]
      : !virtual && page.kind === 'document' && mayEdit
        ? [item('edit', finderText('edit', 'Edit'), on.openEditor, { icon: KNOWLEDGE_ICONS.pencilLine })]
        // A spreadsheet has no second "Edit": opening it *is* opening the
        // editor, and a row offering both would promise two different screens.
        : []),
    SEPARATOR,
    item('get-info', finderText('getInfo', 'Get Info'), on.getInfo, { icon: KNOWLEDGE_ICONS.circleInfo, shortcut: 'Mod+I' }),
    ...(folder && page.taskId
      ? [item('open-ticket', finderText('openTicket', 'Open ticket'), on.openTicket, { icon: KNOWLEDGE_ICONS.arrowUpRight })]
      : []),
    item('sharing', finderText('sharingMenu', 'Share'), on.sharing, { icon: KNOWLEDGE_ICONS.users }),
    ...(folder ? [] : [item('history', finderText('versionHistory', 'Version history'), on.versionHistory, {
      icon: KNOWLEDGE_ICONS.history,
    })]),
    ...(file && mayEdit
      ? [item('upload-version', finderText('uploadNewVersion', 'Upload new version…'), on.uploadVersion, {
        icon: KNOWLEDGE_ICONS.upload,
      })]
      : []),
    ...(RETRYABLE(page.indexing) && mayEdit
      ? [item('retry-indexing', finderText('retryIndexing', 'Retry indexing'), on.retryIndexing, { icon: KNOWLEDGE_ICONS.refresh })]
      : []),
    SEPARATOR,
    // A document trigger watches a folder or a document or file where it
    // lives — never a spreadsheet, whose saves are live cell edits, and never
    // from a virtual row standing somewhere else.
    ...(!sheet && !livePackage && !virtual && on.openReviewThread
      ? [item('open-review-thread', finderText('openReviewThread', 'Open review thread'), on.openReviewThread, { icon: KNOWLEDGE_ICONS.message })]
      : []),
    ...(!sheet && !livePackage && !virtual && caps.canCreateDocumentTriggers && on.tellAgent
      ? [item('tell-agent', finderText('tellAgent', 'Tell an agent when this changes…'), on.tellAgent, { icon: KNOWLEDGE_ICONS.bot })]
      : []),
    SEPARATOR,
    // Publishing is the owner's act. An agent actor never sees it: its draft
    // goes to the approval queue, which is a different mechanism entirely.
    ...((page.kind === 'document' || (file && !page.coreDocument))
      && mayOwn && page.status === 'draft' && caps.actorIsPerson
      ? [item('publish', finderText('publish', 'Publish'), on.publish, { icon: KNOWLEDGE_ICONS.arrowUpRight })]
      : []),
    // New folder inside needs a position in a folder, which a virtual row
    // (standing somewhere else) does not have.
    ...(folder && !virtual && mayEdit
      ? [item('new-folder-inside', finderText('newFolderInside', 'New folder inside'), on.newFolderInside, {
        icon: KNOWLEDGE_ICONS.folderPlus,
        outlineIcon: KNOWLEDGE_ICONS.folderPlus,
      })]
      : []),
    ...(mayEdit ? [item('rename', finderText('rename', 'Rename'), on.rename, {
      icon: KNOWLEDGE_ICONS.pencilLine,
      shortcut: 'F2',
    })] : []),
    // Every item below is gated on its own handler as well as on permission:
    // where the host has not mounted the surface an item opens, the item is
    // absent rather than inert. A menu row that does nothing is worse than one
    // that is not there.
    ...(mayOwn && on.moveTo
      ? [item('move-to', finderText('moveTo', 'Move to…'), on.moveTo, { icon: KNOWLEDGE_ICONS.arrowLeftRight })]
      : []),
    SEPARATOR,
    item('copy-link', finderText('copyLink', 'Copy link'), on.copyLink, { icon: KNOWLEDGE_ICONS.link }),
    SEPARATOR,
    ...(grantee
      ? [item('remove-share', finderText('removeFromShared', 'Remove from Shared with me'), on.removeShare, {
        destructive: true,
        icon: KNOWLEDGE_ICONS.userMinus,
      })]
      : mayOwn
        ? [item('delete', finderText('delete', 'Delete…'), on.remove, { destructive: true, icon: KNOWLEDGE_ICONS.trash })]
        : []),
  ])
}

// ── Two or more rows ────────────────────────────────────────────────────────

const selectionItems = (
  pages: FinderMenuPage[],
  caps: FinderMenuCapabilities,
  on: FinderMenuHandlers,
): ContextMenuItem[] => {
  const owned = pages.every((page) => page.access === undefined && !page.publishedReadOnly)
  return tidy([
    item('get-info', finderText('getInfo', 'Get Info'), on.getInfo, { icon: KNOWLEDGE_ICONS.circleInfo, shortcut: 'Mod+I' }),
    // The design's words, not a count: the confirm and the toast carry the
    // number, and a menu item that changes width with the selection is noise.
    ...(pages.length > 0
      ? [item('download', finderText('download', 'Download'), on.download, { icon: KNOWLEDGE_ICONS.download })]
      : []),
    ...(caps.canWrite && on.moveTo && owned
      ? [item('move-to', finderText('moveTo', 'Move to…'), on.moveTo, { icon: KNOWLEDGE_ICONS.arrowLeftRight })]
      : []),
    SEPARATOR,
    ...(caps.canWrite && owned
      ? [item('delete', finderText('delete', 'Delete…'), on.remove, { destructive: true, icon: KNOWLEDGE_ICONS.trash })]
      : []),
  ])
}

// ── A root row ──────────────────────────────────────────────────────────────

const rootRowItems = (
  row: FinderMenuRootRow,
  on: FinderMenuHandlers,
): ContextMenuItem[] => {
  if (row.role === 'link') return [item('open', finderText('open', 'Open'), on.open, { icon: KNOWLEDGE_ICONS.folderOpen })]
  const info = item('get-info', finderText('getInfo', 'Get Info'), on.getInfo, {
    icon: KNOWLEDGE_ICONS.circleInfo,
    shortcut: 'Mod+I',
  })
  if (row.role === 'personal' || row.role === 'project') {
    return tidy([
      item('open', finderText('open', 'Open'), on.open, { icon: KNOWLEDGE_ICONS.folderOpen }),
      ...(row.role === 'project' && on.openProject
        ? [item('open-project', finderText('openProject', 'Open project'), on.openProject, { icon: KNOWLEDGE_ICONS.arrowUpRight })]
        : []),
      SEPARATOR,
      info,
      item('sharing', finderText('sharingMenu', 'Share'), on.sharing, { icon: KNOWLEDGE_ICONS.users }),
    ])
  }
  if (row.role === 'agent') {
    return tidy([
      item('open', finderText('open', 'Open'), on.open, { icon: KNOWLEDGE_ICONS.folderOpen }),
      ...(on.openAgent
        ? [item('open-agent', finderText('openAgent', 'Open agent'), on.openAgent, { icon: KNOWLEDGE_ICONS.arrowUpRight })]
        : []),
      SEPARATOR,
      info,
      item('sharing', finderText('sharingMenu', 'Share'), on.sharing, { icon: KNOWLEDGE_ICONS.users }),
    ])
  }
  return tidy([
    item('open', finderText('open', 'Open'), on.open, { icon: KNOWLEDGE_ICONS.folderOpen }),
    SEPARATOR,
    info,
    ...(row.canManageAccess || row.canWrite
      ? [item('space-settings', finderText('sharingSettings', 'Sharing & settings…'), on.spaceSettings, { icon: KNOWLEDGE_ICONS.users })]
      : [item('sharing', finderText('sharingMenu', 'Share'), on.sharing, { icon: KNOWLEDGE_ICONS.users })]),
    ...(row.canWrite ? [item('rename', finderText('rename', 'Rename'), on.rename, {
      icon: KNOWLEDGE_ICONS.pencilLine,
      shortcut: 'F2',
    })] : []),
    SEPARATOR,
    ...(row.canWrite
      ? [item('delete', finderText('delete', 'Delete…'), on.remove, { destructive: true, icon: KNOWLEDGE_ICONS.trash })]
      : []),
  ])
}

// ── The empty background ────────────────────────────────────────────────────

const backgroundItems = (
  column: 'root' | 'virtual' | 'folder',
  caps: FinderMenuCapabilities,
  on: FinderMenuHandlers,
): ContextMenuItem[] => {
  if (column === 'root') {
    return tidy([
      ...(on.newSharedFolder
        ? [item('new-shared-folder', finderText('newSpace', 'New space…'), on.newSharedFolder, {
          icon: KNOWLEDGE_ICONS.folderPlus,
          outlineIcon: KNOWLEDGE_ICONS.folderPlus,
        })]
        : []),
      SEPARATOR,
      item('refresh', finderText('refresh', 'Refresh'), on.refresh, { icon: KNOWLEDGE_ICONS.refresh }),
    ])
  }
  // A virtual folder has no other way to ask again: its rows are a listing the
  // server computed, not a folder anybody writes into.
  if (column === 'virtual') {
    return [item('refresh', finderText('refresh', 'Refresh'), on.refresh, { icon: KNOWLEDGE_ICONS.refresh })]
  }
  // "New document", "Upload files…" and every kind a later integrator adds
  // come from `new-file-types.ts` — the same array the toolbar's New menu
  // reads. Until the context is mounted the column keeps its own two rows, so
  // a host that has not wired the registry still gets a working menu.
  const newRows: ContextMenuItem[] = on.newFileTypeContext
    ? newFileTypeItems(on.newFileTypeContext, 'in-folder').map((row) =>
      item(row.id, row.label, row.onSelect, { outlineIcon: ICONS[row.icon] }))
    : [
      item('new-document', 'New document', on.newDocument, { icon: KNOWLEDGE_ICONS.fileText }),
      ...(on.uploadFiles
        ? [item('upload-files', 'Upload files…', on.uploadFiles, {
          icon: KNOWLEDGE_ICONS.cloudUpload,
        })]
        : []),
    ]
  return tidy([
    ...(caps.canWrite
      ? [
        ...(on.newFolder
          ? [item('new-folder', finderText('newFolder', 'New folder'), on.newFolder, {
            icon: KNOWLEDGE_ICONS.folderPlus,
            outlineIcon: KNOWLEDGE_ICONS.folderPlus,
            shortcut: 'Shift+N',
          })]
          : []),
        ...newRows,
        SEPARATOR,
      ]
      : []),
    item('get-info', finderText('getInfo', 'Get Info'), on.getInfo, { icon: KNOWLEDGE_ICONS.circleInfo, shortcut: 'Mod+I' }),
    item('sharing', finderText('sharingMenu', 'Share'), on.sharing, { icon: KNOWLEDGE_ICONS.users }),
  ])
}

export const buildFinderMenu = ({
  capabilities,
  handlers,
  target,
}: FinderMenuInput): ContextMenuItem[] => {
  switch (target.kind) {
    case 'page':
      return pageItems(target.page, target.virtual, capabilities, handlers)
    case 'selection':
      return selectionItems(target.pages, capabilities, handlers)
    case 'root-row':
      return rootRowItems(target.row, handlers)
    case 'background':
      return backgroundItems(target.column, capabilities, handlers)
  }
}
