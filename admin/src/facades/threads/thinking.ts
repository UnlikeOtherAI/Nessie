// Agent thought process (thinking bubbles): shared wire/state types plus the
// pure merge, dedupe and tail-extraction helpers used by the thread stream hook
// and the channel feed. Deliberately React-free so it is unit-testable.

import type { StreamCardPreviewEvent, ToolCallAttachment } from '@nessie/schemas'
import type { RunSteeringInputView } from '../runs/steering'
import { readableThinking, readableToolProgress } from './thinking-presentation'

// `message` is a message the run read mid-run. Its content is a person's own
// words, so outside the thought-process dialog it is only ever the fixed line
// "Reading new messages…" — the ticker, the compact marker and the panel never
// carry its text (`toThinkingBlocks`).
export type ThinkingEntryKind = 'reasoning' | 'tool' | 'status' | 'message'

// One coalesced flush of an agent's thought process. `id` is the durable
// `run_thinking_chunks` id (a stringified BigInt); it is absent only for an
// event published without one.
export type ThinkingEntry = {
  // A tool line's screenshots: only the full log (`RunThinkingLog`) carries
  // them, since a live line is published before its call has returned anything.
  attachments?: ToolCallAttachment[]
  content: string
  id?: string
  kind: ThinkingEntryKind
  // A `message` entry's chat message; absent for a thought steer and every
  // other kind.
  messageId?: string | null
}

// A run streaming into the open thread: its visible reply text so far plus its
// thought process, anchored where the reply will land (`rootMessageId` null =
// top level in the channel).
export type PendingStreamMessage = {
  replyStartedAt?: string
  cardPreviews?: StreamCardPreviewEvent[]
  agentId: string
  content: string
  rootMessageId: string | null
  runId: string
  // Seeded from the REST bootstrap because the viewer joined mid-run, so an
  // unknown prefix is missing locally and the dialog must fetch the full log.
  seededFromBootstrap?: boolean
  // The run's stored `Run.steeringRequesterUserId`, from `stream.start` or the
  // bootstrap: who it takes steers from, null when nobody. Absent when the
  // server that announced the run predates the field.
  steeringRequesterUserId?: string | null
  thinking: ThinkingEntry[]
}

export type ThinkingLogEntry = {
  attachments?: ToolCallAttachment[]
  // A `message` entry's author: the chat message's, or the run's requester for
  // a thought steer. Absent from a server that predates the field.
  authorUserId?: string | null
  authorAgentId?: string | null
  content: string
  createdAt: string
  id: string
  kind: ThinkingEntryKind
  messageId?: string | null
}

// GET /api/v1/messaging/threads/:threadId/thinking — the live runs of a thread with a tail
// of their thought process, for a client that missed the (never replayed) SSE.
export type ThreadThinkingRun = {
  cardPreviewWatermark?: string
  cardPreviews?: StreamCardPreviewEvent[]
  agentId: string
  entries: ThinkingLogEntry[]
  lastChunkId: string | null
  rootMessageId: string | null
  runId: string
  startedAt: string | null
  // The viewer's own thought steers to this run; absent from an older server.
  steeringInputs?: RunSteeringInputView[]
  // Absent from a server that predates the field.
  steeringRequesterUserId?: string | null
}

export type ThreadThinking = {
  runs: ThreadThinkingRun[]
}

// GET /api/v1/messaging/threads/:threadId/runs/:runId/thinking — one run's full log.
export type RunThinkingLog = {
  entries: ThinkingLogEntry[]
  run: {
    agentId: string
    id: string
    rootMessageId: string | null
    status: string
  }
  // The viewer's own thought steers to this run, with their outcome; absent
  // from a server that predates them.
  steeringInputs?: RunSteeringInputView[]
  truncated: boolean
}

