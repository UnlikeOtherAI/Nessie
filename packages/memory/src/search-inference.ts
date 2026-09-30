import { requireAdmittedTeamScope, withRefreshedTeamScope } from '@nessie/db'
import type { LedgerAttribution, ModelClient } from '@nessie/runtime'
import { getEmbedding } from './embed.js'

export class SearchEmbeddingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SearchEmbeddingError'
  }
}

type SearchInferenceInput = {
  query: string
  queryEmbedding?: number[] | null
  mode?: string
  organizationId: string
  userId: string | null
  runningAgentId?: string
  projectId?: string | null
  teamId?: string | null
  channelId?: string | null
  sessionId?: string | null
  threadId?: string | null
  taskId?: string | null
  runId?: string | null
  agentId?: string | null
  agentKind?: 'personal_assistant' | 'shared' | null
  actorId?: string
  actorType?: 'user' | 'agent' | 'service' | 'system' | null
  requestId?: string | null
  correlationId?: string | null
  systemComponent?: string | null
  uoaIdentity?: LedgerAttribution['uoaIdentity']
}

/** Inference has no pinned database client; its original authority is rechecked before persistence. */
export const withPreparedSearchEmbedding = async <I extends SearchInferenceInput, T>(
  input: I,
  modelClient: ModelClient,
  body: (prepared: I & { queryEmbedding: number[] | null }) => Promise<T>,
): Promise<T> => {
  if (input.mode === 'lexical' || input.queryEmbedding !== undefined) {
    return body({ ...input, queryEmbedding: input.queryEmbedding ?? null })
  }
  const original = requireAdmittedTeamScope()
  return withRefreshedTeamScope(original, async (admitted) => {
    let queryEmbedding: number[]
    try {
      queryEmbedding = await getEmbedding(input.query, modelClient, {
        organizationId: input.organizationId,
        userId: input.userId,
        projectId: input.projectId ?? null,
        teamId: input.teamId ?? null,
        channelId: input.channelId ?? null,
        sessionId: input.sessionId ?? null,
        threadId: input.threadId ?? null,
        taskId: input.taskId ?? null,
        runId: input.runId ?? null,
        agentId: input.agentId ?? input.runningAgentId ?? null,
        agentKind: input.agentKind ?? null,
        actorId: input.actorId ?? input.userId ?? input.runningAgentId ?? admitted.principalId,
        actorType: input.actorType ?? (input.userId ? 'user' : 'agent'),
        requestId: input.requestId ?? null,
        correlationId: input.correlationId ?? null,
        systemComponent: input.systemComponent ?? 'memory-search',
        ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
      })
    } catch {
      throw new SearchEmbeddingError('Failed to embed search query.')
    }
    return withRefreshedTeamScope(admitted, () => body({ ...input, queryEmbedding }))
  })
}
