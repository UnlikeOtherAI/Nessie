import { z } from 'zod'
import { PackagePathSchema } from './document-package.js'

/**
 * What a tool call is writing into a page right now, ahead of its save.
 *
 * The worker decodes the call's arguments as the model produces them and sends
 * each change to everybody who has the page open, so a design is watched while
 * it is written. Nothing here is the document: the tool still authorizes and
 * saves, and a draft that ends without a save leaves the page as it was.
 *
 * docs/standards/live-document-streaming.md, "The page's live draft"
 */

/** A draft nobody has written to for this long belongs to a writer that is gone. */
export const LIVE_DRAFT_SILENCE_MS = 90_000

/** One NOTIFY frame holds this much inserted text; the worker splits a longer one. */
export const LIVE_DRAFT_INSERT_MAX_CHARS = 4_000

/**
 * `rewrite` starts from an empty file, `edit` from the page's saved text.
 * Either way the reader needs nothing but the frames and the snapshot route.
 */
export const LiveDraftModeSchema = z.enum(['rewrite', 'edit'])
export type LiveDraftMode = z.infer<typeof LiveDraftModeSchema>

/** A package names its files. An HTML page is one file, and its path is null. */
const LiveDraftPathSchema = PackagePathSchema.nullable()

const frame = { pageId: z.string().uuid(), draftId: z.string().uuid() }

export const PageDraftEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), ...frame, mode: LiveDraftModeSchema }),
  /** In `path`, `remove` UTF-16 units at `at` give way to `insert`. */
  z.object({ type: z.literal('splice'), ...frame, seq: z.number().int().positive(), path: LiveDraftPathSchema,
    at: z.number().int().nonnegative(), remove: z.number().int().nonnegative(),
    insert: z.string().max(LIVE_DRAFT_INSERT_MAX_CHARS) }),
  /** `saved` names the revision that now holds this text; null when nothing was saved. */
  z.object({ type: z.literal('end'), ...frame, saved: z.string().max(120).nullable() }),
])
export type PageDraftEvent = z.infer<typeof PageDraftEventSchema>
export type PageDraftSplice = Extract<PageDraftEvent, { type: 'splice' }>

export const LiveDraftFileSchema = z.object({ path: LiveDraftPathSchema, text: z.string() })
export type LiveDraftFile = z.infer<typeof LiveDraftFileSchema>

/** The draft as it stood after frame `seq`: what a reader who arrives in the middle starts from. */
export const LiveDraftSnapshotSchema = z.object({
  draftId: z.string().uuid(),
  mode: LiveDraftModeSchema,
  seq: z.number().int().nonnegative(),
  files: z.array(LiveDraftFileSchema),
})
export type LiveDraftSnapshot = z.infer<typeof LiveDraftSnapshotSchema>

export const LiveDraftResponseSchema = z.object({ draft: LiveDraftSnapshotSchema.nullable() })
export type LiveDraftResponse = z.infer<typeof LiveDraftResponseSchema>

/** The revision an HTML file's `end` frame names. A package names its page revision. */
export const htmlDraftRevision = (version: { id: string; draftRevision?: number | null }): string =>
  `${version.id}:${version.draftRevision ?? 0}`
export const packageDraftRevision = (revision: number): string => `package:${revision}`
