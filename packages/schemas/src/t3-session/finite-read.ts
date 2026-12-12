import { z } from 'zod'
import type { ExecutorT3RequestEncoded } from '@nessie/executor-protocol/t3-session'

/** Browser-safe UI/WebMCP doorway. This list is a finite input boundary, never
 * source readiness or entitlement. The broker intersects actual implementations
 * and re-admits every original target on every call.
 */
export const T3FiniteReadMethodSchema = z.enum([
  'orchestration.getArchivedShellSnapshot',
  'orchestration.getThreadFamily',
  'orchestration.getThreadTitles',
  'orchestration.getThreadProjection',
  'orchestration.searchThread',
  'orchestration.getOlderSettledThreads',
])
export type T3FiniteReadMethod = z.infer<typeof T3FiniteReadMethodSchema>

export const T3FiniteReadParamsSchema = z.object({ executorId: z.string().uuid() }).strict()
export const T3FiniteReadBodySchema = z.object({
  environmentId: z.string().min(1).max(256).refine(value => new TextEncoder().encode(value).length <= 256),
  method: T3FiniteReadMethodSchema,
  // The server decodes this using the exact method's original source codec.
  input: z.unknown(),
}).strict()

type OriginalFiniteRead = Extract<ExecutorT3RequestEncoded, { method: T3FiniteReadMethod }>
type Body<R> = R extends OriginalFiniteRead ? Pick<R, 'environmentId' | 'method' | 'input'> : never
/** Preserve the method-correlated original encoded input, including opaque IDs. */
export type T3FiniteReadBody = Body<OriginalFiniteRead>

export const T3FiniteReadResultSchema = z.object({
  content: z.array(z.object({ type: z.literal('text'), text: z.string().max(131_072) }).strict()).max(8),
  isError: z.boolean(),
}).strict().refine(value => new TextEncoder().encode(JSON.stringify(value)).length <= 131_072)
export type T3FiniteReadResult = z.infer<typeof T3FiniteReadResultSchema>

/** The body contains no actor, scope grant, receipt, epoch, runtime or secret.
 * Results use the same bounded projected finite reply as internal/external MCP.
 * Read retry is a new current admission; it never replays a command.
 */
export const t3FiniteReadPath = (executorId: string): string =>
  `/api/v1/executors/${encodeURIComponent(T3FiniteReadParamsSchema.parse({ executorId }).executorId)}/t3/finite-reads`
