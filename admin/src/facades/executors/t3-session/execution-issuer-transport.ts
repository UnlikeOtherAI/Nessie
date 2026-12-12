import { ApiClientError, type ApiClient } from '@nessie/client-core'
import { ExecutorVerificationChallengeSchema } from '@nessie/schemas'
import {
  T3ExecutionEnrollmentIdSchema, T3ExecutionIssuerListQuerySchema, T3ExecutionIssuerOffersSchema,
  T3ExecutionIssuerReviewSchema, T3ExecutionIssuerReviewsSchema, T3ExecutionIssuerEnrollmentInputSchema,
  T3ExecutionIssuerApproveInputSchema, type T3ExecutionIssuerReview,
  type T3ExecutionIssuerEnrollmentInput, type T3ExecutionIssuerApproveInput,
} from '@nessie/schemas/t3-session/execution-issuer'
import { readTeamContentContext, runInAdmittedTeamContent, type TeamContentContext } from '../../../lib/team-content-context'

const path = '/api/v1/executors/t3/execution/issuer-enrollments'
const mismatch = () => { throw new ApiClientError('Execution enrollment response mismatch.', 'INVALID_RESPONSE', 502) }

/** Human-only transport. Never pass it to WebMCP, MCP or a generic page tool.
 * The server re-admits the actual owner and verifies both independent proofs.
 */
export const createT3ExecutionIssuerTransport = (
  api: ApiClient, executorId: string, lifetime: AbortSignal,
  context: TeamContentContext = readTeamContentContext(),
) => {
  const query = new URLSearchParams(T3ExecutionIssuerListQuerySchema.parse({ executorId })).toString()
  const signal = AbortSignal.any([context.signal, lifetime])
  const run = <T>(operation: () => Promise<T>) => runInAdmittedTeamContent(context, async () => {
    signal.throwIfAborted()
    try { return await operation() } finally { signal.throwIfAborted() }
  })
  const check = (row: T3ExecutionIssuerReview, id?: string) => {
    if (row.descriptor.executorId !== executorId || (id && row.enrollmentId !== id)) mismatch()
    return row
  }
  const target = (id: string) => `${path}/${T3ExecutionEnrollmentIdSchema.parse(id)}`
  const read = (id: string) => run(async () => check(await api.get(target(id), T3ExecutionIssuerReviewSchema), id))
  const discover = () => run(async () => {
    const offers = await api.get(`/api/v1/executors/t3/execution/issuer-offers?${query}`, T3ExecutionIssuerOffersSchema)
    if (offers.some(offer => offer.descriptor.executorId !== executorId)) mismatch()
    return offers
  })
  const list = () => run(async () => {
    const rows = await api.get(`${path}?${query}`, T3ExecutionIssuerReviewsSchema)
    return rows.map(row => check(row))
  })
  return { discover, list, read,
    request: (raw: T3ExecutionIssuerEnrollmentInput) => run(async () => {
      const input = T3ExecutionIssuerEnrollmentInputSchema.parse(raw)
      const offer = (await discover()).find(candidate => candidate.offerId === input.offerId)
      if (!offer || Date.parse(offer.expiresAt) <= Date.now()) mismatch()
      signal.throwIfAborted()
      const result = check(await api.post(path, input, undefined, T3ExecutionIssuerReviewSchema, { signal }))
      if (JSON.stringify(result.descriptor) !== JSON.stringify(offer!.descriptor)) mismatch()
      return result
    }),
    verification: (id: string) => run(async () => {
      await read(id)
      signal.throwIfAborted()
      return api.post(`${target(id)}/verification`, {}, undefined, ExecutorVerificationChallengeSchema, { signal })
    }),
    approve: (id: string, raw: T3ExecutionIssuerApproveInput) => run(async () => {
      const input = T3ExecutionIssuerApproveInputSchema.parse(raw)
      const before = await read(id)
      if (before.keyId !== input.keyId) mismatch()
      signal.throwIfAborted()
      check(await api.post(`${target(id)}/approve`, input, undefined, T3ExecutionIssuerReviewSchema, { signal }), id)
      // Only the fresh canonical status is shown after an ambiguous delivery.
      return read(id)
    }),
    revoke: (id: string) => run(async () => {
      await read(id)
      signal.throwIfAborted()
      return check(T3ExecutionIssuerReviewSchema.parse(await api.delete(target(id), undefined, { signal })), id)
    }),
  }
}
export type T3ExecutionIssuerTransport = ReturnType<typeof createT3ExecutionIssuerTransport>
