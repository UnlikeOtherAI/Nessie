import { z } from 'zod'

import {
  CollabPresenceEventSchema,
  CollabPresenceLeaveSchema,
  CollabPresenceRequestSchema,
} from './collaboration-presence.js'
import { PageDraftEventSchema } from './live-draft.js'
import {
  SpreadsheetAppliedBatchSchema,
  SpreadsheetPresenceEventSchema,
} from './spreadsheet.js'

// The per-document live lane's event vocabulary. Nothing durable rides it: a
// client that missed an event repairs over REST (`…/spreadsheet/ops?afterSeq=`
// for `sheet.ops`, a re-bootstrap for the rest), which is why every payload
// here is bounded and none of them is replayable.
//
// docs/plans/2026-09-15-spreadsheets-ironcalc/realtime-and-presence.md
// docs/standards/collaboration-presence.md

export const DOCUMENT_SSE_EVENTS = [
  'file.changed',
  'package.changed',
  'page.draft',
  'sheet.ops',
  // TODO(next release): remove the three `sheet.presence*` names. Nothing
  // publishes them any more; they stay one release so a replica still running
  // the old writer is accepted at the door during a blue-green swap.
  'sheet.presence',
  'sheet.presence.leave',
  'sheet.presence.request',
  'sheet.snapshot',
  'sheet.closed',
  'collab.presence',
  'collab.presence.leave',
  'collab.presence.request',
] as const

export const DocumentSseEventNameSchema = z.enum(DOCUMENT_SSE_EVENTS)
export type DocumentSseEventName = (typeof DOCUMENT_SSE_EVENTS)[number]

/** @deprecated Reader-only for one release; see `CollabPresenceLeaveSchema`. */
export const SpreadsheetPresenceLeaveSchema = z.object({
  pageId: z.string().uuid(),
  clientId: z.string().min(1).max(64),
})

/** @deprecated Reader-only for one release; see `CollabPresenceRequestSchema`. */
export const SpreadsheetPresenceRequestSchema = z.object({
  pageId: z.string().uuid(),
})

export const SpreadsheetSnapshotEventSchema = z.object({
  pageId: z.string().uuid(),
  versionId: z.string().uuid(),
  seq: z.number().int().min(0),
})

export const SPREADSHEET_CLOSED_REASONS = ['archived', 'deleted', 'engine-migrating'] as const

export const SpreadsheetClosedEventSchema = z.object({
  pageId: z.string().uuid(),
  reason: z.enum(SPREADSHEET_CLOSED_REASONS),
})

/**
 * One validator for every event the lane carries, so a payload that cannot be
 * parsed is refused at the publish door rather than at each of the readers.
 * The admin's SSE reader validates every frame against the same union and
 * drops an event name it has never heard of.
 *
 * The `sheet.presence*` arms are the one-release reader compatibility for an
 * old replica's frames (adapt them with `spreadsheetFrameToCollab`); remove
 * them together with their names above.
 */
export const DocumentSseEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('file.changed'), data: z.object({ pageId: z.string().uuid() }) }),
  z.object({ event: z.literal('package.changed'), data: z.object({
    pageId: z.string().uuid(), revision: z.number().int().nonnegative(),
  }) }),
  z.object({ event: z.literal('page.draft'), data: PageDraftEventSchema }),
  z.object({ event: z.literal('sheet.ops'), data: SpreadsheetAppliedBatchSchema }),
  z.object({ event: z.literal('sheet.presence'), data: SpreadsheetPresenceEventSchema }),
  z.object({ event: z.literal('sheet.presence.leave'), data: SpreadsheetPresenceLeaveSchema }),
  z.object({ event: z.literal('sheet.presence.request'), data: SpreadsheetPresenceRequestSchema }),
  z.object({ event: z.literal('sheet.snapshot'), data: SpreadsheetSnapshotEventSchema }),
  z.object({ event: z.literal('sheet.closed'), data: SpreadsheetClosedEventSchema }),
  z.object({ event: z.literal('collab.presence'), data: CollabPresenceEventSchema }),
  z.object({ event: z.literal('collab.presence.leave'), data: CollabPresenceLeaveSchema }),
  z.object({ event: z.literal('collab.presence.request'), data: CollabPresenceRequestSchema }),
])
export type DocumentSseEvent = z.infer<typeof DocumentSseEventSchema>
