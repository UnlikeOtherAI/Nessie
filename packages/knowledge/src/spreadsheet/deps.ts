import type { Prisma, PrismaClient } from '@prisma/client'
import type { FileService, PersonDisplayNameReader } from '@nessie/runtime'
import {
  SpreadsheetBatchSummarySchema,
  presenceColorFor,
  type CollabParticipant,
  type DocumentSseEventName,
  type SpreadsheetActor,
  type SpreadsheetAppliedBatch,
  type SpreadsheetIntent,
} from '@nessie/schemas'

import type { SpreadsheetModelCache } from './model-cache.js'
import type {
  AddFileVersionInput,
  CreatePageInput,
  KnowledgePageRecord,
  KnowledgePageVersionRecord,
} from '../types.js'

/** Who is writing, in the terms the journal and the audit row record. */
export type SpreadsheetWriteActor = {
  type: 'user' | 'agent'
  id: string
  displayName: string | null
  /** Set when an agent wrote this batch; the audit row and presence use it. */
  agentId?: string | null
  /** The run whose first write triggers an automatic "before" version. */
  runId?: string | null
  /** A paired MCP credential acting as its granting human. */
  agentCredentialId?: string | null
  /**
   * The colour presence paints this actor in, when the caller knows one.
   *
   * An agent editing has to look like a person editing, and looking like
   * *itself*: the colour a person sees on the cursor in the grid is the colour
   * of that agent's avatar everywhere else in the product. The worker resolves
   * it from the agent record (`fallbackAgentBackgroundColor` when the agent has
   * chosen none) and hands it in here; anything that does not know one still
   * gets the stable per-actor palette entry below.
   */
  color?: string | null
}

export const toSpreadsheetActor = (actor: SpreadsheetWriteActor): SpreadsheetActor => ({
  type: actor.type,
  id: actor.id,
  displayName: actor.displayName,
  color: actor.color ?? presenceColorFor(actor.agentId ?? actor.id),
  ...(actor.agentId ? { agentId: actor.agentId } : {}),
  ...(actor.runId ? { runId: actor.runId } : {}),
})

/**
 * The same writer as collaboration presence names it: an agent is its agent id,
 * never a per-run actor id, so two runs of one agent collapse to one tile.
 */
export const toCollabParticipant = (actor: SpreadsheetWriteActor): CollabParticipant => {
  const id = actor.type === 'agent' ? (actor.agentId ?? actor.id) : actor.id
  return {
    type: actor.type,
    id,
    ...(actor.type === 'agent' && actor.runId ? { runId: actor.runId } : {}),
    displayName: actor.displayName,
    color: actor.color ?? presenceColorFor(id),
  }
}

/**
 * Publishing is handed in rather than imported: the api replica and the worker
 * each own their own `PgRealtimeTransport`, and a test hands in a recorder.
 */
export type SpreadsheetPublish = (
  event: DocumentSseEventName,
  input: { pageId: string; organizationId: string; data: unknown },
) => Promise<void>

/**
 * Enqueued after a commit, never inside it: compaction is housekeeping and
 * must not fail a batch that already landed.
 */
export type SpreadsheetEnqueueCompaction = (input: {
  pageId: string
  organizationId: string
  seq: number
}) => Promise<void>

export type SpreadsheetAuditWriter = (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string
    projectId: string | null
    teamId: string | null
    actorType: 'user' | 'agent'
    actorId: string
    action: string
    resourceId: string
    metadata: Record<string, unknown>
  },
) => Promise<void>

