import {
  createPartialJsonEditScanner,
  createPartialJsonItemScanner,
  createPartialJsonScanner,
  PackagePathSchema,
  type LiveDraftMode,
  type PartialItem,
} from '@nessie/schemas'
import { readWrittenFiles } from '../pa-tools/written-files.js'
import { createDocumentEditTracker, type DocumentEditTracker } from './document-stream-edit.js'

/** In `path`, `remove` UTF-16 units at `at` give way to `insert`. */
export type DraftSplice = { path: string | null; at: number; remove: number; insert: string }
export type DraftFiles = Map<string | null, string>

/** Reads one tool call's arguments while they are written, as changes to the page it names. */
export type DraftSource = {
  push: (fragment: string) => void
  /** The way a page is being written, as soon as the arguments say. The page is null until they name it. */
  target: () => { pageId: string | null; mode: LiveDraftMode } | null
  /** Everything that became known since the last read, in the order it applies to `files`. */
  read: (files: ReadonlyMap<string | null, string>) => DraftSplice[]
  /** The arguments cannot be followed, so nothing more of this call is shown. */
  failed: () => boolean
}

/** `html_file_edit`: `content` writes the file anew, `edits` change it in place. */
export const createHtmlDraftSource = (): DraftSource => {
  const content = createPartialJsonScanner('content')
  const edits = createPartialJsonEditScanner()
  let written = 0
  let tracker: DocumentEditTracker | null = null
  const mode = (): LiveDraftMode | null => content.committed().length > 0 ? 'rewrite'
    : edits.edits().some((edit) => edit.find !== null) ? 'edit' : null
  return {
    push: (fragment) => {
      content.push(fragment)
      edits.push(fragment)
    },
    failed: () => content.error() !== null || edits.error() !== null,
    target: () => {
      const known = mode()
      return known && { pageId: edits.fields().pageId?.trim() || null, mode: known }
    },
    read: (files) => {
      if (mode() === 'rewrite') {
        const text = content.committed()
        if (text.length === written) return []
        const splice = { path: null, at: written, remove: 0, insert: text.slice(written) }
        written = text.length
        return [splice]
      }
      const splices: DraftSplice[] = []
      tracker ??= createDocumentEditTracker(files.get(null) ?? '')
      tracker.pump(edits.edits(), {
        beginEdit: ({ offset, removeLength }) =>
          splices.push({ path: null, at: offset, remove: removeLength, insert: '' }),
        insert: ({ content: insert, offset }) => splices.push({ path: null, at: offset, remove: 0, insert }),
      })
      return splices
    },
  }
}

const complete = (item: PartialItem, key: string): string | null => {
  const field = item[key]
  return field?.complete ? field.text : null
}

/**
 * Follows operations as they are written, one after another, each on the files
 * the ones before it left. One that cannot apply is passed over here and
 * refused by the tool. Deleting a file and changing the drawing style show with
 * the save: neither has text to watch.
 */
const followOperations = () => {
  let index = 0
  let place: { at: number; written: number } | null = null
  const next = (): void => {
    index += 1
    place = null
  }
  return (items: readonly PartialItem[], text: DraftFiles, splices: DraftSplice[]): void => {
    const apply = (splice: DraftSplice & { path: string }): void => {
      const before = text.get(splice.path) ?? ''
      text.set(splice.path, before.slice(0, splice.at) + splice.insert + before.slice(splice.at + splice.remove))
      splices.push(splice)
    }
    while (index < items.length) {
      const item = items[index]!
      const type = complete(item, 'type')
      const path = complete(item, 'path')
      if (type !== 'create_file' && type !== 'write_file' && type !== 'edit_file') {
        // The next item has begun, so this one will say no more.
        if (index + 1 >= items.length) return
        next()
        continue
      }
      if (path === null) return
      // No file can have this name, so nobody could be shown it.
      if (!PackagePathSchema.safeParse(path).success) { next(); continue }
      const body = item[type === 'edit_file' ? 'replace' : 'content']
      if (!place) {
        if (type !== 'edit_file') {
          if (type === 'create_file' && text.has(path)) { next(); continue }
          place = { at: 0, written: 0 }
          apply({ path, at: 0, remove: text.get(path)?.length ?? 0, insert: '' })
        } else {
          const find = complete(item, 'find')
          if (find === null) return
          const current = text.get(path)
          const at = current === undefined || find === '' ? -1 : current.indexOf(find)
          if (at < 0 || current!.indexOf(find, at + 1) >= 0) { next(); continue }
          place = { at, written: 0 }
          apply({ path, at, remove: find.length, insert: '' })
        }
      }
      if (body && body.text.length > place.written) {
        apply({ path, at: place.at + place.written, remove: 0, insert: body.text.slice(place.written) })
        place.written = body.text.length
      }
      if (!body?.complete) return
      next()
    }
  }
}

/** `wireframe_package_edit`: whole files in `files`, changes within a file in `operations`. */
export const createPackageDraftSource = (): DraftSource => {
  const files = createPartialJsonScanner('files')
  const operations = createPartialJsonItemScanner('operations')
  const followFiles = followOperations()
  const followChanges = followOperations()
  const written = (): PartialItem[] => {
    const known = readWrittenFiles(files.committed(), { unfinished: !files.isComplete() }).files
    return known.map(({ path, content }, index) => ({
      type: { text: 'write_file', complete: true },
      path: { text: path, complete: true },
      content: { text: content, complete: files.isComplete() || index + 1 < known.length },
    }))
  }
  return {
    push: (fragment) => {
      files.push(fragment)
      operations.push(fragment)
    },
    failed: () => files.error() !== null || operations.error() !== null,
    target: () => written().length > 0 || operations.items().some((item) => complete(item, 'path'))
      ? { pageId: operations.fields().pageId?.trim() || null, mode: 'edit' } : null,
    read: (current) => {
      const text = new Map(current)
      const splices: DraftSplice[] = []
      followFiles(written(), text, splices)
      followChanges(operations.items(), text, splices)
      return splices
    },
  }
}

export const DRAFT_SOURCES: Readonly<Record<string, () => DraftSource>> = {
  html_file_edit: createHtmlDraftSource,
  wireframe_package_edit: createPackageDraftSource,
}
