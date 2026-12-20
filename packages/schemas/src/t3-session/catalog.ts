import { z } from 'zod'
import { T3ThreadOrganizeStateSchema } from '@nessie/executor-protocol/t3-local-sessions'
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
  identities: z.array(z.object({ threadId: z.string(), sessionId: z.string().uuid(),
    organize: T3ThreadOrganizeStateSchema.optional() }).strict()),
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

const catalogTarget = T3CatalogQuerySchema.innerType().pick({ executorId: true, environmentId: true })
const catalogFields = T3CatalogQuerySchema.innerType().shape
/** Separate names distinguish the fenced catalog envelope from raw original RPC results. */
export const T3_CATALOG_TOOL_OPERATIONS = ([
  {
    name: 't3_catalog_http_orchestration_shellSnapshot', method: 'orchestration.shellSnapshot',
    grantKey: 't3_session_http_orchestration_shellSnapshot',
    inputSchema: catalogTarget.extend({ view: z.literal('active').default('active') }).strict(),
    description: 'Read the original active T3 shell catalog and its older-settled continuation cursor.',
  },
  {
    name: 't3_catalog_rpc_orchestration_getOlderSettledThreads', method: 'orchestration.getOlderSettledThreads',
    grantKey: 't3_session_rpc_orchestration_getOlderSettledThreads',
    inputSchema: catalogTarget.extend({ view: z.literal('active').default('active'),
      cursor: catalogFields.cursor.unwrap() }).strict(),
    description: 'Read the next original older-settled page with the exact cursor returned by the active catalog.',
  },
  {
    name: 't3_catalog_rpc_orchestration_getArchivedShellSnapshot', method: 'orchestration.getArchivedShellSnapshot',
    grantKey: 't3_session_rpc_orchestration_getArchivedShellSnapshot',
    inputSchema: catalogTarget.extend({ view: z.literal('archive').default('archive') }).strict(),
    description: 'Read the original archived T3 shell catalog with its publication and runtime fences.',
  },
  {
    name: 't3_catalog_rpc_orchestration_getThreadFamily', method: 'orchestration.getThreadFamily',
    grantKey: 't3_session_rpc_orchestration_getThreadFamily',
    inputSchema: catalogTarget.extend({ view: z.literal('family').default('family'),
      threadId: catalogFields.threadId.unwrap() }).strict(),
    description: 'Read the original nested T3 thread family and exact Watch identity mappings.',
  },
] as const).map(operation => ({ ...operation, scope: 'coding_sessions_read' as const,
  kind: 'finite' as const, receipt: 'none' as const, retry: 'read_again' as const,
  annotations: { readOnlyHint: true as const },
  description: operation.description + ' Requires current whole-source read authority. '
    + 'Retain original order, source IDs and all returned fences. A stale cursor requires a fresh active read. '
    + 'Oversized results are refused without truncation; no approval or execution authority is granted.',
}))
export type T3CatalogToolOperation = typeof T3_CATALOG_TOOL_OPERATIONS[number]
export type T3CatalogToolName = T3CatalogToolOperation['name']
export const T3_CATALOG_TOOL_MAX_BYTES = 131_072
export type T3CatalogToolResult = T3CatalogResult | {
  state: 'unavailable'; reason: 'tool_result_too_large' | 'invalid_result'; limitBytes?: number
}

/** Shared browser/server projection. Neither valid structure nor a fence grants authority. */
export function projectT3CatalogToolResult(name: T3CatalogToolName, input: T3CatalogQuery,
  raw: unknown): T3CatalogToolResult {
  const operation = T3_CATALOG_TOOL_OPERATIONS.find(candidate => candidate.name === name)
  const query = operation?.inputSchema.safeParse(input)
  const parsed = T3CatalogResultSchema.safeParse(raw)
  const invalid = { state: 'unavailable', reason: 'invalid_result' } as const
  if (!operation || !query?.success || !parsed.success) return invalid
  if (parsed.data.state !== 'available') return parsed.data
  const page = parsed.data
  if (page.executorId !== query.data.executorId || page.environmentId !== query.data.environmentId) return invalid
  const reply = decodeT3CatalogReply(page.reply)
  if (reply.executorId !== page.executorId || reply.environmentId !== page.environmentId) return invalid
  if ((reply.kind === 'http-result' ? 'orchestration.shellSnapshot' : reply.method) !== operation.method) return invalid
  if (t3CatalogSequence(reply) !== page.snapshotSequence) return invalid
  const ids = new Set(t3CatalogThreads(reply).map(row => String(row.id)))
  if (page.identities.length !== ids.size || new Set(page.identities.map(row => row.threadId)).size !== ids.size
    || new Set(page.identities.map(row => row.sessionId)).size !== ids.size
    || page.identities.some(row => !ids.has(row.threadId))) return invalid
  if (query.data.view !== 'active' && page.nextCursor !== null) return invalid
  const result = { ...page, reply: encodeExecutorT3LaneReply(reply) }
  // Count the actual MCP text envelope too: escaped original text must fit unchanged.
  const bytes = new TextEncoder().encode(JSON.stringify({
    content: [{ type: 'text', text: JSON.stringify(result) }], isError: false,
  })).byteLength
  return bytes > T3_CATALOG_TOOL_MAX_BYTES
    ? { state: 'unavailable', reason: 'tool_result_too_large', limitBytes: T3_CATALOG_TOOL_MAX_BYTES } : result
}
