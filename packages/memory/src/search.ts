import type { LedgerAttribution, ModelClient } from '@nessie/runtime'
import {
  searchThoughtCandidates,
  searchThoughtCandidatesInScopes,
  type ThoughtSearchRow,
} from '@nessie/retrieval'
import type { ThoughtAudienceType, ThoughtSearchMode } from '@nessie/schemas'
import type { Pool } from 'pg'
import { logRecalls, type LoggedRecall, type RecallLogEntry } from './recalls.js'
import { getEmbedding } from './embed.js'

type Queryable = Pick<Pool, 'query'>

export type SearchThoughtsInput = {
  query: string
  /**
   * A caller may supply the already-resolved query vector so several search
   * providers can share one inference. `null` deliberately means inference was
   * unavailable; hybrid retrieval still runs its lexical arm.
   */
  queryEmbedding?: number[] | null
  organizationId: string
  userId: string
  outputAudienceType: ThoughtAudienceType
  outputAudienceId: string
  threshold?: number
  limit?: number
  includeReasoning?: boolean
  mode?: ThoughtSearchMode
  sessionId?: string
  channelId?: string
  projectId?: string | null
  /**
   * The selected team. Only its thoughts are candidates: the team is admitted
   * inside the search query, before ranking and the limit, so nothing of
   * another team (or of none) is ranked, returned, marked accessed or logged
   * as recalled. Null admits nothing.
   */
  teamId: string | null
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
}

type ReasoningRow = {
  thought_id: string
  reasoning_type: string
  alternatives: unknown
  criteria: unknown
  confidence: number
  reasoning: string
  outcome: string
  outcome_notes: string | null
}

export type SearchResult = {
  relevanceSimilarity?: number | null
  lexicalMatch?: boolean
  id: string
  content: string
  /** Stored type when the scoped projection carries it; never inferred from the text. */
  memoryType?: string
  ownerType: string
  visibility: string
  importance: number
  metadata: unknown
  similarity: number
  createdAt: string
  rankPosition: number
  retrievalMode: ThoughtSearchMode
  recallId?: string
  reasoning?: {
    reasoningType: string
    alternatives: unknown
    criteria: unknown
    confidence: number
    reasoning: string
    outcome: string
    outcomeNotes: string | null
  }[]
}

export type SearchThoughtsOutput = {
  results: SearchResult[]
  recalls: RecallLogEntry[]
}

export type SearchConfig = {
  /** An explicitly selected lexical lane uses the same scoped SQL and lineage gate without an embedding. */
  lexicalOnly?: boolean
  pool: Queryable
  modelClient: ModelClient
}

export type SearchExecutionConfig = {
  lexicalOnly?: boolean
  pool: Pool
  modelClient: ModelClient
}

export class SearchEmbeddingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SearchEmbeddingError'
  }
}

const bumpThoughtAccess = async (
  thoughtIds: string[],
  db: Queryable,
): Promise<void> => {
  if (thoughtIds.length === 0) {
    return
  }

  await db.query(
    `WITH locked AS MATERIALIZED (
       SELECT id FROM thoughts
       WHERE id = ANY($1::uuid[])
       ORDER BY id
       FOR NO KEY UPDATE
     )
     UPDATE thoughts t
     SET last_accessed_at = now(),
         access_count = access_count + 1,
         updated_at = now()
     FROM locked
     WHERE t.id = locked.id`,
    [thoughtIds],
  )
}

const mapThoughtRows = (
  rows: ThoughtSearchRow[],
  mode: ThoughtSearchMode,
): SearchResult[] =>
  rows.map((thought, index) => ({
    id: thought.id,
    content: thought.content,
    ...(thought.memory_type === undefined ? {} : { memoryType: thought.memory_type }),
    ownerType: thought.owner_type,
    visibility: thought.visibility,
    importance: thought.importance,
    metadata: thought.metadata,
    similarity: thought.similarity,
    ...(thought.relevance_similarity === undefined ? {} : { relevanceSimilarity: thought.relevance_similarity }),
    ...(thought.lexical_match === undefined ? {} : { lexicalMatch: thought.lexical_match }),
    createdAt: String(thought.created_at),
    rankPosition: index + 1,
    retrievalMode: mode,
  }))

