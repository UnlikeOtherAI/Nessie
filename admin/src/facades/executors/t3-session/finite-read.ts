import { ApiClientError, type ApiClient } from '@nessie/client-core'
import {
  T3FiniteReadBodySchema, T3FiniteReadResultSchema, t3FiniteReadPath,
  type T3FiniteReadBody, type T3FiniteReadResult,
} from '@nessie/schemas/t3-session/finite-read'
import {
  assertCurrentTeamContent, readTeamContentContext, runInAdmittedTeamContent, type TeamContentContext,
} from '../../../lib/team-content-context'

/** Captures the selected-team lifetime at construction. Page callers also pass
 * their route/source registration signal. Server admission owns all authority.
 */
export const createT3FiniteReadTransport = (
  api: ApiClient, executorId: string, context: TeamContentContext = readTeamContentContext(),
) => {
  const path = t3FiniteReadPath(executorId)
  return {
    read: (body: T3FiniteReadBody, options: { signal: AbortSignal }): Promise<T3FiniteReadResult> =>
      runInAdmittedTeamContent(context, async () => {
        const signal = AbortSignal.any([context.signal, options.signal])
        signal.throwIfAborted()
        const parsed = T3FiniteReadBodySchema.safeParse(body)
        if (!parsed.success) throw new ApiClientError('Invalid finite read request.', 'INVALID_REQUEST', 400)
        try {
          const result = await api.post(path, parsed.data, undefined, T3FiniteReadResultSchema, { signal })
          signal.throwIfAborted()
          assertCurrentTeamContent(context)
          return result
        } catch (error) {
          signal.throwIfAborted()
          throw error
        }
      }),
  }
}

export type T3FiniteReadTransport = ReturnType<typeof createT3FiniteReadTransport>
