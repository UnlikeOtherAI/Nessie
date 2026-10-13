import type { PrismaClient } from '@prisma/client'
import { parseAgentId, parseRunId, type AgentId, type UoaSessionIdentity } from '@nessie/schemas'
import {
  assertCompanyHistoryReadable, companyMessageHistoryWhere, resolveThreadHistoryPolicy, type CompanyHistoryPolicy,
} from '@nessie/runtime'

import type {
  RunSteeringInputView,
  RunThinkingEntry,
  RunThinkingLog,
  ThreadThinking,
} from '../contracts/messaging.js'
import { canUserReadRunBasis } from './run-disclosure.js'
import { STEERING_INPUT_SELECT, toSteeringInputView } from './run-steering-inputs.js'
import { loadToolCallAttachments, type ToolCallAttachmentViewer } from './tool-call-attachments.js'

// The full log is capped so a very long run cannot return an unbounded payload;
// the bootstrap tail only needs enough to fill the bubble's ticker plus a bit of
// scrollback until the live stream takes over.
export const RUN_THINKING_LOG_LIMIT = 500
export const THREAD_THINKING_TAIL_LIMIT = 50
// Live runs on one thread are serialized per (agent, thread), so this bound is
// generous; it only guards against a pathological fan-out.
const THREAD_THINKING_RUN_LIMIT = 10

type ChunkRow = {
  id: bigint
  kind: RunThinkingEntry['kind']
  content: string
  createdAt: Date
  toolCallId: string | null
  messageId: string | null
}

type SteeringAnnotations = {
  sourceDates: Map<string, string>
  // Keyed by chunk id: who wrote each `message` entry.
  authors: Map<string, { userId: string | null; agentId: AgentId | null }>
  // Keyed by run id: the viewer's own thought steers, oldest first.
  inputs: Map<string, RunSteeringInputView[]>
}

// BigInt ids never survive JSON.stringify — always serialize as decimal strings
// (the same rule as `Attachment.sizeBytes`). A `message` entry carries the chat
// message it is a copy of, when it was one, and who wrote it; no other entry
// has either.
const toEntry = (row: ChunkRow, annotations: SteeringAnnotations): RunThinkingEntry => ({
  id: row.id.toString(),
  kind: row.kind,
  content: row.content,
  createdAt: row.createdAt.toISOString(),
  ...(row.kind === 'message' ? { sourceCreatedAt: annotations.sourceDates.get(row.id.toString()) ?? null } : {}),
  ...(row.messageId ? { messageId: row.messageId } : {}),
  ...(row.kind === 'message' ? {
    authorUserId: annotations.authors.get(row.id.toString())?.userId ?? null,
    authorAgentId: annotations.authors.get(row.id.toString())?.agentId ?? null,
  } : {}),
})

/**
 * Who wrote each `message` entry, and the viewer's own thought steers, for runs
 * the viewer may read — one read of the inputs and at most one of the chat
 * messages, never one per entry. A chat message's author is its sender; a
 * thought steer's is the author of the input that was read as that chunk.
 */
