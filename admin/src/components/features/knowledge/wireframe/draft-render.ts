import { parseYaml } from '@nessie/wireframes'
import type { DocumentPackage } from '@nessie/schemas/document-package'
import { settleNodeLines } from '@nessie/schemas/wireframe-node-lines'
import { renderWireframe, type RenderedWireframe } from './package-render'

/** How many unfinished lines may stand between the writing point and the last thing that can be drawn. */
const UNFINISHED_LINES = 6

export const isWireframePage = (path: string): boolean => path.startsWith('content/pages/')

/**
 * The text of a file as far as it can be read. The line being written is left
 * out, because half of it can mean something else than the whole, and so are
 * the lines before it that do not make a page yet.
 */
const readable = function* (text: string, at: number): Generator<string> {
  const rest = text.slice(at)
  // Words changed inside a line that goes on after them: the line is there already.
  if (rest !== '' && !rest.startsWith('\n')) return yield text
  let end = text.lastIndexOf('\n', at - 1)
  for (let line = 0; line <= UNFINISHED_LINES && end >= 0; line += 1) {
    yield text.slice(0, end + 1) + rest.replace(/^\n/, '')
    end = end > 0 ? text.lastIndexOf('\n', end - 1) : -1
  }
}

const reads = (path: string, text: string): boolean => {
  try { parseYaml(text, path); return true } catch { return false }
}

export type WireframeDraft = {
  /** The files a change has written so far. */
  files: ReadonlyMap<string, string>
  /** Where the last letters went. */
  at: { path: string; offset: number } | null
  /** All of it is written and saved. */
  saved: boolean
}

/**
 * The wireframe as it stands in the middle of a change, or null where nothing of it can be drawn yet.
 * `drawn` are the files of the drawing before this one.
 */
export const drawWireframeDraft = (
  saved: DocumentPackage, draft: WireframeDraft, siblingRoutes: readonly string[],
  drawn: DocumentPackage['files'] = {},
): RenderedWireframe | null => {
  // Once it is saved, every line is whole.
  const { path, offset } = (draft.saved ? null : draft.at) ?? { path: '', offset: 0 }
  // A slip in a finished file is put right after all of them are written. Until
  // then that file stands as it was last drawn, and the ones after it go on.
  const written = [...draft.files].map(([name, source]): [string, string | undefined] => {
    const text = settleNodeLines(source)
    return [name, name === path || source === saved.files[name] || reads(name, text) ? text : drawn[name]]
  }).filter((file): file is [string, string] => file[1] !== undefined)
  const files = { ...saved.files, ...Object.fromEntries(written) }
  const candidates = path ? readable(draft.files.get(path) ?? '', offset) : ['']
  for (const text of candidates) {
    try {
      const project = renderWireframe({ ...saved, files: path ? { ...files, [path]: settleNodeLines(text) } : files },
        siblingRoutes)
      // A page whose first lines do not name it yet is not among the pages.
      if (!isWireframePage(path) || [...project.paths.values()].includes(path)) return project
    } catch { /* The words so far do not make a page: try without the last of them. */ }
  }
  return null
}
