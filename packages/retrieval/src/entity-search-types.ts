import type {
  EntityCard,
  EntitySearchMode,
  SearchKind,
  SearchPassage,
  SearchSourceCoverage,
} from '@nessie/schemas'

import type { MessageHitBasis } from './messages.js'

/**
 * Who a search answers for. The selected team is required and every generator
 * checks it before any other rule; an id of another team answers exactly as a
 * missing one. A run's viewer is decided by the disclosure rules before it gets
 * here (the live asker, or the run's authoriser); this layer never widens it.
 */
export type SearchViewer = {
  organizationId: string
  teamId: string
  userId: string
}

/** The query as every generator receives it. */
export type GeneratorQuery = {
  /** NFC-normalised and trimmed. */
  text: string
  /**
   * A prefix `tsquery` for the `simple` configuration built from the words of
   * the text in any script, any one of which matches (arms rank by how many
   * do), or null when the text has no word left once exact references are
   * taken out.
   */
  lexical: string | null
  mode: EntitySearchMode
  /** One vector for the whole request, fetched outside any transaction; null means lexical only. */
  embedding: number[] | null
  embeddingModel: string | null
  /**
   * Ids the text names exactly: a bare UUID, or `<kind>:<id>` for this kind.
   * They go through the same admitted query as every other candidate.
   */
  exactIds: readonly string[]
}

export type GeneratorRequest = {
  viewer: SearchViewer
  query: GeneratorQuery
  /** Admitted rows wanted, best first. A generator never returns more. */
  take: number
  /** Aborted when a remote authority passes the request's deadline. */
  signal: AbortSignal
}

/**
 * What a run-facing caller needs to stamp its consumed-source sink for one
 * returned hit, and nothing else. Never sent to a client. Each kind's owner
 * owns its own line.
 */
export type SearchHitBasis = {
  agent: null
  app: null
  channel: { channelId: string }
  crm_record: { provider: string; teamId: string }
  document: { spaceId: string; versionId: string }
  mail_message: { mailboxId: string; conversationId: string; sourceVersion: string; sourceHash: string }
  mail_thread: { source: string; accountId: string }
  memory: { thoughtId: string }
  message: MessageHitBasis
  person: null
  project: { projectId: string }
  ticket: { projectId: string }
}

export type SearchHit<K extends SearchKind = SearchKind> = {
  card: EntityCard<K>
  passage: SearchPassage | null
  exact: boolean
  basis: SearchHitBasis[K]
}

export type GeneratorOutcome<K extends SearchKind = SearchKind> =
  | { state: 'searched'; hits: SearchHit<K>[]; sources?: SearchSourceCoverage[] }
  /**
   * Hits, but no promise of completeness: an authority that cannot admit
   * inside its own query (`remote_admission`), or some sources failed.
   * Never used to hint that something hidden matched.
   */
  | {
      state: 'partial'
      reason: 'remote_admission' | 'some_sources'
      hits: SearchHit<K>[]
      sources?: SearchSourceCoverage[]
    }
  | { state: 'not_connected' }

/**
 * One kind's candidates, owned by the package that owns the kind.
 *
 * The admission contract every implementation keeps, and its tests prove:
 *
 * 1. Every candidate query carries the viewer's admission in its `WHERE`, team
 *    first and then the owner's existing read rule, before any `ORDER BY`,
 *    `LIMIT` or ranking. A row the viewer may not read can never change which
 *    admitted rows come back, their order, or whether there are more.
 * 2. `exactIds` go through the same admitted query: a hidden, missing or
 *    other-team id gives the same answer and does the same work.
 * 3. Hits are admitted, ranked best first, ties broken by id, at most `take`.
 * 4. No counts, and no error that depends on a hidden row.
 * 5. A card carries only what this viewer may receive, and a passage is never
 *    content the viewer could not open (restricted content has no passage).
 * 6. A local generator throws only for a genuine fault; a remote one reports
 *    its sources' states instead of throwing for a provider failure.
 */
export interface EntitySearchGenerator<K extends SearchKind = SearchKind> {
  readonly kind: K
  /** A remote authority runs under the request's deadline; a local one runs to completion. */
  readonly authority: 'local' | 'remote'
  /** Whether a query vector helps this kind; the request fetches one only if some generator says so. */
  readonly usesQueryVector: boolean
  search(request: GeneratorRequest): Promise<GeneratorOutcome<K>>
}

/** Why a kind is not searched for this viewer, when no generator is offered. */
export type NotOfferedGenerator = { readonly notOffered: 'outside_search' | 'section_disabled' }

/**
 * Exhaustive over `SearchKind`: every consumer (the route, the agent tools,
 * the MCP tools) decides every kind, so a new kind does not compile until each
 * of them has.
 */
export type SearchGeneratorSet = {
  readonly [K in SearchKind]: EntitySearchGenerator<K> | NotOfferedGenerator
}

/** What a sealed continuation binds: one kind, one viewer, one request, a short life. */
export type SearchContinuation = {
  v: 1
  kind: SearchKind
  offset: number
  perKind: number
  mode: EntitySearchMode
  text: string
  organizationId: string
  teamId: string
  userId: string
  expiresAt: number
}

/** Sealing is the caller's (`@nessie/runtime` `sealOpaqueCursor`); this package never holds the secret. */
export type SearchContinuationCodec = {
  seal(continuation: SearchContinuation): string
  /** Returns the opened payload, or throws for a token that does not open. */
  open(token: string): unknown
}