// A coalesced unit of thought: consecutive reasoning flushes read as one
// passage, each tool call as its own line. A `message` block's `text` is always
// empty: its surface renders the fixed line in its place, and only the dialog
// reads the words, from the log entry its `chunkId` names.
export type ThinkingBlock = {
  attachments?: ToolCallAttachment[]
  chunkId?: string
  key: string
  kind: ThinkingEntryKind
  text: string
}

const DIGITS = /^\d+$/

// Chunk ids are decimal BigInt strings; compare them numerically without
// parsing (length first, then lexicographically) and fall back to plain string
// order for anything unexpected.
export const compareChunkIds = (left: string, right: string): number => {
  if (DIGITS.test(left) && DIGITS.test(right) && left.length !== right.length) {
    return left.length - right.length
  }
  if (left === right) {
    return 0
  }
  return left < right ? -1 : 1
}

export const toThinkingEntries = (entries: ThinkingLogEntry[] | undefined): ThinkingEntry[] =>
  (entries ?? []).map((entry) => ({
    ...(entry.attachments?.length ? { attachments: entry.attachments } : {}),
    content: entry.content,
    id: entry.id,
    kind: entry.kind,
    ...(entry.messageId ? { messageId: entry.messageId } : {}),
  }))

// Append a live chunk, ignoring one already present (a bootstrap fetch and the
// SSE stream overlap by design). A tool line the worker rewrites in place — a
// coding-session wait keeping its one line current — arrives again under the
// same id with new content, and replaces its entry where it stands. Returns
// the same array when nothing changed.
export const appendThinkingEntry = (
  entries: ThinkingEntry[],
  entry: ThinkingEntry,
): ThinkingEntry[] => {
  const at = entry.id ? entries.findIndex((existing) => existing.id === entry.id) : -1
  if (at < 0) return [...entries, entry]
  const existing = entries[at]!
  if (existing.kind !== 'tool' || entry.kind !== 'tool' || existing.content === entry.content) return entries
  return entries.map((current, index) => (index === at ? { ...current, content: entry.content } : current))
}

/**
 * Merge two views of one run's thought process. `base` is the view whose order
 * is trusted (the locally accumulated log); `incoming` contributes only chunks
 * `base` does not already have. Once every chunk carries an id the merged log
 * is restored to durable chunk order, so a fetched history window and live
 * events cannot interleave wrongly. A chunk both views hold keeps `base`'s
 * place but takes screenshots only `incoming` has: a live tool line never
 * carries them, the full log read once its call returned does.
 */
export const mergeThinkingEntries = (
  base: ThinkingEntry[],
  incoming: ThinkingEntry[],
): ThinkingEntry[] => {
  const seen = new Set(
    base.map((entry) => entry.id).filter((id): id is string => Boolean(id)),
  )
  const screenshots = new Map(
    incoming.flatMap((entry) => (entry.id && entry.attachments ? [[entry.id, entry.attachments] as const] : [])),
  )
  const merged = base.map((entry) => {
    const attachments = entry.id && !entry.attachments ? screenshots.get(entry.id) : undefined
    return attachments ? { ...entry, attachments } : entry
  })

  for (const entry of incoming) {
    if (entry.id) {
      if (seen.has(entry.id)) {
        continue
      }
      seen.add(entry.id)
    }
    merged.push(entry)
  }

  return merged.every((entry) => entry.id)
    ? [...merged].sort((left, right) => compareChunkIds(left.id ?? '', right.id ?? ''))
    : merged
}

