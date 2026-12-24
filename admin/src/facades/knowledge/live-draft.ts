import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import {
  LIVE_DRAFT_SILENCE_MS, LiveDraftResponseSchema,
  type LiveDraftMode, type LiveDraftSnapshot, type PageDraftEvent, type PageDraftSplice,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * What the designer is writing into the open page, as it is written.
 *
 * Frames arrive on the page's live lane and are applied in order. A reader who
 * joined in the middle, or missed a frame, reads the draft's snapshot and goes
 * on from there. The draft is shown over the saved page until the revision it
 * was saved as has arrived, so the page never falls back in between.
 *
 * docs/standards/design-studio.md, "The page's live draft"
 */
export type LiveDraft = {
  id: string
  mode: LiveDraftMode
  /** Text by path. An HTML page has one file, under the empty path. */
  files: ReadonlyMap<string, string>
  /** Where the last change went. */
  at: { path: string; offset: number } | null
  /** The call is over and its text is saved. */
  saved: boolean
}

type Held = LiveDraft & {
  /** The last frame the text contains. */
  seq: number
  /** False until the text an edit changes has been read. */
  ready: boolean
}

/** The page redraws no more often than this while text streams in. */
const REDRAW_MS = 80
/** The snapshot trails the frames a little: a gap it does not cover yet is asked for again. */
const RETRY_MS = 600
/** Nobody has written for a while and the server still has the draft: its writer may be gone, so ask again. */
const RECHECK_MS = 10_000
/** A saved revision that never arrives stops hiding the page. */
const SAVED_GRACE_MS = 15_000

export type LiveDraftStore = {
  current: () => LiveDraft | null
  /** The lane is open again: whatever happened while it was not is read back. */
  opened: () => void
  receive: (event: PageDraftEvent) => void
  /** The page now shows this saved revision. */
  shown: (revision: string) => void
  subscribe: (listener: () => void) => () => void
}

const splice = (text: string, frame: PageDraftSplice): string =>
  text.slice(0, frame.at) + frame.insert + text.slice(frame.at + frame.remove)

export const createLiveDraftStore = (read: () => Promise<LiveDraftSnapshot | null>): LiveDraftStore => {
  let draft: Held | null = null
  let visible: LiveDraft | null = null
  /** Frames past a gap, kept until a snapshot reaches them. Null while nothing is missing. */
  let ahead: PageDraftSplice[] | null = null
  let shownRevision: string | null = null
  let reading = false
  let startedWhileReading = false
  const finished = new Set<string>()
  const listeners = new Set<() => void>()
  let redraw: ReturnType<typeof setTimeout> | null = null
  let patience: ReturnType<typeof setTimeout> | null = null

  const publish = (): void => {
    if (redraw) clearTimeout(redraw)
    redraw = null
    // The draft before stays until the next one can be shown in its place.
    const next = !draft || draft.ready ? draft : visible
    if (next === visible) return
    visible = next
    listeners.forEach((listener) => listener())
  }
  const wait = (ms: number, then: () => void): void => {
    if (patience) clearTimeout(patience)
    patience = setTimeout(then, ms)
  }
  const drop = (): void => {
    if (draft) finished.add(draft.id)
    if (patience) clearTimeout(patience)
    draft = null
    ahead = null
    publish()
  }
  const hold = (next: Held): void => {
    draft = next
    wait(LIVE_DRAFT_SILENCE_MS, () => void catchUp())
  }

  const receiveSplice = (frame: PageDraftSplice): void => {
    // One draft at a time: a second designer in the same page is shown when the first is done.
    if (finished.has(frame.draftId) || (draft && draft.id !== frame.draftId)) return
    if (draft && frame.seq <= draft.seq) return
    if (!draft || ahead || frame.seq !== draft.seq + 1) {
      ahead = [...(ahead ?? []), frame]
      return
    }
    const path = frame.path ?? ''
    const files = new Map(draft.files)
    files.set(path, splice(files.get(path) ?? '', frame))
    hold({ ...draft, files, seq: frame.seq, at: { path, offset: frame.at + frame.insert.length } })
  }

  const catchUp = async (): Promise<void> => {
    if (reading) return
    reading = true
    startedWhileReading = false
    const snapshot = await read().catch(() => undefined)
    reading = false
    // The answer may be older than the draft that started meanwhile.
    if (startedWhileReading) return ahead ? catchUp() : undefined
    if (draft?.saved) return
    if (snapshot === undefined) {
      if (draft || ahead) wait(RETRY_MS, () => void catchUp())
      return
    }
    if (!snapshot || finished.has(snapshot.draftId)) return drop()
    const waiting = ahead ?? []
    ahead = null
    if (draft?.id !== snapshot.draftId || !draft.ready || snapshot.seq > draft.seq) {
      hold({ id: snapshot.draftId, mode: snapshot.mode, seq: snapshot.seq, at: null, saved: false, ready: true,
        files: new Map(snapshot.files.map((file) => [file.path ?? '', file.text])) })
    } else wait(RECHECK_MS, () => void catchUp())
    waiting.forEach(receiveSplice)
    if (ahead) wait(RETRY_MS, () => void catchUp())
    publish()
  }

  return {
    current: () => visible,
    opened: () => void catchUp(),
    receive: (event) => {
      if (event.type === 'start') {
        startedWhileReading = true
        // An edit changes text only the snapshot has. A rewrite starts from nothing.
        const rewrite = event.mode === 'rewrite'
        hold({ id: event.draftId, mode: event.mode, seq: 0, at: null, saved: false, ready: rewrite,
          files: new Map(rewrite ? [['', '']] : []) })
        ahead = rewrite ? null : []
        if (!rewrite) void catchUp()
        return publish()
      }
      if (event.type === 'splice') {
        const followed = ahead === null
        receiveSplice(event)
        if (ahead && followed) return void catchUp()
        redraw ??= setTimeout(publish, REDRAW_MS)
        return
      }
      finished.add(event.draftId)
      if (draft?.id !== event.draftId) return
      if (event.saved === null || event.saved === shownRevision || !draft.ready) return drop()
      draft = { ...draft, saved: true }
      ahead = null
      wait(SAVED_GRACE_MS, drop)
      publish()
    },
    shown: (revision) => {
      if (shownRevision === revision) return
      shownRevision = revision
      if (draft?.saved) drop()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        if (redraw) clearTimeout(redraw)
        if (patience) clearTimeout(patience)
        redraw = null
      }
    },
  }
}

/** The page's live draft, fed by the lane its owner already holds open. */
export const useLiveDraft = (pageId: string) => {
  const api = useApiClient()
  // A renewed sign-in brings a new client. The draft on screen outlives it.
  const client = useRef(api)
  client.current = api
  const store = useMemo(() => createLiveDraftStore(async () => (await client.current.get(
    `/api/v1/knowledge/pages/${pageId}/live-draft`, LiveDraftResponseSchema)).draft), [pageId])
  const draft = useSyncExternalStore(store.subscribe, store.current)
  return { draft, store }
}

/** Tells the draft which saved revision its page shows, so it steps aside for the one it became. */
export const useShownRevision = (store: LiveDraftStore, revision: string | null): void => {
  useEffect(() => { if (revision !== null) store.shown(revision) }, [revision, store])
}
