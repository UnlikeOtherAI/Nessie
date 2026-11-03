import { z } from 'zod'
import {
  DocumentSseEventSchema,
  SpreadsheetSelectionSchema,
  presenceColorFor,
  type SpreadsheetPresenceEvent,
} from '@nessie/schemas'

/**
 * TEMPORARY — the wire types of docs/plans/2026-11-03-collaboration-presence/contract.md
 * §1–2, transcribed so the admin can be built before `@nessie/schemas`
 * `collaboration-presence.ts` lands. Every name here matches the schema
 * package's export so the swap is a one-line import change per file, and
 * this module is deleted with it. Nothing else in the admin defines a wire
 * shape of its own.
 */

export const COLLAB_PRESENCE_LIMITS = {
  heartbeatMs: 10_000,
  peerExpiryMs: 30_000,
  throttleMs: 100,
  reannounceJitterMs: 500,
  idleAfterMs: 60_000,
  snapshotWindowMs: 700,
  maxFramesPerSecond: 10,
  maxClientIdChars: 64,
  maxHeadingChars: 120,
  maxDraftChars: 256,
  maxParticipantsInSnapshot: 50,
} as const

export const COLLAB_SURFACES = ['document', 'spreadsheet'] as const
export const CollabSurfaceSchema = z.enum(COLLAB_SURFACES)
export type CollabSurface = z.infer<typeof CollabSurfaceSchema>

export const COLLAB_MODES = ['viewing', 'editing', 'reading', 'writing', 'idle'] as const
export const CollabModeSchema = z.enum(COLLAB_MODES)
export type CollabMode = z.infer<typeof CollabModeSchema>
export const COLLAB_WRITE_MODES: ReadonlySet<CollabMode> = new Set<CollabMode>(['editing', 'writing'])
export const isWriteMode = (mode: CollabMode): boolean => COLLAB_WRITE_MODES.has(mode)

export const CollabParticipantRefSchema = z.object({
  type: z.enum(['user', 'agent']),
  id: z.string().uuid(),
  runId: z.string().uuid().optional(),
  actingForUserId: z.string().uuid().optional(),
})
export type CollabParticipantRef = z.infer<typeof CollabParticipantRefSchema>

export const CollabSectionAnchorSchema = z.object({
  kind: z.literal('section'),
  headingText: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxHeadingChars),
  ordinal: z.number().int().min(0),
})
export type CollabSectionAnchor = z.infer<typeof CollabSectionAnchorSchema>

export const CollabCellsAnchorSchema = z.object({
  kind: z.literal('cells'),
  sheet: z.number().int().min(0),
  sheetName: z.string().max(200).optional(),
  selection: SpreadsheetSelectionSchema,
  cursor: z.object({ r: z.number().int().min(1), c: z.number().int().min(1) }).nullable(),
})
export type CollabCellsAnchor = z.infer<typeof CollabCellsAnchorSchema>

export const CollabAnchorSchema = z.discriminatedUnion('kind', [
  CollabSectionAnchorSchema,
  CollabCellsAnchorSchema,
])
export type CollabAnchor = z.infer<typeof CollabAnchorSchema>

export const CollabLocationSchema = z.object({
  surface: CollabSurfaceSchema,
  resourceId: z.string().uuid(),
  mode: CollabModeSchema,
  anchor: CollabAnchorSchema.nullable(),
})
export type CollabLocation = z.infer<typeof CollabLocationSchema>

export const CollabSpreadsheetDetailSchema = z.object({
  surface: z.literal('spreadsheet'),
  draft: z.object({
    r: z.number().int().min(1),
    c: z.number().int().min(1),
    text: z.string().max(COLLAB_PRESENCE_LIMITS.maxDraftChars),
  }).nullable(),
})
export const CollabDetailSchema = z.discriminatedUnion('surface', [CollabSpreadsheetDetailSchema])
export type CollabDetail = z.infer<typeof CollabDetailSchema>

export const CollabPresenceFrameSchema = z.object({
  clientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
  reason: z.enum(['join', 'heartbeat', 'move', 'reannounce']),
  location: CollabLocationSchema,
  detail: CollabDetailSchema.optional(),
  ts: z.string().datetime(),
})
export type CollabPresenceFrame = z.infer<typeof CollabPresenceFrameSchema>

export const CollabParticipantSchema = CollabParticipantRefSchema.extend({
  displayName: z.string().min(1).max(200).nullable(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
})
export type CollabParticipant = z.infer<typeof CollabParticipantSchema>

export const CollabPresenceEventSchema = CollabPresenceFrameSchema.extend({
  participant: CollabParticipantSchema,
})
export type CollabPresenceEvent = z.infer<typeof CollabPresenceEventSchema>

export const CollabPresenceLeaveSchema = z.object({
  resourceId: z.string().uuid(),
  clientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
})
export type CollabPresenceLeave = z.infer<typeof CollabPresenceLeaveSchema>

export const CollabPresenceRequestSchema = z.object({
  resourceId: z.string().uuid(),
  fromClientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
})
export type CollabPresenceRequest = z.infer<typeof CollabPresenceRequestSchema>

/** `'user:<id>' | 'agent:<id>'` — tabs and runs collapse here. */
export const participantKey = (ref: Pick<CollabParticipantRef, 'type' | 'id'>): string =>
  `${ref.type}:${ref.id}`

/** The one-release adapter for an old replica's `sheet.presence`. */
export const spreadsheetFrameToCollab = (frame: SpreadsheetPresenceEvent): CollabPresenceEvent => ({
  clientId: frame.clientId,
  reason: 'move',
  location: {
    surface: 'spreadsheet',
    resourceId: frame.pageId,
    mode: frame.actor.type === 'agent' ? (frame.draft ? 'writing' : 'reading') : (frame.draft ? 'editing' : 'viewing'),
    anchor: {
      kind: 'cells',
      sheet: frame.sheet,
      sheetName: frame.sheetName,
      selection: frame.selection,
      cursor: frame.cursor,
    },
  },
  detail: { surface: 'spreadsheet', draft: frame.draft },
  ts: frame.ts,
  participant: {
    type: frame.actor.type,
    id: frame.actor.id,
    displayName: frame.actor.displayName,
    color: frame.actor.color,
  },
})

/**
 * The lane's reader union with the three `collab.*` arms the contract adds.
 * Replaced by `DocumentSseEventSchema` itself once the schema package carries them.
 */
export const CollabDocumentSseEventSchema = z.discriminatedUnion('event', [
  ...DocumentSseEventSchema.options,
  z.object({ event: z.literal('collab.presence'), data: CollabPresenceEventSchema }),
  z.object({ event: z.literal('collab.presence.leave'), data: CollabPresenceLeaveSchema }),
  z.object({ event: z.literal('collab.presence.request'), data: CollabPresenceRequestSchema }),
])
export type DocumentSseEvent = z.infer<typeof CollabDocumentSseEventSchema>

export { presenceColorFor }
