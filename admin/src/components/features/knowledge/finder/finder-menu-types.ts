import type { FinderPageAction } from './useFinderPageActions'
import type { HTMLAttributes, ReactNode } from 'react'
import type { SidebarMenuAction } from '../../../shared/sidebar-menu/model'
import type { KnowledgeAccessSummary } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { GetInfoTarget } from './GetInfoDialog'
import type { FinderRowRename } from './RenameRow'
import type { FinderMenuColumnRef, FinderMenuRowRef } from './finder-menu-target'
import type { FinderRootRow } from './FinderRootColumn'

/**
 * The shapes `useFinderMenus` hands out and takes in.
 *
 * They live apart from the hook because they are a contract three other waves
 * compile against — the columns spread `FinderRowMenuProps` onto a row, the
 * browser mounts `FinderMenus`, and the transfer wave supplies the picker
 * through `FinderMoveToRequest` — and a contract is easier to read, and harder
 * to change by accident, when it is not buried in the wiring that satisfies it.
 */

/**
 * Spread straight onto a `FinderRow`. `gestures` is `useContextMenu`'s one
 * set — right-click, Shift+F10 and a long press — so the same menu opens on a
 * mouse, a keyboard and a finger. Neither prop is one a column computes.
 */
export type FinderRowMenuProps = {
  gestures: HTMLAttributes<HTMLElement>
  rename?: FinderRowRename
}

/** A visible "⋯" that opens the row's menu, for a surface without a right-click. */
export type FinderRowMenuButton = {
  label: string
  onPress: (element: HTMLElement) => void
}

export type FinderBackgroundMenuProps = HTMLAttributes<HTMLElement> & {
  'aria-label'?: string
  'data-nessie-site-agent-gestures'?: string
  'data-nessie-site-agent-context-only'?: string
}

/** The whole hook, as a type a column can take as one prop. */
export type FinderMenus = {
  selectAction: (action: FinderPageAction, pages: KnowledgePageRecord[]) => void
  downloadPending: boolean
  pageActionOpen: boolean
  rowProps: (row: FinderMenuRowRef) => FinderRowMenuProps
  /** The same menu behind a row's "⋯", where a row has one (the tree). */
  rowMenuButton: (row: FinderMenuRowRef) => FinderRowMenuButton
  rowActions: (row: FinderMenuRowRef) => SidebarMenuAction[]
  backgroundProps: (column: FinderMenuColumnRef) => FinderBackgroundMenuProps
  dialogs: ReactNode
}

export type FinderRowMenus = Pick<FinderMenus, 'rowMenuButton' | 'rowProps'>
  & Partial<Pick<FinderMenus, 'rowActions'>>

/**
 * Everything the host contributes. All of it is optional, and an item whose
 * doorway is missing is **absent from the menu** rather than inert — so a host
 * that mounts the hook bare still gets a correct menu, just a shorter one.
 */
export type UseFinderMenusOptions = {
  onOpenArchive?: (pageId: string, spaceId: string, title: string, canWrite: boolean, versionId?: string) => void
  onUnarchive?: (pageId: string, title: string) => void
  /** The rows selected in the active column; a menu on one of them acts on all. */
  selectedIds?: readonly string[]
  /** Opens a root folder's row — the menu's Open on My Documents, a project, an agent or a space. */
  onOpenRoot?: (row: FinderRootRow) => void
  onBackToRoot?: () => void
  /** Starts the inline "new folder" row in a folder the browser owns. */
  onNewFolderIn?: (parentPageId: string | null) => void
  /** Opens the hidden file input for this folder; the input lives with the host. */
  onUploadFiles?: (parentPageId: string | null) => void
  /** The Knowledge root's "New space…" — a dialog, because visibility. */
  onCreateRootFolder?: () => void
  /** A root and a listing can be visible side by side. Refresh the one pressed. */
  onRefresh?: (column: 'root' | 'virtual') => void
  /**
   * Opens "New spreadsheet" for a folder. Absent where the host has not
   * mounted the spreadsheet dialogs, and the registry then offers no
   * spreadsheet row — never an inert one.
   */
  onCreateWebsite?: (parentPageId: string | null) => void
  onCreateWireframe?: (parentPageId: string | null) => void
  onCreateSpreadsheet?: (parentPageId: string | null) => void
  /** Opens "Import spreadsheet…" for a folder; absent under the same rule. */
  onImportSpreadsheet?: (parentPageId: string | null) => void
  /** Opens "New table", which lands in Tables rather than the folder; absent where Tables are off. */
  onCreateTable?: () => void
  /** Builds a spreadsheet page from an uploaded `.xlsx`/`.csv`/`.tsv` file node. */
  onConvertToSpreadsheet?: (page: KnowledgePageRecord) => void
  /**
   * The destination picker "Move to…" opens — 2D's `MoveToDialog`, injected
   * rather than imported so the menu owns *when* it opens and the transfer
   * wave owns what it does. Without it the item is absent, never inert.
   */
  renderMoveTo?: (request: FinderMoveToRequest) => ReactNode
}

/** What the menu knows about a move when it hands it to the picker. */
export type FinderMoveToRequest = {
  currentParentPageId: string | null
  onClose: () => void
  open: true
  pages: KnowledgePageRecord[]
  sourceSpaceId: string
}

export type FinderDialogState =
  | { kind: 'delete-space'; spaceId: string; name: string }
  | { kind: 'lookup-sharing'; pageId: string }
  | {
      kind: 'info'
      target: GetInfoTarget
      pageId?: string
      spaceId?: string
    }
  | {
      kind: 'share'
      pageId: string
      spaceId?: string
      title: string
      subjectKind: 'folder' | 'document' | 'file' | 'spreadsheet' | 'package'
    }
  | {
      kind: 'readout'
      access: KnowledgeAccessSummary
      projectName?: string | null
      spaceId?: string
      pageId?: string
      title?: string
      subjectKind?: 'folder' | 'document' | 'file' | 'spreadsheet' | 'package'
    }
  | null
