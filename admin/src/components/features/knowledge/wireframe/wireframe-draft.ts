import { useEffect, useRef, useState } from 'react'
import type { DocumentPackage } from '@nessie/schemas'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import { drawWireframeDraft, isWireframePage as isPage } from './draft-render'
import type { RenderedWireframe } from './package-render'

/** A package that takes long to draw is drawn less often, so the screen stays free in between. */
const REST_PER_DRAW = 3
const LONGEST_REST_MS = 1_000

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
