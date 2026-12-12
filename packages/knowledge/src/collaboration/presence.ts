import type { PrismaClient } from '@prisma/client'
import {
  COLLAB_PRESENCE_LIMITS,
  CollabPresenceFrameSchema,
  isWriteMode,
  participantKey,
  type CollabParticipant,
  type CollabPresenceEvent,
  type CollabPresenceFrame,
  type CollabSurface,
  type DocumentSseEventName,
} from '@nessie/schemas'

import { invalidRequest } from '../spreadsheet/errors.js'
import { loadHead } from '../spreadsheet/head.js'
import { isMarkdownFilename } from '../markdown-projection.js'
import type { KnowledgePageRecord, KnowledgePageVersionRecord } from '../types.js'

/**
 * The collaboration presence publish door, shared by every surface.
 *
 * Presence is a **broadcast of ephemeral facts, not a stored roster**. The
 * door validates a frame, refuses what the sender's grant does not allow,
 * drops what is over budget, stamps who sent it, and forwards it on the
 * page's live lane. Nothing is persisted, and a replica that never saw a frame
 * is not missing state — the next heartbeat or a `collab.presence.request`
 * re-announces it.
 *
 * docs/standards/collaboration-presence.md
 */

/**
 * Publishing is handed in rather than imported: the API replica and the worker
 * each own their own `PgRealtimeTransport`, and a test hands in a recorder.
 */
export type DocumentLanePublish = (
  event: DocumentSseEventName,
  input: { pageId: string; organizationId: string; data: unknown },
) => Promise<void>

export type KnowledgePresenceDeps = {
  /** Read for the spreadsheet surface's sheet-name stamp only. */
  prisma: PrismaClient
  publish?: DocumentLanePublish
}

/**
 * Per-replica frame budget. **A cache, not an authority**: it exists to stop
 * one pane flooding the lane, and a person who lands on another replica simply
 * gets their own bucket. Closure state of the factory, never module scope.
 */
export const createPresenceBudget = (
  options: { framesPerSecond?: number; now?: () => number } = {},
) => {
  const limit = options.framesPerSecond ?? COLLAB_PRESENCE_LIMITS.maxFramesPerSecond
  const now = options.now ?? Date.now
  const buckets = new Map<string, { windowStart: number; count: number }>()

  return {
    allow: (key: string): boolean => {
      const at = now()
      const bucket = buckets.get(key)
      if (!bucket || at - bucket.windowStart >= 1_000) {
        buckets.set(key, { windowStart: at, count: 1 })
        // Bounded so a long-lived replica cannot accumulate a bucket per pane
        // that ever existed. Dropping an entry only costs it a fresh window.
        if (buckets.size > 10_000) {
          for (const [candidate, entry] of buckets) {
            if (at - entry.windowStart >= 5_000) buckets.delete(candidate)
          }
        }
        return true
      }
      if (bucket.count >= limit) return false
      bucket.count += 1
      return true
    },
  }
}

export type PresenceBudget = ReturnType<typeof createPresenceBudget>

/**
 * The presence service a process owns: its deps plus the budget, built **once
 * per process** by the API (a per-replica cache, never an authority) and once
 * per tool call by the worker.
 */
export const createKnowledgePresenceService = (
  deps: KnowledgePresenceDeps & { budget?: PresenceBudget },
): KnowledgePresenceDeps & { budget: PresenceBudget } => ({
  ...deps,
  budget: deps.budget ?? createPresenceBudget(),
})

export type KnowledgePresenceService = ReturnType<typeof createKnowledgePresenceService>

/**
 * What each surface allows beyond the shared rules: its anchor kind, whether
 * it carries a detail, and who may show that detail. A frozen map, so a new
 * surface is one entry and cannot be forgotten by a switch somewhere else.
 */
const SURFACE_RULES: Readonly<Record<CollabSurface, (frame: CollabPresenceFrame, canWrite: boolean) => void>> =
  Object.freeze({
    wireframe: (frame) => {
      if (frame.location.anchor && frame.location.anchor.kind !== 'file') {
        throw invalidRequest('A wireframe location is a file or the whole package')
      }
      if (frame.detail) throw invalidRequest('A wireframe presence frame carries no detail')
    },
    document: (frame) => {
      if (frame.location.anchor && frame.location.anchor.kind !== 'section') {
        throw invalidRequest('A document location is a section or the whole document')
      }
      if (frame.detail) throw invalidRequest('A document presence frame carries no detail')
    },
    spreadsheet: (frame, canWrite) => {
      if (frame.location.anchor && frame.location.anchor.kind !== 'cells') {
        throw invalidRequest('A spreadsheet location is a range of cells or the whole workbook')
      }
      if (frame.detail?.draft && !canWrite) {
        throw invalidRequest('A draft may only be shown by somebody who can edit this spreadsheet')
      }
    },
  })

