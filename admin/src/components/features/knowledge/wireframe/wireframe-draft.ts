import { useEffect, useRef, useState } from 'react'
import { parseYaml } from '@nessie/wireframes'
import { settleNodeLines, type DocumentPackage } from '@nessie/schemas'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import { renderWireframe, type RenderedWireframe } from './package-render'

/** How many unfinished lines may stand between the writing point and the last thing that can be drawn. */
const UNFINISHED_LINES = 6
/** A package that takes long to draw is drawn less often, so the screen stays free in between. */
const REST_PER_DRAW = 3
const LONGEST_REST_MS = 1_000

const isPage = (path: string): boolean => path.startsWith('content/pages/')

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

/**
 * The wireframe as it stands in the middle of a change, or null where nothing of it can be drawn yet.
 * `drawn` are the files of the drawing before this one.
 */
export const drawWireframeDraft = (
  saved: DocumentPackage, draft: Pick<LiveDraft, 'at' | 'files' | 'saved'>, siblingRoutes: readonly string[],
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
      if (!isPage(path) || [...project.paths.values()].includes(path)) return project
    } catch { /* The words so far do not make a page: try without the last of them. */ }
  }
  return null
}

/** Text that ends as the saved file does is being changed in place. Any other is the file written anew. */
const writtenAnew = (before: string | undefined, text: string, at: number): boolean =>
  before === undefined || at === text.length && !before.startsWith(text.slice(0, -1))

export type WireframeDrawing = {
  mode: LiveDraft['mode']
  /** The page being written, or the last one that was. Null before any page is. */
  path: string | null
  project: RenderedWireframe
  saved: boolean
}

/**
 * The designer's change on the page while it is written. What is drawn stays
 * until more of it can be drawn, and goes when the saved wireframe has arrived.
 * `onSaved` hears which pages the change wrote.
 */
export const useWireframeDrawing = (
  saved: DocumentPackage | undefined, draft: LiveDraft | null, siblingRoutes: readonly string[],
  onSaved: (pages: string[]) => void,
): WireframeDrawing | null => {
  const [drawing, setDrawing] = useState<(WireframeDrawing & { id: string }) | null>(null)
  /** When the next drawing may start. */
  const next = useRef(0)
  /** What the change started from: the saved files move on under a draft that has just been saved. */
  const from = useRef<{ content: DocumentPackage; id: string } | null>(null)
  if (draft && saved && from.current?.id !== draft.id) from.current = { content: saved, id: draft.id }
  const drawnFiles = useRef<DocumentPackage['files'] | undefined>(undefined)
  const notify = useRef(onSaved)
  notify.current = onSaved
  const finished = useRef<string | null>(null)

  useEffect(() => {
    const start = from.current
    if (!draft || !start) {
      drawnFiles.current = undefined
      setDrawing(null)
      return undefined
    }
    const draw = () => {
      const began = performance.now()
      const project = drawWireframeDraft(start.content, draft, siblingRoutes, drawnFiles.current)
      const now = performance.now()
      next.current = now + Math.min(LONGEST_REST_MS, (now - began) * REST_PER_DRAW)
      if (!project) return
      drawnFiles.current = project.content.files
      const { at } = draft
      const page = at && isPage(at.path) ? at : null
      setDrawing((now) => {
        const same = now?.id === draft.id ? now : null
        const anew = page && writtenAnew(start.content.files[page.path], draft.files.get(page.path) ?? '', page.offset)
        return { id: draft.id, mode: page ? anew ? 'rewrite' : 'edit' : same?.mode ?? 'edit',
          path: page?.path ?? same?.path ?? null, project, saved: draft.saved }
      })
    }
    if (draft.saved && finished.current !== draft.id) {
      finished.current = draft.id
      notify.current([...draft.files].filter(([path, text]) => isPage(path) && start.content.files[path] !== text)
        .map(([path]) => path))
    }
    const timer = setTimeout(draw, draft.saved ? 0 : Math.max(0, next.current - performance.now()))
    return () => clearTimeout(timer)
  }, [draft, siblingRoutes])
  return drawing
}
