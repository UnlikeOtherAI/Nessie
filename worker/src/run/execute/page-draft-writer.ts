import type { PrismaClient } from '@prisma/client'
import type { LiveDraftMode, PageDraftEvent } from '@nessie/schemas'
import { splitForNotify } from './document-stream-lanes.js'
import type { DraftFiles, DraftSplice } from './page-draft-source.js'

/** Changes closer together than this travel in one frame: a page redraws no faster. */
const FRAME_MS = 60
/** How far a reader who arrives in the middle may trail the frames before catching up. */
const SNAPSHOT_MS = 700

type WriterInput = {
  draftId: string
  files: DraftFiles
  mode: LiveDraftMode
  organizationId: string
  pageId: string
  prisma: Pick<PrismaClient, 'knowledgePageLiveDraft'>
  publish: (event: PageDraftEvent) => Promise<unknown>
  runId: string
}

export type PageDraftWriter = {
  /** The text as written so far, by path. */
  files: ReadonlyMap<string | null, string>
  add: (splices: readonly DraftSplice[]) => void
  end: (saved: string | null) => Promise<void>
}

/** `next` continues the text `previous` was inserting, so both fit one frame. */
const continues = (previous: DraftSplice, next: DraftSplice): boolean => previous.path === next.path
  && next.remove === 0 && next.at === previous.at + previous.insert.length

/**
 * One draft's two ways out: frames to everybody who has the page open, and the
 * snapshot row a later reader starts from. The snapshot's `seq` names the last
 * frame it contains, so a reader joins the two without losing or repeating one.
 *
 * Both are best effort. A preview that breaks must never fail the save.
 */
export const openPageDraftWriter = async (input: WriterInput): Promise<PageDraftWriter> => {
  const { draftId, files, mode, organizationId, pageId, prisma, runId } = input
  const identity = { pageId, draftId }
  let seq = 0
  let waiting: DraftSplice[] = []
  let frameTimer: NodeJS.Timeout | null = null
  let snapshotTimer: NodeJS.Timeout | null = null
  let lane: Promise<unknown> = Promise.resolve()
  let store: Promise<unknown> = Promise.resolve()

  const attempt = (work: () => Promise<unknown>) => async (): Promise<void> => {
    try { await work() } catch (error) { console.warn('[worker] page draft failed', error) }
  }
  const send = (event: PageDraftEvent): void => { lane = lane.then(attempt(() => input.publish(event))) }
  const stored = () => [...files].map(([path, text]) => ({ path, text }))

  // Numbered in the turn the text was taken, so `files` always holds exactly the frames up to `seq`.
  const sendFrames = (): void => {
    if (frameTimer) clearTimeout(frameTimer)
    frameTimer = null
    const splices = waiting
    waiting = []
    for (const splice of splices) {
      for (const [index, piece] of splitForNotify({ content: splice.insert, offset: splice.at }).entries()) {
        seq += 1
        send({ type: 'splice', ...identity, seq, path: splice.path, at: piece.offset,
          remove: index === 0 ? splice.remove : 0, insert: piece.content })
      }
    }
  }
  const storeSnapshot = (): void => {
    snapshotTimer = null
    sendFrames()
    const data = { files: stored(), seq }
    store = store.then(attempt(() => prisma.knowledgePageLiveDraft.updateMany({ where: { id: draftId }, data })))
  }

  // The row comes first: whoever hears the start may read it at once.
  await prisma.knowledgePageLiveDraft.create({
    data: { id: draftId, pageId, organizationId, runId, mode, seq, files: stored() },
  })
  send({ type: 'start', ...identity, mode })

  return {
    files,
    add: (splices) => {
      for (const splice of splices) {
        const text = files.get(splice.path) ?? ''
        files.set(splice.path, text.slice(0, splice.at) + splice.insert + text.slice(splice.at + splice.remove))
        const previous = waiting.at(-1)
        if (previous && continues(previous, splice)) previous.insert += splice.insert
        else waiting.push({ ...splice })
      }
      if (waiting.length === 0) return
      frameTimer ??= setTimeout(sendFrames, FRAME_MS)
      snapshotTimer ??= setTimeout(storeSnapshot, SNAPSHOT_MS)
      frameTimer.unref?.()
      snapshotTimer.unref?.()
    },
    end: async (saved) => {
      if (snapshotTimer) clearTimeout(snapshotTimer)
      sendFrames()
      await lane
      await store
      await attempt(() => prisma.knowledgePageLiveDraft.deleteMany({ where: { id: draftId } }))()
      send({ type: 'end', ...identity, saved })
      await lane
    },
  }
}
