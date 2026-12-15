// The two API routes the harness acts through as a caller would, never by
// writing their rows itself: the verifier's outcome for each memory a held-out
// run applied (n2: `PUT /api/v1/agents/thoughts/recalls/:id/outcome`, source
// `verifier`), and the Memories tab's Forget (`POST /api/v1/agents/:agentId/
// memories/:id/forget`, as the person). Used only when `--api-url` names a
// running API; the token comes from the environment and is never printed.
import type { HarnessContext } from './context.js'

export type LearningApi = { baseUrl: string; token: string }

export const learningApiFromEnv = (baseUrl: string | null): LearningApi | null => {
  if (!baseUrl) return null
  const token = process.env['NESSIE_LEARNING_API_TOKEN']
  if (!token) throw new Error('--api-url needs NESSIE_LEARNING_API_TOKEN (a session or harness token) in the environment.')
  return { baseUrl: baseUrl.replace(/\/$/, ''), token }
}

const send = async (api: LearningApi, method: 'POST' | 'PUT', path: string, body: unknown): Promise<void> => {
  // The harness's own configured API origin: a fixed, operator-supplied host.
  const response = await fetch(`${api.baseUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${api.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
  })
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { error?: { code?: string } } | null
    throw new Error(`${method} ${path} answered ${response.status} ${problem?.error?.code ?? ''}`)
  }
}

/**
 * The recall rows of `runId` that the run applied (read whole or cited).
 * Reads n2's `run_id` and `applied_at` columns; before n2 lands the query
 * fails loudly rather than reporting that nothing was applied.
 */
export const appliedRecallIds = async (context: HarnessContext, runId: string): Promise<string[]> => {
  const { rows } = await context.pool.query<{ id: string }>(
    'SELECT id FROM thought_recalls WHERE run_id = $1::uuid AND applied_at IS NOT NULL', [runId])
  return rows.map((row) => row.id)
}

/** Written only after scoring, so a held-out outcome can never change the run it grades (the freeze). */
export const recordVerifierOutcomes = async (api: LearningApi, recallIds: readonly string[],
  passed: boolean): Promise<void> => {
  for (const id of recallIds) {
    await send(api, 'PUT', `/api/v1/agents/thoughts/recalls/${id}/outcome`, { outcome: passed ? 'pass' : 'fail', source: 'verifier' })
  }
}

export const forgetMemory = (api: LearningApi, agentId: string, memoryId: string): Promise<void> =>
  send(api, 'POST', `/api/v1/agents/${agentId}/memories/${encodeURIComponent(memoryId)}/forget`, {})