export type PublishCollabPresenceInput = {
  organizationId: string
  resourceId: string
  /** The surface the resource really is (from the page's kind), never the sender's word. */
  surface: CollabSurface
  frame: unknown
  /** Stamped by the caller from the authenticated actor; never read from the frame. */
  participant: CollabParticipant
  /** The page's real write answer for this sender. */
  canWrite: boolean
  budget?: PresenceBudget
}

export const publishCollabPresence = async (
  deps: KnowledgePresenceDeps,
  input: PublishCollabPresenceInput,
): Promise<{ published: boolean; event: CollabPresenceEvent | null }> => {
  const parsed = CollabPresenceFrameSchema.safeParse(input.frame)
  if (!parsed.success) {
    throw invalidRequest('That presence frame could not be read', { issues: parsed.error.issues })
  }
  const frame = parsed.data
  // A frame cannot name another page than the one its route opened, nor be a
  // different kind of surface than that page is.
  if (frame.location.resourceId !== input.resourceId || frame.location.surface !== input.surface) {
    throw invalidRequest('A presence frame may only describe the page it was sent to')
  }
  if (isWriteMode(frame.location.mode) && !input.canWrite) {
    throw invalidRequest('Only somebody who can edit this document may show it as being edited')
  }
  SURFACE_RULES[frame.location.surface](frame, input.canWrite)
  if (input.budget && !input.budget.allow(`${participantKey(input.participant)}:${frame.clientId}`)) {
    // Dropped, not refused: a rate-limited frame is superseded by the next one
    // within 100 ms, and a 429 would only make the pane retry.
    return { published: false, event: null }
  }

  let location = frame.location
  if (location.anchor?.kind === 'cells') {
    // Stamped by the server from the head so a peer on another sheet can be
    // labelled without a lookup; a sender's own value is never trusted.
    const head = await loadHead(deps.prisma as never, input.organizationId, input.resourceId)
    location = {
      ...location,
      anchor: { ...location.anchor, sheetName: head.sheetNames[location.anchor.sheet] ?? '' },
    }
  }
  const event: CollabPresenceEvent = { ...frame, location, participant: input.participant }
  await deps.publish?.('collab.presence', {
    pageId: input.resourceId,
    organizationId: input.organizationId,
    data: event,
  })
  return { published: true, event }
}

/**
 * `participantKey` is the authenticated leaver's, from the caller's own actor —
 * never from the request. Receivers drop only that participant's client, so
 * a reader who saw somebody's client id on the lane cannot take them off it.
 */
export const publishCollabPresenceLeave = async (
  deps: KnowledgePresenceDeps,
  input: { organizationId: string; resourceId: string; clientId: string; participantKey: string },
): Promise<void> => {
  await deps.publish?.('collab.presence.leave', {
    pageId: input.resourceId,
    organizationId: input.organizationId,
    data: { resourceId: input.resourceId, clientId: input.clientId, participantKey: input.participantKey },
  })
}

/** Asked by a joining pane or a collector, so every peer re-announces itself. */
export const requestCollabPresence = async (
  deps: KnowledgePresenceDeps,
  input: { organizationId: string; resourceId: string; fromClientId: string },
): Promise<void> => {
  await deps.publish?.('collab.presence.request', {
    pageId: input.resourceId,
    organizationId: input.organizationId,
    data: { resourceId: input.resourceId, fromClientId: input.fromClientId },
  })
}

/**
 * The surface a knowledge page presents, or null when it has no presence
 * surface in v1.
 *
 * A file node is a file — except a markdown file node, which is a document
 * that happens to be stored as a file: a streamed or agent-composed document
 * saves exactly this way, `kb_document_edit` edits only these, and the admin
 * renders them as a document by the same rule (a canonical markdown
 * projection, or a markdown filename). The test is the file's type, never its
 * content. HTML files also use the document lane so an open prototype can
 * refresh after a local editor uploads a new version.
 */
export const collabSurfaceForPage = (
  page: Pick<KnowledgePageRecord, 'kind' | 'title'> & {
    latestVersion: Pick<KnowledgePageVersionRecord, 'sourceContentHash'> | null
  },
): CollabSurface | null => {
  if (page.kind === 'spreadsheet') return 'spreadsheet'
  if (page.kind === 'package') return 'wireframe'
  if (page.kind !== 'file') return 'document'
  return page.latestVersion?.sourceContentHash || isMarkdownFilename(page.title) || /\.html?$/iu.test(page.title)
    ? 'document' : null
}
