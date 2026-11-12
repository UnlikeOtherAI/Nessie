import type { LedgerAttribution, ModelClient } from '@nessie/runtime'
import type { ThoughtAudienceType, ThoughtSearchMode } from '@nessie/schemas'
import type { Pool } from 'pg'
import type { RecallLogEntry } from './recalls.js'
import type { AccessibleScopes } from './scopes.js'
type Queryable = Pick<Pool, 'query'>

export type SearchThoughtsInput = {
  /** Consumes the original actor's current authority after inference, immediately before SQL. */
  resolveScopes?: () => Promise<AccessibleScopes>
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
  systemComponent?: string | null
}

export type SearchResult = {
  relevanceSimilarity?: number | null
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

export type SearchThoughtsInScopesInput = {
  /** Human runs reconsume original custody after embedding; autonomous runs use their live product scopes. */
  resolveScopes?: () => Promise<AccessibleScopes>
  query: string
  organizationId: string
  // Null for autonomous runs with no requesting user.
  userId: string | null
  runningAgentId: string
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
   * all of it: the caller constrains its verified scope set before querying.
   */
  outputAudience?: { audienceId: string; audienceType: ThoughtAudienceType }
}