const buildRecallLogEntries = (
  results: SearchResult[],
  input: SearchThoughtsInput,
  queryEmbedding: number[] | null,
): RecallLogEntry[] =>
  results.map((result) => ({
    thoughtId: result.id,
    requesterUserId: input.userId,
    runId: input.runId ?? null,
    sessionId: input.sessionId,
    channelId: input.channelId,
    outputAudienceType: input.outputAudienceType,
    outputAudienceId: input.outputAudienceId,
    queryText: input.query,
    queryEmbedding,
    similarity: result.similarity,
    rankPosition: result.rankPosition,
    retrievalMode: result.retrievalMode,
  }))

const loadReasoningByThought = async (
  thoughtIds: string[],
  db: Queryable,
): Promise<Map<string, NonNullable<SearchResult['reasoning']>>> => {
  if (thoughtIds.length === 0) {
    return new Map()
  }

  const reasoningResults = await db.query(
    `SELECT thought_id, reasoning_type, alternatives, criteria, confidence,
            reasoning, outcome, outcome_notes
     FROM thought_reasonings
     WHERE thought_id = ANY($1)
     ORDER BY created_at ASC`,
    [thoughtIds],
  )

  const reasoningByThought = new Map<string, NonNullable<SearchResult['reasoning']>>()
  for (const row of reasoningResults.rows as ReasoningRow[]) {
    const reasoning = reasoningByThought.get(row.thought_id) ?? []
    reasoning.push({
      reasoningType: row.reasoning_type,
      alternatives: row.alternatives,
      criteria: row.criteria,
      confidence: row.confidence,
      reasoning: row.reasoning,
      outcome: row.outcome,
      outcomeNotes: row.outcome_notes,
    })
    reasoningByThought.set(row.thought_id, reasoning)
  }

  return reasoningByThought
}

const buildRecallLookupKey = (
  thoughtId: string,
  rankPosition: number,
): string => `${thoughtId}:${rankPosition}`

const attachRecallIds = (
  results: SearchResult[],
  recalls: LoggedRecall[],
): SearchResult[] => {
  const recallIdByResult = new Map<string, string>()

  for (const recall of recalls) {
    recallIdByResult.set(
      buildRecallLookupKey(recall.thoughtId, recall.rankPosition),
      recall.id,
    )
  }

  return results.map((result) => ({
    ...result,
    recallId: recallIdByResult.get(
      buildRecallLookupKey(result.id, result.rankPosition),
    ),
  }))
}

/**
 * The query vector a person's search ranks with: the caller's, none for the
 * lexical lane, or one model call. Callers that hold a connection or a
 * transaction resolve it first, so the model call holds neither.
 */
const resolveSearchEmbedding = async (
  input: SearchThoughtsInput,
  config: Pick<SearchConfig, 'modelClient'>,
): Promise<number[] | null> => {
  if ((input.mode ?? 'hybrid') === 'lexical' || input.queryEmbedding !== undefined) {
    return input.queryEmbedding ?? null
  }
  try {
    return await getEmbedding(input.query, config.modelClient, {
      organizationId: input.organizationId,
      userId: input.userId,
      projectId: input.projectId ?? null,
      teamId: input.teamId,
      channelId: input.channelId ?? null,
      sessionId: input.sessionId ?? null,
      threadId: input.threadId ?? null,
      taskId: input.taskId ?? null,
      runId: input.runId ?? null,
      agentId: input.agentId ?? null,
      agentKind: input.agentKind ?? null,
      actorId: input.actorId ?? input.userId,
      actorType: input.actorType ?? 'user',
      requestId: input.requestId ?? null,
      correlationId: input.correlationId ?? null,
      systemComponent: input.systemComponent ?? 'memory-search',
    })
  } catch (err) {
    throw new SearchEmbeddingError(
      `Failed to embed search query: ${err instanceof Error ? err.message : 'unknown error'}`,
    )
  }
}

export const searchThoughts = async (
  input: SearchThoughtsInput,
  config: SearchConfig,
): Promise<SearchThoughtsOutput> => {
  const mode = input.mode ?? 'hybrid'
  const queryEmbedding = await resolveSearchEmbedding(input, config)

  const thoughts = await searchThoughtCandidates(
    {
      limit: input.limit,
      mode,
      organizationId: input.organizationId,
      outputAudienceId: input.outputAudienceId,
      outputAudienceType: input.outputAudienceType,
      query: input.query,
      queryEmbedding,
      teamId: input.teamId,
      threshold: input.threshold,
      userId: input.userId,
    },
    config.pool,
  )
  const mappedResults = mapThoughtRows(thoughts, mode)
  const recalls = buildRecallLogEntries(mappedResults, input, queryEmbedding)

  // Only what the admitted query returned is marked accessed: the team is
  // already inside it, so no other team's thought is ever touched here.
  await bumpThoughtAccess(
    mappedResults.map((result) => result.id),
    config.pool,
  )

  if (!input.includeReasoning || mappedResults.length === 0) {
    return { results: mappedResults, recalls }
  }

  const reasoningByThought = await loadReasoningByThought(
    mappedResults.map((result) => result.id),
    config.pool,
  )

  return {
    results: mappedResults.map((result) => ({
      ...result,
      reasoning: reasoningByThought.get(result.id),
    })),
    recalls,
  }
}

