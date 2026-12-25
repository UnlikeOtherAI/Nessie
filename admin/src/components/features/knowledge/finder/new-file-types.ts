import type { ScreenBarIcon } from '@nessie/screen-bar'
import { finderText } from './finder-text'

/**
 * "What are you making?" — the one question the Finder's New control asks, and
 * the registry that answers it (menus-and-dialogs.md §6).
 *
 * It is a registry rather than a hard-coded pair because the answer set is
 * open: the owner asked for "is it a document, is it a spreadsheet, or is it
 * an upload". Both call sites — the toolbar's `New` menu and a folder column's
 * background menu — read this array, so a kind added here appears in both
 * without either learning about it.
 *
 * **The seam, honoured.** The spreadsheet entry the Finder's authors left room
 * for now sits between the two originals. Its `invoke` opens the title dialog
 * that work ships (`SpreadsheetCreateDialog`), and the page it creates lands
 * in `parentPageId` — the folder the person is standing in — exactly as a new
 * document does.
 *
 * A kind whose doorway the host has not mounted is **absent**, never a greyed
 * "coming soon": a disabled item is a promise the build cannot keep, and the
 * pinned toolbar shape (`admin/test/finder-root-column.test.ts`) counts what
 * is actually offered.
 */

/** The seams a kind may reach for. Each already exists on `useKnowledge()`. */
export type NewFileTypeContext = {
  /** The folder the new thing lands in; `null` is the root of the folder. */
  parentPageId: string | null
  spaceId: string
  /** Opens the editor in create mode — the title is typed there. */
  openCreate: (parentPageId: string | null) => void
  /** Opens the hidden multi-file `<input type="file">` for this folder. */
  openUploadPicker: (parentPageId: string | null) => void
  /**
   * Opens "New spreadsheet" for this folder. Optional, and the one seam that
   * is: the spreadsheet pane is a lazily loaded chunk with its own dialogs, so
   * a host that does not mount them offers no spreadsheet row rather than a
   * row that opens nothing.
   */
  openWireframeCreate?: (parentPageId: string | null) => void
  /** Opens "New website": what it is for, and the designer starts on it. */
  openWebsiteCreate?: (parentPageId: string | null) => void
  openSpreadsheetCreate?: (parentPageId: string | null) => void
  /**
   * Opens "Import spreadsheet…" for this folder — an `.xlsx`/`.csv`/`.tsv`
   * becomes a workbook rather than a file node. Optional for the same reason
   * as `openSpreadsheetCreate`.
   */
  openSpreadsheetImport?: (parentPageId: string | null) => void
  /**
   * Opens "New table". A table is not a page in a folder: it lives in Docs ›
   * Tables, so the folder the person stands in is not where it lands, and the
   * dialog says who can see it instead. Absent where Tables are off.
   */
  openTableCreate?: () => void
}

export type NewFileType = {
  // Open on purpose: a kind this build does not know about is still a valid id.
  id: 'document' | 'spreadsheet' | 'spreadsheet-import' | 'upload' | (string & {})
  /** Under the toolbar's own "New": the noun alone. */
  label: string
  /**
   * In a folder column's background menu, where there is no "New" above it to
   * borrow the verb from. It is written out rather than derived, because
   * "Upload…" becomes "Upload files…" there and no rule produces that.
   */
  inFolderLabel: string
  /** The second line, where the surface is wide enough to show one. */
  description: string
  icon: ScreenBarIcon
  /** `false` when this build cannot make the kind; the row is then absent. */
  available?: (context: NewFileTypeContext) => boolean
  invoke: (context: NewFileTypeContext) => void
}

