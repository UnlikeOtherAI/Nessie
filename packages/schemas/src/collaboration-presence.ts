import { z } from 'zod'

import { SpreadsheetSelectionSchema, formatA1Range } from './spreadsheet-address.js'
import { PackagePathSchema } from './document-package.js'
import type { SpreadsheetPresenceEvent } from './spreadsheet.js'

// Collaboration presence: who is in a document or spreadsheet, and where.
// A broadcast of ephemeral facts on the per-page live lane, never a roster —
// nothing here is persisted anywhere. Not to be confused with `/api/v1/identity/presence`
// (a person's online / away state), which shares no symbol with this file.
//
// docs/standards/collaboration-presence.md
// docs/plans/2026-11-03-collaboration-presence/contract.md

export const COLLAB_PRESENCE_LIMITS = {
  /** Sender, while the tab is visible / a tool call runs. */
  heartbeatMs: 10_000,
  /** Receiver: three missed heartbeats. */
  peerExpiryMs: 30_000,
  /** Sender: one frame per window, latest wins. */
  throttleMs: 100,
  /** Spread of the answer to a request. */
  reannounceJitterMs: 500,
  /** Client: no input in a visible tab → mode 'idle'. */
  idleAfterMs: 60_000,
  /**
   * Collector: the request's hop to every pane, up to `reannounceJitterMs` of
   * spread, and each answer's POST, authorisation and NOTIFY back. 700 ms left
   * 200 ms for all but the jitter, and a real two-person journey lost one of
   * the two people from the agent's answer on two runs out of three.
   */
  snapshotWindowMs: 2_000,
  /** Per (participantKey, clientId), per replica. Over-budget frames are dropped. */
  maxFramesPerSecond: 10,
  maxClientIdChars: 64,
  maxHeadingChars: 120,
  /** The spreadsheet detail's own cap (same value as SPREADSHEET_LIMITS.maxDraftChars). */
  maxDraftChars: 256,
  maxParticipantsInSnapshot: 50,
} as const

// ------------------------------------------------------------------- colour

export const PRESENCE_PALETTE = [
  '#2563eb',
  '#db2777',
  '#16a34a',
  '#ea580c',
  '#7c3aed',
  '#0891b2',
  '#ca8a04',
  '#dc2626',
] as const

/** Stable per participant so a person keeps their colour across documents and replicas. */
export function presenceColorFor(actorId: string): string {
  let hash = 0
  for (let i = 0; i < actorId.length; i++) hash = (hash * 31 + actorId.charCodeAt(i)) >>> 0
  return PRESENCE_PALETTE[hash % PRESENCE_PALETTE.length]!
}

// --------------------------------------------------------------- vocabulary

export const COLLAB_SURFACES = ['document', 'spreadsheet', 'wireframe'] as const
export const CollabSurfaceSchema = z.enum(COLLAB_SURFACES)
export type CollabSurface = z.infer<typeof CollabSurfaceSchema>

export const COLLAB_MODES = ['viewing', 'editing', 'reading', 'writing', 'idle'] as const
export const CollabModeSchema = z.enum(COLLAB_MODES)
export type CollabMode = z.infer<typeof CollabModeSchema>

/** Modes only a write grant may publish. */
export const COLLAB_WRITE_MODES: ReadonlySet<CollabMode> = new Set<CollabMode>(['editing', 'writing'])

export const CollabParticipantRefSchema = z.object({
  type: z.enum(['user', 'agent']),
  /** User.id or Agent.id — the stable subject reference. */
  id: z.string().uuid(),
  /** Agents only; one run is one client. */
  runId: z.string().uuid().optional(),
  /** Agents only; the run's effective person when it has one. */
  actingForUserId: z.string().uuid().optional(),
})
export type CollabParticipantRef = z.infer<typeof CollabParticipantRefSchema>

export const CollabSectionAnchorSchema = z.object({
  kind: z.literal('section'),
  headingText: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxHeadingChars),
  /** Index among headings with the same text, 0-based; disambiguates duplicates. */
  ordinal: z.number().int().min(0),
})
export type CollabSectionAnchor = z.infer<typeof CollabSectionAnchorSchema>

const CellSchema = z.object({ r: z.number().int().min(1), c: z.number().int().min(1) })

export const CollabCellsAnchorSchema = z.object({
  kind: z.literal('cells'),
  sheet: z.number().int().min(0),
  /** Stamped by the server from the head; a sender's value is overwritten. */
  sheetName: z.string().max(200).optional(),
  selection: SpreadsheetSelectionSchema,
  cursor: CellSchema.nullable(),
})
export type CollabCellsAnchor = z.infer<typeof CollabCellsAnchorSchema>

export const CollabAnchorSchema = z.discriminatedUnion('kind', [
  CollabSectionAnchorSchema,
  CollabCellsAnchorSchema,
  z.object({ kind: z.literal('file'), path: PackagePathSchema }),
])
export type CollabAnchor = z.infer<typeof CollabAnchorSchema>

export const CollabLocationSchema = z.object({
  surface: CollabSurfaceSchema,
  /** KnowledgePage.id for both v1 surfaces. */
  resourceId: z.string().uuid(),
  mode: CollabModeSchema,
  /** null = the whole resource. */
  anchor: CollabAnchorSchema.nullable(),
})
export type CollabLocation = z.infer<typeof CollabLocationSchema>

