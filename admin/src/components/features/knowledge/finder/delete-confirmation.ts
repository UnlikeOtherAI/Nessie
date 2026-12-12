import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { finderText } from './finder-text'

/**
 * Delete, in the words of what actually happens (menus-and-dialogs.md §8),
 * asked once or twice.
 *
 * The verb is "Delete" because the bytes go: `DELETE /pages/:id` archives the
 * row and purges its stored files through `FileService` first, and there is no
 * Trash to restore from. "Move to Trash" would be a lie about recoverable
 * data, which is the one kind of lie a confirm dialog cannot afford.
 *
 * Every delete asks "Are you sure?". A delete that takes away more than the
 * person pointed at — a folder holding two or more items, or several items at
 * once — asks a second time, naming that it is everything, for everyone.
 */

/** What a folder holds, as the server's Get Info walk counts it: every item, readable or not. */
export type DeleteFolderContents =
  | { state: 'counting' }
  | { count: number; state: 'counted'; truncated: boolean }
  /** The count could not be read; a folder of unknown size is treated as a full one. */
  | { state: 'unknown' }

export type DeleteConfirmCopy = { title: string; body: string; confirmLabel: string }

const NOT_A_FOLDER: DeleteFolderContents = { count: 0, state: 'counted', truncated: false }

/** The one folder whose contents decide the question, when exactly one is being deleted. */
export const deleteFolderToCount = (pages: readonly KnowledgePageRecord[]): KnowledgePageRecord | undefined =>
  (pages.length === 1 && pages[0]?.kind === 'folder' ? pages[0] : undefined)

/**
 * Whether the delete asks twice. One document or file, an empty folder, or a
 * folder with a single item inside asks once; everything else asks twice.
 * `null` while a folder is still being counted — neither answer is safe yet.
 */
export const deleteAsksTwice = (
  pages: readonly KnowledgePageRecord[],
  contents: DeleteFolderContents = NOT_A_FOLDER,
): boolean | null => {
  if (pages.length !== 1) return pages.length > 1
  if (!deleteFolderToCount(pages)) return false
  if (contents.state === 'counting') return null
  if (contents.state === 'unknown') return true
  return contents.truncated || contents.count > 1
}

// Plural keys are resolved by i18next from `count`, so Czech gets its own
// form for two to four.
const items = (count: number): string =>
  finderText('itemCount', count === 1 ? '{{count}} item' : '{{count}} items', { count })

const sharedLine = (page: KnowledgePageRecord): string => {
  const count = page.shareCount ?? 0
  if (count === 0) return ''
  return ` ${finderText('deleteShared', count === 1
    ? 'It is shared with {{count}} person, who will lose access.'
    : 'It is shared with {{count}} people, who will lose access.', { count })}`
}

const folderLine = (contents: DeleteFolderContents): string => {
  if (contents.state === 'counting') return finderText('deleteFolderCounting', 'Counting what is inside…')
  if (contents.state === 'unknown' || contents.truncated) {
    return finderText('deleteFolderUncounted', 'Everything inside it will be deleted too.')
  }
  if (contents.count === 0) return finderText('deleteFolderEmpty', 'It is empty.')
  return finderText('deleteFolderContains', contents.count === 1
      ? 'It contains {{count}} item, which will be deleted too.'
      : 'It contains {{count}} items, which will be deleted too.', { count: contents.count })
}

const askLine = (page: KnowledgePageRecord): string => {
  switch (page.kind) {
    case 'folder': return finderText('deleteAskFolder', 'Are you sure you want to delete this folder?')
    case 'document': return finderText('deleteAskDocument', 'Are you sure you want to delete this document?')
    case 'spreadsheet': return finderText('deleteAskSpreadsheet', 'Are you sure you want to delete this spreadsheet?')
    default: return finderText('deleteAskFile', 'Are you sure you want to delete this file?')
  }
}

const consequenceLine = (page: KnowledgePageRecord, contents: DeleteFolderContents): string => {
  if (page.kind === 'folder') {
    const empty = contents.state === 'counted' && contents.count === 0 && !contents.truncated
    return `${folderLine(contents)}${empty ? '' : ` ${finderText('deleteFolderUploads',
      'Uploaded files inside it are removed from storage straight away.')}`}`
  }
  if (page.kind === 'document' || page.kind === 'spreadsheet') {
    return finderText('deleteDocumentBody', 'Its versions and comments are removed.')
  }
  return finderText('deleteFileBody', 'Its versions are removed from storage straight away.')
}

/** The first question, which every delete asks. */
export const deleteConfirmCopy = (
  pages: readonly KnowledgePageRecord[],
  contents: DeleteFolderContents = NOT_A_FOLDER,
): DeleteConfirmCopy => {
  const twice = deleteAsksTwice(pages, contents)
  const confirmLabel = twice
    ? finderText('deleteContinue', 'Yes, continue')
    : finderText('delete', 'Delete')
  if (pages.length > 1) {
    return {
      body: `${finderText('deleteAskItems', 'Are you sure you want to delete these {{items}}?', { items: items(pages.length) })} ${
        finderText('deleteUploadsNotice', 'Uploaded files inside them are removed from storage straight away.')}`,
      confirmLabel,
      title: finderText('deleteItemsTitle', 'Delete {{items}}?', { items: items(pages.length) }),
    }
  }
  const page = pages[0]
  if (!page) return { body: '', confirmLabel, title: finderText('deleteQuestion', 'Delete?') }
  return {
    body: `${askLine(page)} ${consequenceLine(page, contents)}${sharedLine(page)}`,
    confirmLabel,
    title: finderText('deleteItemTitle', 'Delete “{{title}}”?', { title: page.title }),
  }
}

/** The second question: it is everything inside, and it is gone for everyone. */
export const deleteFinalCopy = (
  pages: readonly KnowledgePageRecord[],
  contents: DeleteFolderContents = NOT_A_FOLDER,
): DeleteConfirmCopy => {
  const page = pages[0]
  const counted = contents.state === 'counted' && !contents.truncated
  const what = pages.length > 1 || !page
    ? finderText('deleteFinalItems', 'You are deleting everything, for everyone: {{items}} and everything inside them.',
      { items: items(pages.length) })
    : page.kind === 'folder' && counted && contents.count > 0
      ? finderText('deleteFinalFolderCount', contents.count === 1
        ? 'You are deleting everything, for everyone: “{{title}}” and the {{count}} item inside it.'
        : 'You are deleting everything, for everyone: “{{title}}” and the {{count}} items inside it.',
      { count: contents.count, title: page.title })
      : finderText('deleteFinalFolderUncounted', 'You are deleting everything, for everyone: “{{title}}” and everything inside it.',
        { title: page.title })
  return {
    body: `${what} ${finderText('deleteFinalUndo', 'Nobody will be able to open any of it again, and this cannot be undone.')}`,
    confirmLabel: finderText('deleteEverything', 'Yes, delete everything'),
    title: finderText('deleteFinalTitle', 'Are you really, really sure?'),
  }
}