const loadSteeringAnnotations = async (
  prisma: PrismaClient,
  runs: Array<{ runId: string; rows: ChunkRow[] }>,
  viewerUserId: string,
  history: CompanyHistoryPolicy,
): Promise<SteeringAnnotations> => {
  const annotations: SteeringAnnotations = { authors: new Map(), inputs: new Map(), sourceDates: new Map() }
  if (runs.length === 0) return annotations
  const messageRows = runs.flatMap((run) => run.rows.filter((row) => row.kind === 'message'))
  const chatMessageIds = [...new Set(messageRows.flatMap((row) => (row.messageId ? [row.messageId] : [])))]
  const steerChunkIds = messageRows.flatMap((row) => (row.messageId ? [] : [row.id]))

  const [inputs, messages] = await Promise.all([
    prisma.runSteeringInput.findMany({
      where: {
        runId: { in: runs.map((run) => run.runId) },
        ...(history.since ? { createdAt: { gte: history.since } } : {}),
        OR: [{ userId: viewerUserId }, ...(steerChunkIds.length > 0 ? [{ chunkId: { in: steerChunkIds } }] : [])],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: STEERING_INPUT_SELECT,
    }),
    chatMessageIds.length > 0
      ? prisma.message.findMany({
        where: { id: { in: chatMessageIds } }, select: { id: true, userId: true, agentId: true, createdAt: true },
      })
      : Promise.resolve<Array<{ id: string; userId: string | null; agentId: string | null; createdAt: Date }>>([]),
  ])

  const senders = new Map(messages.map((message) => [message.id, message]))
  const steerers = new Map<string, string>()
  for (const input of inputs) if (input.chunkId !== null) steerers.set(input.chunkId.toString(), input.userId)
  for (const input of inputs) if (input.chunkId !== null) {
    annotations.sourceDates.set(input.chunkId.toString(), input.createdAt.toISOString())
  }
  for (const row of messageRows) {
    const chunkId = row.id.toString()
    const sender = row.messageId ? senders.get(row.messageId) : null
    if (sender) annotations.sourceDates.set(chunkId, sender.createdAt.toISOString())
    annotations.authors.set(chunkId, {
      userId: row.messageId ? sender?.userId ?? null : steerers.get(chunkId) ?? null,
      agentId: sender?.agentId ? parseAgentId(sender.agentId) : null,
    })
  }
  for (const input of inputs) {
    if (input.userId !== viewerUserId) continue
    const own = annotations.inputs.get(input.runId) ?? []
    own.push(toSteeringInputView(input))
    annotations.inputs.set(input.runId, own)
  }
  return annotations
}

// Newest-first read (the index is on (run_id, id)) flipped back into log order.
// Reading one extra row is what tells us whether a prefix was elided.
const loadTail = async (
  prisma: PrismaClient,
  runId: string,
  limit: number,
  history: CompanyHistoryPolicy,
): Promise<{ rows: ChunkRow[]; truncated: boolean }> => {
  const rows = await prisma.runThinkingChunk.findMany({
    where: { runId, ...(history.since ? { createdAt: { gte: history.since } } : {}) },
    orderBy: { id: 'desc' },
    take: limit + 1,
    select: { id: true, kind: true, content: true, createdAt: true, toolCallId: true, messageId: true },
  })
  // A copied chat chunk may have been written recently from an older source.
  // Recheck its actual message, rather than trusting the copy's timestamp.
  const copiedIds = rows.flatMap(row => row.messageId ? [row.messageId] : [])
  const sources = copiedIds.length ? await prisma.message.findMany({ where: {
    id: { in: copiedIds }, deletedAt: null, ...companyMessageHistoryWhere(history),
  }, select: { id: true } }) : []
  const sourceIds = new Set(sources.map(source => source.id))
  const visible = rows.filter(row => !row.messageId || sourceIds.has(row.messageId))
  return {
    rows: visible.slice(0, limit).reverse(),
    truncated: rows.length > limit,
  }
}

/**
 * The full thought log of one run, for the "show me everything it thought"
 * dialog. Returns null when the run does not belong to the thread the caller
 * was authorized against, so the route can answer 404 without leaking that the
 * run exists elsewhere.
 *
 * A tool line carries the screenshots of the call it became (its
 * `toolCallId`, set when the call ended), listed for this viewer exactly as the
 * agent page's tool log lists them (`tool-call-attachments.ts`).
 */
export const loadRunThinkingLog = async (
  prisma: PrismaClient,
  input: { runId: string; threadId: string; viewer: ToolCallAttachmentViewer },
): Promise<RunThinkingLog | null> => {
  const run = await prisma.run.findFirst({
    where: { id: input.runId, threadId: input.threadId },
    select: { id: true, agentId: true, status: true, replyRootMessageId: true, createdAt: true },
  })
  if (!run) return null
  const history = await resolveThreadHistoryPolicy(prisma, input.threadId)
  assertCompanyHistoryReadable(history, run.createdAt)
  const { rows, truncated } = await loadTail(prisma, run.id, RUN_THINKING_LOG_LIMIT, history)
  const attachments = await loadToolCallAttachments(
    prisma,
    rows.flatMap((row) => (row.kind === 'tool' && row.toolCallId ? [{ id: row.toolCallId, runId: run.id }] : [])),
    input.viewer,
  )
  // The viewer's own thought steers come back for a finished run too, so a
  // dropped one and its offer survive a reload.
  const annotations = await loadSteeringAnnotations(prisma, [{ runId: run.id, rows }], input.viewer.userId, history)
  const entries = rows.map((row) => {
    const images = row.toolCallId ? attachments.get(row.toolCallId) : undefined
    const entry = toEntry(row, annotations)
    return images?.length ? { ...entry, attachments: images } : entry
  })
  return {
    run: {
      id: parseRunId(run.id),
      agentId: parseAgentId(run.agentId),
      status: run.status,
      rootMessageId: run.replyRootMessageId,
      createdAt: run.createdAt.toISOString(),
    },
    entries,
    truncated,
    steeringInputs: annotations.inputs.get(run.id) ?? [],
  }
}

/**
 * Bootstrap for a client that joined mid-run: the thread's live runs with their
 * resolved reply anchor and the tail of each thought log. `stream.*` events are
 * deliberately never replayed from the SSE backlog, so this is how a late
 * joiner (or a reconnecting client) recovers the bubble state.
 *
 * Only `running` runs are reported: a queued run has not published
 * `stream.start` yet and therefore has no bubble to show.
 */
export const loadThreadThinking = async (
  prisma: PrismaClient,
  threadId: string,
  // Who is reading. A run's reasoning inherits the provenance of the sources it
  // was built from, so a viewer who would be withheld the reply is withheld the
  // thinking too. The run stays listed — the bubble is the honest signal that
  // *something* is happening — but carries no entries.
  viewer: {
    organizationId: string
    /** The reader's selected team. */
    teamId?: string | null
    uoaIdentity: UoaSessionIdentity | undefined
    userId: string
  },
): Promise<ThreadThinking> => {
  const history = await resolveThreadHistoryPolicy(prisma, threadId)
  const runs = await prisma.run.findMany({
    where: { threadId, status: 'running', ...(history.since ? { createdAt: { gte: history.since } } : {}) },
    orderBy: { createdAt: 'asc' },
    take: THREAD_THINKING_RUN_LIMIT,
    select: { id: true, agentId: true, replyRootMessageId: true, startedAt: true, steeringRequesterUserId: true },
  })

  const readable = await Promise.all(
    runs.map((run) =>
      canUserReadRunBasis(prisma, {
        organizationId: viewer.organizationId,
        runId: run.id,
        uoaIdentity: viewer.uoaIdentity,
        userId: viewer.userId,
      }),
    ),
  )

  const entries = await Promise.all(
    runs.map((run, index) =>
      readable[index]
        ? loadTail(prisma, run.id, THREAD_THINKING_TAIL_LIMIT, history)
        : Promise.resolve({ rows: [], truncated: false }),
    ),
  )
  // A withheld run carries none of its thinking, and so none of the inputs
  // that are part of it either.
  const annotations = await loadSteeringAnnotations(
    prisma,
    runs.flatMap((run, index) => (readable[index] ? [{ runId: run.id, rows: entries[index]?.rows ?? [] }] : [])),
    viewer.userId,
    history,
  )

  return {
    runs: runs.map((run, index) => {
      const tail = (entries[index]?.rows ?? []).map((row) => toEntry(row, annotations))
      return {
        runId: parseRunId(run.id),
        agentId: parseAgentId(run.agentId),
        rootMessageId: run.replyRootMessageId,
        startedAt: run.startedAt?.toISOString() ?? null,
        // The stored answer, written by the claim that made the run `running`
        // (the only status listed here); never re-derived from the room.
        steeringRequesterUserId: run.steeringRequesterUserId,
        entries: tail,
        lastChunkId: tail.at(-1)?.id ?? null,
        steeringInputs: annotations.inputs.get(run.id) ?? [],
      }
    }),
  }
}