export type SearchThoughtsInScopesInput = {
  query: string
  organizationId: string
  // Null for autonomous runs with no requesting user.
  userId: string | null
  runningAgentId: string
  selectedTeamId: string | null
  audienceTypes: string[]
  audienceIds: string[]
  threshold?: number
  limit?: number
  includeReasoning?: boolean
  sessionId?: string
  channelId?: string
  projectId?: string | null
  teamId?: string | null
  threadId?: string | null
  taskId?: string | null
  runId?: string | null
  agentId?: string | null
  agentKind?: 'personal_assistant' | 'shared' | null
  actorId?: string
  actorType?: 'user' | 'agent' | 'service' | 'system' | null
  requestId?: string | null
  correlationId?: string | null
  /** The session's UOA identity; a signing Ledger refuses the embed without it. */
  uoaIdentity?: LedgerAttribution['uoaIdentity']
  /**
   * Who the found memories are for. The room (`channel:<channelId>`) by
   * default; a search the person asking requested is for that person
   * (`user:<id>`), because what they fetch is theirs to share (rule 4 of
   * docs/standards/disclosure-boundaries.md). Every memory must be visible to
   * all of it (`thought_audience_compatible_with_output`).
   */
  outputAudience?: { audienceId: string; audienceType: ThoughtAudienceType }
}

const IN_SCOPES_MODE: ThoughtSearchMode = 'hybrid'

/**
 * The recall's query vector, resolved before the caller takes a connection or
 * opens a transaction, so the model call holds neither. A recall with no
 * audience or no room finds nothing and asks for no vector.
 */
const embedInScopesQuery = async (
  input: SearchThoughtsInScopesInput,
  config: Pick<SearchConfig, 'lexicalOnly' | 'modelClient'>,
): Promise<number[] | null> => {
  if (config.lexicalOnly || input.audienceTypes.length === 0 || !input.channelId) return null
  try {
    return await getEmbedding(input.query, config.modelClient, {
      organizationId: input.organizationId,
      userId: input.userId,
      projectId: input.projectId ?? null,
      teamId: input.teamId ?? null,
      channelId: input.channelId ?? null,
      sessionId: input.sessionId ?? null,
      threadId: input.threadId ?? null,
      taskId: input.taskId ?? null,
      runId: input.runId ?? null,
      agentId: input.agentId ?? input.runningAgentId,
      agentKind: input.agentKind ?? null,
      actorId: input.actorId ?? input.userId ?? input.runningAgentId,
      actorType: input.actorType ?? (input.userId ? 'user' : 'agent'),
      requestId: input.requestId ?? null,
      correlationId: input.correlationId ?? null,
      ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
    })
  } catch (err) {
    throw new SearchEmbeddingError(
      `Failed to embed search query: ${err instanceof Error ? err.message : 'unknown error'}`,
    )
  }
}

/** The ranked thoughts and their recall entries, before any bookkeeping. */
const rankThoughtsInScopes = async (
  input: SearchThoughtsInScopesInput,
  config: SearchConfig,
  queryEmbedding: number[] | null,
): Promise<SearchThoughtsOutput> => {
  if (input.audienceTypes.length === 0 || !input.channelId) {
    return { results: [], recalls: [] }
  }

  const thoughts = await searchThoughtCandidatesInScopes(
    {
      audienceIds: input.audienceIds,
      audienceTypes: input.audienceTypes,
      currentAudienceId: input.outputAudience?.audienceId ?? input.channelId,
      currentAudienceType: input.outputAudience?.audienceType ?? 'channel',
      limit: input.limit,
      organizationId: input.organizationId,
      query: input.query,
      queryEmbedding,
      runningAgentId: input.runningAgentId,
      teamId: input.selectedTeamId,
      threshold: input.threshold,
    },
    config.pool,
  )

  const mappedResults = mapThoughtRows(thoughts, config.lexicalOnly ? 'lexical' : IN_SCOPES_MODE)
  const recalls: RecallLogEntry[] = mappedResults.map((result) => ({
    thoughtId: result.id,
    requesterUserId: input.userId,
    runId: input.runId ?? null,
    sessionId: input.sessionId,
    channelId: input.channelId,
    outputAudienceType: null,
    outputAudienceId: null,
    queryText: input.query,
    queryEmbedding,
    similarity: result.similarity,
    rankPosition: result.rankPosition,
    retrievalMode: result.retrievalMode,
  }))

  return { results: mappedResults, recalls }
}

