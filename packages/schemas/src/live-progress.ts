import { z } from 'zod'

import { BoardColumnSystemNameKeySchema } from './boards.js'

/**
 * Live progress: one piece of an agent's work, shown on a person's phone while
 * it moves (docs/standards/live-progress.md). An iPhone draws it as a Live
 * Activity, Android as an ongoing progress notification.
 *
 * The content below is the ActivityKit content state and the FCM data payload
 * alike, so `NessieLiveProgressAttributes.swift` and `LiveProgressContent.kt`
 * read these names. An app that is already installed must keep reading what a
 * newer server sends: add optional fields, never rename or retype one.
 */

export const LIVE_PROGRESS_STATES = ['working', 'waiting', 'done', 'failed', 'stopped'] as const
export const LiveProgressStateSchema = z.enum(LIVE_PROGRESS_STATES)
export type LiveProgressState = z.infer<typeof LiveProgressStateSchema>

/** Longer titles are cut before they are sent: APNs allows 4 KB for the whole notification. */
export const LIVE_PROGRESS_TITLE_MAX = 120
export const LIVE_PROGRESS_DETAIL_MAX = 160
/** Tickets one live progress may follow. */
export const LIVE_PROGRESS_TICKETS_MAX = 50
/** What one person can have on their phone at once; iOS shows no more than about five. */
export const LIVE_PROGRESS_ACTIVE_MAX = 5

export const LiveProgressContentSchema = z.object({
  state: LiveProgressStateSchema,
  /** What `done` and `total` count. */
  parts: z.enum(['steps', 'tickets']),
  /** The work by its own name; null for several tickets, and where the person hides message text. */
  title: z.string().max(LIVE_PROGRESS_TITLE_MAX).nullable(),
  /** The step, ticket or board column the work is at now. */
  detail: z.string().max(LIVE_PROGRESS_DETAIL_MAX).nullable(),
  /** Set while `detail` is a column that keeps its built-in name, which the phone translates. */
  detailKey: BoardColumnSystemNameKeySchema.nullable(),
  /** Finished parts and all parts. `total` 0 means there is nothing to count. */
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** How full the bar is, 0 to 1. */
  fraction: z.number().min(0).max(1),
  /** What the current step counts itself ("37 of 61 invoices"). */
  stepDone: z.number().int().nonnegative().nullable(),
  stepTotal: z.number().int().nonnegative().nullable(),
  stepUnit: z.string().nullable(),
})
export type LiveProgressContent = z.infer<typeof LiveProgressContentSchema>

/** One row of Settings › Notifications › Live progress. */
export const LiveProgressRecordSchema = z.object({
  id: z.string().uuid(),
  agentName: z.string(),
  /** Tickets followed; 0 for a checklist. */
  ticketCount: z.number().int().nonnegative(),
  /** Null until the work was first read, a few seconds after the start. */
  content: LiveProgressContentSchema.nullable(),
  startedAt: z.string(),
  changedAt: z.string(),
  /** Where the work was asked for. */
  path: z.string(),
})
export type LiveProgressRecord = z.infer<typeof LiveProgressRecordSchema>

/** A 32-byte key only the phone the progress was sent to holds. */
export const LiveProgressReportKeySchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

/**
 * What a phone tells the server about one live progress on it, without a
 * session: the system starts and dismisses it while the app is not open. The
 * key arrived in the push and speaks for that one progress on that one phone.
 */
export const LiveProgressDeviceReportSchema = z.union([
  /** ActivityKit issued the token this activity is updated through. */
  z.object({
    key: LiveProgressReportKeySchema,
    activityToken: z.string().regex(/^[0-9a-f]{32,512}$/i),
  }).strict(),
  /** The person swiped it away or pressed Stop. */
  z.object({ key: LiveProgressReportKeySchema, dismissed: z.literal(true) }).strict(),
])
export type LiveProgressDeviceReport = z.infer<typeof LiveProgressDeviceReportSchema>