/** Surface-specific extras. Validated by the surface's own validator at the door. */
export const CollabSpreadsheetDetailSchema = z.object({
  surface: z.literal('spreadsheet'),
  draft: CellSchema.extend({
    text: z.string().max(COLLAB_PRESENCE_LIMITS.maxDraftChars),
  }).nullable(),
})
export type CollabSpreadsheetDetail = z.infer<typeof CollabSpreadsheetDetailSchema>

export const CollabDetailSchema = z.discriminatedUnion('surface', [CollabSpreadsheetDetailSchema])
export type CollabDetail = z.infer<typeof CollabDetailSchema>

export const COLLAB_FRAME_REASONS = ['join', 'heartbeat', 'move', 'reannounce'] as const

/** Client → server. One schema for join, heartbeat and move: a frame is a whole statement. */
export const CollabPresenceFrameSchema = z.object({
  clientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
  reason: z.enum(COLLAB_FRAME_REASONS),
  location: CollabLocationSchema,
  detail: CollabDetailSchema.optional(),
  ts: z.string().datetime(),
})
export type CollabPresenceFrame = z.infer<typeof CollabPresenceFrameSchema>

/** Server → clients: who sent a frame, stamped by the server. */
export const CollabParticipantSchema = CollabParticipantRefSchema.extend({
  /** Stamped; the admin prefers its own directory answer. */
  displayName: z.string().min(1).max(200).nullable(),
  /** presenceColorFor(id) for a person, the avatar background for an agent. */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
})
export type CollabParticipant = z.infer<typeof CollabParticipantSchema>

/** Server → clients. The frame plus who sent it. */
export const CollabPresenceEventSchema = CollabPresenceFrameSchema.extend({
  participant: CollabParticipantSchema,
})
export type CollabPresenceEvent = z.infer<typeof CollabPresenceEventSchema>

/**
 * Server → clients. `participantKey` is stamped by the server from whoever
 * left, never taken from the request: every reader sees every client id on the
 * lane, so a leave is honoured only for that participant's own client.
 */
export const CollabPresenceLeaveSchema = z.object({
  resourceId: z.string().uuid(),
  clientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
  participantKey: z.string().min(1).max(80),
})
export type CollabPresenceLeave = z.infer<typeof CollabPresenceLeaveSchema>

export const CollabPresenceRequestSchema = z.object({
  resourceId: z.string().uuid(),
  /** Who asked; a sender may skip answering its own request. */
  fromClientId: z.string().min(1).max(COLLAB_PRESENCE_LIMITS.maxClientIdChars),
})
export type CollabPresenceRequest = z.infer<typeof CollabPresenceRequestSchema>

/** The REST snapshot and the agent tool's answer. Never persisted. */
export const CollabPresenceSnapshotSchema = z.object({
  resourceId: z.string().uuid(),
  collectedAt: z.string().datetime(),
  windowMs: z.number().int().positive(),
  participants: z
    .array(CollabPresenceEventSchema)
    .max(COLLAB_PRESENCE_LIMITS.maxParticipantsInSnapshot),
})
export type CollabPresenceSnapshot = z.infer<typeof CollabPresenceSnapshotSchema>

// ------------------------------------------------------------------ helpers

/** One key per participant: two tabs or two runs of the same subject collapse here. */
export const participantKey = (ref: Pick<CollabParticipantRef, 'type' | 'id'>): string =>
  `${ref.type}:${ref.id}`

export const isWriteMode = (mode: CollabMode): boolean => COLLAB_WRITE_MODES.has(mode)

/**
 * The one-release adapter for a `sheet.presence` event from a replica or pane
 * that predates the collab vocabulary. The mode is read structurally — who
 * sent it and whether it carried a draft — never from any content.
 *
 * Remove with the `sheet.presence*` reader arms in `realtime-document.ts`.
 */
export const spreadsheetFrameToCollab = (frame: SpreadsheetPresenceEvent): CollabPresenceEvent => {
  const isAgent = frame.actor.type === 'agent'
  const drafting = frame.draft !== null
  const mode: CollabMode = isAgent
    ? (drafting ? 'writing' : 'reading')
    : (drafting ? 'editing' : 'viewing')
  return {
    clientId: frame.clientId,
    reason: 'heartbeat',
    location: {
      surface: 'spreadsheet',
      resourceId: frame.pageId,
      mode,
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
      id: isAgent ? (frame.actor.agentId ?? frame.actor.id) : frame.actor.id,
      ...(frame.actor.runId ? { runId: frame.actor.runId } : {}),
      displayName: frame.actor.displayName,
      color: frame.actor.color,
    },
  }
}

const anchorPhrase = (anchor: CollabAnchor): string => {
  if (anchor.kind === 'file') return anchor.path
  if (anchor.kind === 'section') {
    const which = anchor.ordinal > 0 ? ` (occurrence ${anchor.ordinal + 1})` : ''
    return `“${anchor.headingText}”${which}`
  }
  const sheet = anchor.sheetName && anchor.sheetName.length > 0
    ? anchor.sheetName
    : `sheet ${anchor.sheet + 1}`
  return `${sheet} ${formatA1Range(anchor.selection)}`
}

/**
 * Where a participant is, in English, for model-facing tool output — the
 * admin renders its own localized words from the same structure. A section
 * reads `editing “Pricing”`, cells read `reading Sheet1 B2:D40`, the whole
 * resource is the bare mode.
 */
export const collabLocationSentence = (event: { location: CollabLocation }): string => {
  const { mode, anchor } = event.location
  if (!anchor) return mode
  return `${mode} ${anchorPhrase(anchor)}`
}