// Consecutive reasoning flushes are one passage: the recorder splits on size and
// time, never on sentence boundaries, so re-joining them is what makes the text
// readable.
export const toThinkingBlocks = (entries: ThinkingEntry[]): ThinkingBlock[] => {
  const blocks: ThinkingBlock[] = []
  let buffer = ''
  let bufferKey: string | null = null

  const flushReasoning = () => {
    const text = readableThinking(buffer)
    if (text && bufferKey) {
      blocks.push({ key: bufferKey, kind: 'reasoning', text })
    }
    buffer = ''
    bufferKey = null
  }

  entries.forEach((entry, index) => {
    const key = entry.id ?? `index-${index}`
    if (entry.kind === 'reasoning') {
      bufferKey = bufferKey ?? `reasoning-${key}`
      buffer += entry.content
      return
    }

    flushReasoning()
    if (entry.kind === 'message') {
      // The content stays behind: a block is what every surface paints.
      blocks.push({ ...(entry.id ? { chunkId: entry.id } : {}), key: `message-${key}`, kind: 'message', text: '' })
      return
    }
    const text = entry.kind === 'tool'
      ? readableToolProgress(entry.content.trim()) : readableThinking(entry.content.trim())
    if (text) {
      blocks.push({
        ...(entry.attachments?.length ? { attachments: entry.attachments } : {}),
        key: `${entry.kind}-${key}`,
        kind: entry.kind,
        text,
      })
    }
  })
  flushReasoning()

  return blocks
}

/**
 * How many of a run's tool lines have something recorded after them, or all
 * of them once the run is no longer streaming. A call's line is written as it
 * starts; whatever follows the last line of a batch — the next reasoning, the
 * next batch's first line — is written only after every call in it returned,
 * and a local program's screenshots are kept before its call returns. So the
 * thought-process dialog reads the full log again whenever this grows —
 * sometimes early, beside a call of the same batch still running, but never
 * too late.
 */
export const countSettledToolLines = (blocks: ThinkingBlock[], streaming: boolean): number =>
  blocks.filter((block, index) => block.kind === 'tool' && (!streaming || index < blocks.length - 1)).length

const isTickerBoundary = (kind: ThinkingEntryKind): boolean => kind === 'status' || kind === 'message'

// The bubble's ticker is lossy on purpose: only the tail of the thought process
// is kept in the DOM, and the viewport clips whatever no longer fits.
export const toThinkingLines = (
  entries: ThinkingEntry[],
  maxLines = 8,
): ThinkingBlock[] => {
  const lines: ThinkingBlock[] = []

  // Platform activity and a message the run read are explicit boundaries, not
  // a guess from the text. A new thought/tool after one replaces it; the full
  // log keeps both.
  let statusAt = entries.length - 1
  while (statusAt >= 0 && !isTickerBoundary(entries[statusAt]!.kind)) statusAt -= 1
  const current = statusAt < 0 ? entries : entries.slice(statusAt + (statusAt < entries.length - 1 ? 1 : 0))
  for (const block of toThinkingBlocks(current)) {
    if (block.kind !== 'reasoning') {
      lines.push(block)
      continue
    }
    block.text.split(/\r?\n/).forEach((rawLine, index) => {
      const text = rawLine.trim()
      if (text) {
        lines.push({ key: `${block.key}-${index}`, kind: 'reasoning', text })
      }
    })
  }

  return maxLines > 0 ? lines.slice(-maxLines) : lines
}

// A newer start in the same exchange supersedes a missed terminator.
// Separate reply roots, requesters and autonomous work remain independent.
const sameExchange = (a: PendingStreamMessage, b: PendingStreamMessage) =>
  Boolean(a.steeringRequesterUserId) && a.steeringRequesterUserId === b.steeringRequesterUserId &&
  a.agentId === b.agentId && a.rootMessageId === b.rootMessageId

export const startPendingRun = (current: PendingStreamMessage[], next: PendingStreamMessage) => {
  if (current.some((run) => run.runId === next.runId)) {
    return current.map((run) => run.runId === next.runId ? { ...run, cardPreviews: undefined } : run)
  }
  return [...current.filter((run) => !sameExchange(run, next)), next]
}

