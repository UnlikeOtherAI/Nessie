import { z } from 'zod'
import { decodeExecutorT3LaneReply, encodeExecutorT3LaneReply,
  type ExecutorT3LaneReply } from '@nessie/executor-protocol/t3-session'

export const T3CatalogQuerySchema = z.object({
  executorId: z.string().uuid(), environmentId: z.string().min(1).max(256),
  view: z.enum(['active', 'archive', 'family']).default('active'),
  threadId: z.string().min(1).max(256).optional(),
  cursor: z.string().min(1).max(4096).optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.view === 'family') !== !!value.threadId) {
    ctx.addIssue({ code: 'custom', path: ['threadId'], message: 'Only a family read names its thread.' })
  }
  if (value.view !== 'active' && value.cursor) {
    ctx.addIssue({ code: 'custom', path: ['cursor'], message: 'Only active lists have older-settled continuations.' })
  }
})
export type T3CatalogQuery = z.infer<typeof T3CatalogQuerySchema>
export type T3CatalogReply = Extract<ExecutorT3LaneReply, { kind: 'http-result'; endpoint: 'shellSnapshot' }
  | { kind: 'result'; method: 'orchestration.getArchivedShellSnapshot' | 'orchestration.getThreadFamily'
    | 'orchestration.getOlderSettledThreads' }>
export function decodeT3CatalogReply(value: unknown): T3CatalogReply {
  const reply = decodeExecutorT3LaneReply(value)
  if (reply.kind === 'http-result' && reply.endpoint === 'shellSnapshot'
    || reply.kind === 'result' && (reply.method === 'orchestration.getArchivedShellSnapshot'
      || reply.method === 'orchestration.getThreadFamily' || reply.method === 'orchestration.getOlderSettledThreads')) return reply
  throw new Error('T3_CATALOG_REPLY_MISMATCH')
}
type EncodedReply = ReturnType<typeof encodeExecutorT3LaneReply>
const OriginalReplySchema = z.custom<EncodedReply>(value => {
  try { decodeT3CatalogReply(value); return true } catch { return false }
}, 'Invalid original T3 catalog reply')
export const T3CatalogPageSchema = z.object({
  state: z.literal('available'), executorId: z.string().uuid(), environmentId: z.string(),
  publicationId: z.string().uuid(), captureGeneration: z.string(), selectionKey: z.string(),
  // Exact source binding digest, not a credential. Reject joins across these fences.
  fence: z.string().length(64), snapshotSequence: z.number().int().nonnegative(),
  reply: OriginalReplySchema,
  identities: z.array(z.object({ threadId: z.string(), sessionId: z.string().uuid() }).strict()),
  nextCursor: z.string().nullable(),
}).strict()
export const T3CatalogResultSchema = z.union([T3CatalogPageSchema, z.object({
  state: z.enum(['denied', 'offline', 'stale', 'unavailable']),
}).strict()])
export type T3CatalogPage = z.infer<typeof T3CatalogPageSchema>
export type T3CatalogResult = z.infer<typeof T3CatalogResultSchema>

/** Original rows and codecs stay intact, including lineage and branded IDs. */
export const t3CatalogThreads = (reply: T3CatalogReply) => reply.kind === 'http-result'
  ? [...reply.body.threads, ...reply.body.archivedThreads] : reply.result.threads
export const t3CatalogSequence = (reply: T3CatalogReply): number => reply.kind === 'http-result'
  ? reply.body.snapshotSequence : reply.result.snapshotSequence
export const t3CatalogPageScope = (page: T3CatalogPage): string => JSON.stringify([
  page.executorId, page.environmentId, page.publicationId, page.captureGeneration,
  page.selectionKey, page.fence, page.snapshotSequence,
])