export const NEW_FILE_TYPES: NewFileType[] = [

  {
    description: 'A page you write here',
    icon: 'fileText',
    id: 'document',
    inFolderLabel: 'New document',
    invoke: ({ openCreate, parentPageId }) => openCreate(parentPageId),
    label: 'Document',
  },
  {
    available: ({ openSpreadsheetCreate }) => Boolean(openSpreadsheetCreate),
    description: 'Rows and columns, edited here',
    icon: 'spreadsheet',
    id: 'spreadsheet',
    inFolderLabel: 'New spreadsheet',
    invoke: ({ openSpreadsheetCreate, parentPageId }) => openSpreadsheetCreate?.(parentPageId),
    label: 'Spreadsheet',
  },
  {
    available: ({ openTableCreate }) => Boolean(openTableCreate),
    description: 'A list with a column for each fact',
    icon: 'rows',
    id: 'table',
    inFolderLabel: 'New table',
    invoke: ({ openTableCreate }) => openTableCreate?.(),
    label: 'Table',
  },
  {
    available: ({ openWebsiteCreate }) => Boolean(openWebsiteCreate),
    description: 'Say what it is for and watch it being made',
    icon: 'penTool',
    id: 'website',
    inFolderLabel: 'New website',
    invoke: ({ openWebsiteCreate, parentPageId }) => openWebsiteCreate?.(parentPageId),
    label: 'Website',
  },
  {
    available: ({ openWireframeCreate }) => Boolean(openWireframeCreate),
    description: 'Clickable pages, edited together', icon: 'shapes', id: 'wireframe',
    inFolderLabel: 'New wireframe', label: 'Wireframe',
    invoke: ({ openWireframeCreate, parentPageId }) => openWireframeCreate?.(parentPageId),
  },
  {
    available: ({ openSpreadsheetImport }) => Boolean(openSpreadsheetImport),
    // The folder background retains an explicit import doorway. The toolbar
    // omits it: its one upload picker and folder drops import supported
    // spreadsheets automatically through the shared upload queue.
    description: 'From an .xlsx, .csv or .tsv',
    icon: 'fileImport',
    id: 'spreadsheet-import',
    inFolderLabel: 'Import spreadsheet…',
    invoke: ({ openSpreadsheetImport, parentPageId }) => openSpreadsheetImport?.(parentPageId),
    label: 'Spreadsheet from a file…',
  },
  {
    description: 'Files from your computer',
    icon: 'cloudUpload',
    id: 'upload',
    inFolderLabel: 'Upload files…',
    invoke: ({ openUploadPicker, parentPageId }) => openUploadPicker(parentPageId),
    label: 'Upload…',
  },
]

export type NewFileTypeItem = {
  icon: ScreenBarIcon
  id: string
  label: string
  onSelect: () => void
}

/**
 * The registry as menu rows: the label a person reads, and what it does.
 *
 * `where` picks which of the two labels the row carries — under the toolbar's
 * "New", or on a folder's own background where the verb has to be in the row.
 */
export const newFileTypeItems = (
  context: NewFileTypeContext,
  where: 'under-new' | 'in-folder' = 'under-new',
): NewFileTypeItem[] =>
  NEW_FILE_TYPES.filter((type) => type.available?.(context) ?? true).map((type) => ({
    icon: type.icon,
    id: `new-${type.id}`,
    label: newFileTypeLabel(type.id, where),
    onSelect: () => type.invoke(context),
  }))

const newFileTypeLabel = (
  id: string,
  where: 'under-new' | 'in-folder',
): string => {
  switch (id) {
    case 'website':
      return finderText(where === 'in-folder' ? 'newWebsite' : 'website', where === 'in-folder' ? 'New website' : 'Website')
    case 'wireframe':
      return finderText(where === 'in-folder' ? 'newWireframe' : 'wireframe', where === 'in-folder' ? 'New wireframe' : 'Wireframe')
    case 'document':
      return finderText(where === 'in-folder' ? 'newDocument' : 'document', where === 'in-folder' ? 'New document' : 'Document')
    case 'spreadsheet':
      return finderText(where === 'in-folder' ? 'newSpreadsheet' : 'spreadsheet', where === 'in-folder' ? 'New spreadsheet' : 'Spreadsheet')
    case 'table':
      return finderText(where === 'in-folder' ? 'newTable' : 'table', where === 'in-folder' ? 'New table' : 'Table')
    case 'spreadsheet-import':
      return finderText(where === 'in-folder' ? 'importSpreadsheet' : 'spreadsheetFromFile', where === 'in-folder' ? 'Import spreadsheet…' : 'Spreadsheet from a file…')
    case 'upload':
      return finderText(where === 'in-folder' ? 'uploadFiles' : 'uploadLabel', where === 'in-folder' ? 'Upload files…' : 'Upload…')
    default:
      return id
  }
}