export type SpreadsheetServiceDeps = {
  prisma: PrismaClient
  /** Captured per request/tool call from the owning app, never a process-wide identity. */
  personNames?: PersonDisplayNameReader
  cache: SpreadsheetModelCache
  fileService: FileService
  /**
   * The provider's own writers, handed in rather than constructed here so a
   * version still goes through `indexVersionChunks` — chunks, links and the
   * `knowledge.embed` enqueue — exactly as every other page kind's does. No
   * new indexing code: the body is the text projection and the rest is shared.
   */
  createPageInTransaction?: (tx: Prisma.TransactionClient, input: CreatePageInput) => Promise<KnowledgePageRecord>
  createPage: (input: CreatePageInput) => Promise<KnowledgePageRecord>
  addSpreadsheetVersionInTransaction?: (tx: Prisma.TransactionClient, input: AddFileVersionInput)
    => Promise<KnowledgePageVersionRecord | null>
  addFileVersion: (input: AddFileVersionInput) => Promise<KnowledgePageVersionRecord | null>
  publish?: SpreadsheetPublish
  enqueueCompaction?: SpreadsheetEnqueueCompaction
  writeAudit?: SpreadsheetAuditWriter
  now?: () => Date
}

export const nowOf = (deps: SpreadsheetServiceDeps): Date => (deps.now ? deps.now() : new Date())

export type SpreadsheetBatchRow = {
  id: string
  pageId: string
  seq: bigint
  baseSeq: bigint
  clientOpId: string
  actorType: 'user' | 'agent'
  actorId: string
  agentId: string | null
  runId: string | null
  engineVersion: string
  diffs: Uint8Array
  structuralKind: string | null
  sheetIndexes: number[]
  cellCount: number
  summary: unknown
  createdAt: Date
}

/**
 * The wire form of a journal row. `displayName` is resolved by the caller when
 * it has a name to give; the fallback keeps a batch renderable rather than
 * failing a whole catch-up page over one deleted account.
 */
const STRUCTURAL_INTENT_KINDS: ReadonlySet<SpreadsheetIntent['kind']> = new Set([
  'insertRows',
  'deleteRows',
  'insertColumns',
  'deleteColumns',
  'moveRows',
  'moveColumns',
])

/**
 * The row/column intents a stored batch performed, for a client that has to
 * rebase its own refused batch over it.
 *
 * Only the structural ones travel. The rest of a summary is the writer's
 * private record — a cell's text, a style path — and a peer has the diffs for
 * those anyway; shipping them would put one person's keystrokes on everybody
 * else's wire for no gain. A summary that will not parse yields nothing, which
 * the client reads as "cannot be rebased" and refuses to replay blind.
 */
const structuralIntentsOf = (
  row: SpreadsheetBatchRow,
): { structuralIntents?: SpreadsheetIntent[] } => {
  if (!row.structuralKind) return {}
  const parsed = SpreadsheetBatchSummarySchema.safeParse(row.summary)
  if (!parsed.success) return {}
  const intents = (parsed.data.intents ?? []).filter((intent) =>
    STRUCTURAL_INTENT_KINDS.has(intent.kind))
  return intents.length > 0 ? { structuralIntents: intents } : {}
}

export const toAppliedBatch = (
  row: SpreadsheetBatchRow,
  options: { displayName?: string | null; includeDiffs?: boolean } = {},
): SpreadsheetAppliedBatch => ({
  ...structuralIntentsOf(row),
  batchId: row.id,
  pageId: row.pageId,
  seq: Number(row.seq),
  baseSeq: Number(row.baseSeq),
  clientOpId: row.clientOpId,
  actor: toSpreadsheetActor({
    type: row.actorType,
    id: row.actorId,
    displayName: options.displayName ?? (row.actorType === 'agent' ? 'Agent' : null),
    agentId: row.agentId,
    runId: row.runId,
  }),
  engineVersion: row.engineVersion,
  diffs:
    options.includeDiffs === false
      ? null
      : Buffer.from(row.diffs).toString('base64'),
  structuralKind: (row.structuralKind ?? null) as SpreadsheetAppliedBatch['structuralKind'],
  sheetIndexes: row.sheetIndexes,
  cellCount: row.cellCount,
  createdAt: row.createdAt.toISOString(),
})