/**
 * Reconcile local pending runs with the REST bootstrap, which is the authority
 * on what is still running:
 *
 * - a run both sides know keeps its local order and gains any chunk the
 *   bootstrap has and the client missed;
 * - a run only the bootstrap reports is seeded (the viewer joined mid-run);
 * - a run only the client holds is a zombie and is dropped — unless its
 *   `stream.start` landed after the bootstrap request was sent, in which case
 *   the response is simply older than the run;
 * - a run this session already saw `stream.done` for is never re-seeded, even
 *   when the bootstrap response still lists it: the response was captured
 *   while the run was live and lost the race with its completion. Run ids are
 *   never reused (a restart mints a new run), so "finished" is final.
 */
export const reconcileThreadThinking = (
  current: PendingStreamMessage[],
  runs: ThreadThinkingRun[],
  protectedRunIds: ReadonlySet<string> = new Set<string>(),
  finishedRunIds: ReadonlySet<string> = new Set<string>(),
): PendingStreamMessage[] => {
  const liveRuns = runs.filter((run) => !finishedRunIds.has(run.runId))
  const unmatched = new Map(liveRuns.map((run) => [run.runId, run]))
  const reconciled: PendingStreamMessage[] = []

  for (const pending of current) {
    const bootstrap = unmatched.get(pending.runId)
    if (!bootstrap) {
      if (protectedRunIds.has(pending.runId)) {
        reconciled.push(pending)
      }
      continue
    }

    unmatched.delete(pending.runId)
    reconciled.push({
      ...pending,
      cardPreviews: bootstrap.cardPreviews,
      // The bootstrap reads the stored column, so its answer stands when it gives one.
      ...(bootstrap.steeringRequesterUserId !== undefined
        ? { steeringRequesterUserId: bootstrap.steeringRequesterUserId }
        : {}),
      thinking: mergeThinkingEntries(pending.thinking, toThinkingEntries(bootstrap.entries)),
    })
  }

  for (const run of liveRuns) {
    if (!unmatched.has(run.runId)) {
      continue
    }
    reconciled.push({
      agentId: run.agentId,
      content: '',
      cardPreviews: run.cardPreviews,
      rootMessageId: run.rootMessageId,
      runId: run.runId,
      seededFromBootstrap: true,
      ...(run.steeringRequesterUserId !== undefined ? { steeringRequesterUserId: run.steeringRequesterUserId } : {}),
      thinking: toThinkingEntries(run.entries),
    })
  }

  // The snapshot is oldest first. A start received while it was loading wins.
  const byId = new Map(reconciled.map((run) => [run.runId, run]))
  const ordered = liveRuns.flatMap((run) => byId.get(run.runId) ?? [])
  const protectedRuns = reconciled.filter((run) => protectedRunIds.has(run.runId))
  const active = [...ordered, ...protectedRuns].reduce(startPendingRun, [] as PendingStreamMessage[])
  return reconciled.filter((run) => active.some((entry) => entry.runId === run.runId))
}

// Runs whose reply will land in one reply thread (the thread panel's surface).
export const selectPendingForRoot = (
  pending: PendingStreamMessage[],
  rootMessageId: string | null | undefined,
): PendingStreamMessage[] =>
  rootMessageId
    ? pending.filter((entry) => entry.rootMessageId === rootMessageId)
    : []

// Thread-anchored runs indexed by root, so the main feed can drop a compact
// bubble under the message the reply will hang from.
export const groupPendingByRoot = (
  pending: PendingStreamMessage[],
): Map<string, PendingStreamMessage[]> => {
  const grouped = new Map<string, PendingStreamMessage[]>()

  for (const entry of pending) {
    if (!entry.rootMessageId) {
      continue
    }
    const existing = grouped.get(entry.rootMessageId)
    if (existing) {
      existing.push(entry)
    } else {
      grouped.set(entry.rootMessageId, [entry])
    }
  }

  return grouped
}

// Scroll-pin input: the ticker growing is as much a layout change as a new row.
export const countThinkingEntries = (pending: PendingStreamMessage[]): number =>
  pending.reduce((total, entry) => total + entry.thinking.length, 0)