/**
 * Marks the thoughts a caller took as accessed and attaches their reasoning.
 * Access feeds the recency term of every later ranking, so only a thought
 * that is actually handed on may be bumped.
 */
const takeThoughts = async (
  taken: SearchThoughtsOutput,
  includeReasoning: boolean | undefined,
  db: Queryable,
): Promise<SearchThoughtsOutput> => {
  await bumpThoughtAccess(
    taken.results.map((result) => result.id),
    db,
  )

  if (!includeReasoning || taken.results.length === 0) {
    return taken
  }

  const reasoningByThought = await loadReasoningByThought(
    taken.results.map((result) => result.id),
    db,
  )

  return {
    results: taken.results.map((result) => ({
      ...result,
      reasoning: reasoningByThought.get(result.id),
    })),
    recalls: taken.recalls,
  }
}

export const searchThoughtsInScopes = async (
  input: SearchThoughtsInScopesInput,
  config: SearchConfig,
): Promise<SearchThoughtsOutput> => takeThoughts(
  await rankThoughtsInScopes(input, config, await embedInScopesQuery(input, config)),
  input.includeReasoning,
  config.pool,
)

/**
 * Picks, from the ranked results, the ones a caller will actually use — a
 * subset, in the order it wants them. `db` is the search's own connection, so
 * a pick that reads does not hold one connection while it waits for another.
 */
export type RetainSearchResults = (
  results: SearchResult[],
  db: Queryable,
) => Promise<SearchResult[]>

/**
 * Searches, then marks accessed and logs as recalled what the caller keeps.
 *
 * Without `retain` that is every result. With it, only what `retain` returns:
 * a caller that searches deeper than it keeps (a project-write recall) must
 * not refresh, or record as recalled, the thoughts it then threw away — a
 * fresh access would lift exactly those in every later ranking.
 */
export const searchAndLogThoughtsInScopes = async (
  input: SearchThoughtsInScopesInput,
  config: SearchExecutionConfig,
  retain?: RetainSearchResults,
): Promise<SearchResult[]> => {
  // The model call comes first: a slow embedding never holds a pooled
  // connection or keeps a transaction open.
  const queryEmbedding = await embedInScopesQuery(input, config)
  const client = await config.pool.connect()

  try {
    await client.query('BEGIN')

    const ranked = await rankThoughtsInScopes(input, {
      ...config,
      pool: client,
    }, queryEmbedding)
    const kept = retain ? await retain(ranked.results, client) : ranked.results
    const keptKeys = new Set(
      kept.map((result) => buildRecallLookupKey(result.id, result.rankPosition)),
    )
    const taken = await takeThoughts(
      {
        recalls: ranked.recalls.filter((recall) =>
          keptKeys.has(buildRecallLookupKey(recall.thoughtId, recall.rankPosition))),
        results: kept,
      },
      input.includeReasoning,
      client,
    )
    const loggedRecalls = await logRecalls(taken.recalls, client)

    await client.query('COMMIT')

    return attachRecallIds(taken.results, loggedRecalls)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export const searchAndLogThoughts = async (
  input: SearchThoughtsInput,
  config: SearchExecutionConfig,
): Promise<SearchResult[]> => {
  // As above: embed before taking a connection, then search with that vector.
  const queryEmbedding = await resolveSearchEmbedding(input, config)
  const client = await config.pool.connect()

  try {
    await client.query('BEGIN')

    const searchResult = await searchThoughts({ ...input, queryEmbedding }, {
      ...config,
      pool: client,
    })
    const loggedRecalls = await logRecalls(searchResult.recalls, client)

    await client.query('COMMIT')

    return attachRecallIds(searchResult.results, loggedRecalls)
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
