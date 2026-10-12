import type { Prisma, PrismaClient, RunThinkingChunkKind } from '@prisma/client'
import { parseRunId, type SseEvent, type ThinkingStatus } from '@nessie/schemas'
import { BUILTIN_TOOL_DEFINITIONS, type PgRealtimeTransport } from '@nessie/runtime'

/**
 * Tool arguments remain in ToolCall; the conversation gets an action label. A
 * builtin reads as its label; a run that knows more — its connectors and its
 * tool catalog (`tool-progress.ts`) — hands the line to `appendToolLine`.
 */
export const describeToolProgress = (toolName: string): string => {
  const label = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === toolName)?.label
  return label ? `Using ${label}.` : 'Working with a connected app.'
}

// Flush thresholds for coalescing visible reasoning. Provider reasoning arrives
// token-by-token; writing a row + an SSE event per token would be pure spam, so
// deltas are buffered until either enough text has accumulated or the buffer has
// been waiting long enough for the bubble to look live.
export const REASONING_FLUSH_BYTES = 2048
export const REASONING_FLUSH_MS = 250

// The kinds the recorder writes and publishes with their text. A `message`
// chunk is written in the caller's transaction and announced without it.
type TextChunkKind = Exclude<RunThinkingChunkKind, 'message'>

export type ThinkingRecorder = {
  /** Durable platform activity; immediately replaces older live reasoning in the bubble. */
  appendStatus: (content: ThinkingStatus) => Promise<void>
  /** Buffer a visible-reasoning delta; flushed on size or age. */
  appendReasoning: (delta: string) => Promise<void>
  /**
   * Flush pending reasoning, then record one tool line immediately. `callId`
   * is the provider's id for the call, under which `linkToolCall` finds the
   * line again once the call has ended. `line` is what the call does, in
   * words and without its arguments; without one, `describeToolProgress`.
   */
  appendToolLine: (toolName: string, callId?: string, line?: string) => Promise<void>
  /**
   * Name the `ToolCall` the call recorded as `callId` became on its tool line
   * (`run_thinking_chunks.tool_call_id`), which is how the thought log finds
   * a call's screenshots. A call whose line was never written, or whose id
   * two calls in flight shared, links nothing.
   */
  linkToolCall: (callId: string, toolCallId: string) => Promise<void>
  /**
   * A message the run read mid-run, as one `message` chunk written inside the
   * caller's transaction (the steering claim, `run-steering.ts`), so it exists
   * only if the claim commits. Buffered reasoning is flushed first, so the
   * chunk sorts after the thought it interrupted. `content` is the text as the
   * run took it; `messageId` the chat message it was, null for a thought
   * steer. Answers the chunk id; a failure propagates, because the claim must
   * not commit without its chunk. Publishes nothing: see `publishMessage`.
   */
  appendMessage: (
    tx: Prisma.TransactionClient,
    input: { content: string; messageId: string | null },
  ) => Promise<bigint>
  /**
   * Announce a `message` chunk once the transaction that wrote it committed:
   * `stream.thinking.message` with the chunk id and pointer, never the text,
   * which is read through the thought log's gates. Never called for a claim
   * that rolled back.
   */
  publishMessage: (chunk: { chunkId: bigint; messageId: string | null }) => Promise<void>
  /** Final flush. Idempotent, and safe to call from a `finally`. */
  close: () => Promise<void>
  /**
   * Rewrite this tool's latest line in place — the same chunk, durable row and
   * live event id — so a call that watches something for minutes shows where
   * it stands rather than a line per look. Nothing when the tool has no line.
   */
  replaceToolLine: (toolName: string, text: string) => Promise<void>
}

type RecorderInput = {
  prisma: PrismaClient
  realtimeTransport: Pick<PgRealtimeTransport, 'publishSse'>
  runId: string
  threadId: string
  /**
   * Whether the run's reply is restricted *right now*. Evaluated per flush, not
   * captured at construction, because a run becomes restricted mid-loop the
   * moment it reads a privileged source. Reasoning is derived from the very
   * sources the reply is, so it inherits the same boundary; the durable row is
   * still written (the thought log is read back through its own gate) and only
   * the thread-wide live publish is withheld.
   */
  isRestricted?: () => boolean
}

/**
 * Per-run thought-process recorder.
 *
 * Every flush writes one durable `RunThinkingChunk` and publishes the same
 * content on the thread's SSE stream carrying the row's id, so a client can
 * merge live events with the REST thought log without duplicating chunks. This
 * *replaces* the previous per-delta `stream.reasoning` publish, which also cuts
 * `thread_stream_events` write volume.
 *
 * Capturing a thought process is never worth failing a run over: every error is
 * swallowed with a `console.warn` — except a `message` chunk's write, which is
 * part of the caller's transaction and fails it.
 */
export const createThinkingRecorder = (input: RecorderInput): ThinkingRecorder => {
  let buffer = ''
  let bufferTimer: NodeJS.Timeout | null = null
  let closed = false
  // Serializes flushes so chunk ids stay in emission order even when a tool line
  // interleaves with a timer-driven reasoning flush.
  let queue: Promise<void> = Promise.resolve()
  // The tool line of each call in flight, by the provider's call id; null
  // once two calls in flight claimed the same id, so neither is guessed at.
  const callLines = new Map<string, bigint | null>()
  // Each tool's latest line, by tool name, so a watching call can rewrite its
  // own. Independent of `callLines`: a rewrite keeps the row, so the ToolCall
  // the line is linked to stays linked.
  const latestToolLines = new Map<string, bigint>()

  const clearBufferTimer = (): void => {
    if (bufferTimer) {
      clearTimeout(bufferTimer)
      bufferTimer = null
    }
  }

  const announce = async (event: SseEvent['event'], data: SseEvent['data']): Promise<void> => {
    if (input.isRestricted?.()) {
      return
    }
    await input.realtimeTransport.publishSse(input.threadId, event, data)
  }

  const publish = async (kind: TextChunkKind, chunkId: bigint, content: string): Promise<void> => {
    await announce(kind === 'reasoning' ? 'stream.reasoning' : `stream.thinking.${kind}`, {
      // BigInt is not JSON-serializable — always hand the wire a string.
      chunkId: chunkId.toString(),
      content,
      runId: parseRunId(input.runId),
    })
  }

  const write = async (kind: TextChunkKind, content: string, toolName?: string): Promise<bigint | null> => {
    try {
      const chunk = await input.prisma.runThinkingChunk.create({
        data: { content, kind, runId: input.runId },
        select: { id: true },
      })
      if (toolName !== undefined) latestToolLines.set(toolName, chunk.id)
      await publish(kind, chunk.id, content)
      return chunk.id
    } catch (error) {
      console.warn('[worker] thinking recorder failed to record chunk', input.runId, error)
      return null
    }
  }

  // Drains whatever reasoning is buffered right now. Called from the queue, so
  // it never races another flush.
  const flushReasoning = async (): Promise<void> => {
    clearBufferTimer()
    const pending = buffer
    buffer = ''
    if (pending.length === 0) return
    await write('reasoning', pending)
  }

  // Answers what the work answers, failure included; the queue itself never
  // holds a rejection, so the next item runs whatever this one did.
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const done = queue.then(work, work)
    queue = done.then(() => undefined, () => undefined)
    return done
  }

  const scheduleFlush = (): void => {
    if (bufferTimer) return
    bufferTimer = setTimeout(() => {
      bufferTimer = null
      void enqueue(flushReasoning)
    }, REASONING_FLUSH_MS)
    // A pending thought flush must never hold the process open.
    bufferTimer.unref?.()
  }

  return {
    appendStatus: async (content) => {
      if (closed) return
      await enqueue(async () => {
        await flushReasoning()
        await write('status', content)
      })
    },
    appendReasoning: async (delta) => {
      if (closed || delta.length === 0) return
      buffer += delta
      if (buffer.length >= REASONING_FLUSH_BYTES) {
        await enqueue(flushReasoning)
        return
      }
      scheduleFlush()
    },
    appendToolLine: async (toolName, callId, line) => {
      if (closed) return
      const content = line || describeToolProgress(toolName)
      await enqueue(async () => {
        // Reasoning that led to this call belongs before it in the log.
        await flushReasoning()
        const chunkId = await write('tool', content, toolName)
        if (callId === undefined) return
        callLines.set(callId, callLines.has(callId) ? null : chunkId)
      })
    },
    linkToolCall: async (callId, toolCallId) => {
      await enqueue(async () => {
        const chunkId = callLines.get(callId)
        callLines.delete(callId)
        if (chunkId === undefined || chunkId === null) return
        try {
          await input.prisma.runThinkingChunk.updateMany({
            where: { id: chunkId, runId: input.runId },
            data: { toolCallId },
          })
        } catch (error) {
          console.warn('[worker] thinking recorder failed to link a tool line', input.runId, error)
        }
      })
    },
    appendMessage: (tx, message) => enqueue(async () => {
      // What the run thought before it read the message belongs before it.
      await flushReasoning()
      const chunk = await tx.runThinkingChunk.create({
        data: { content: message.content, kind: 'message', messageId: message.messageId, runId: input.runId },
        select: { id: true },
      })
      return chunk.id
    }),
    publishMessage: async (chunk) => {
      await enqueue(async () => {
        try {
          await announce('stream.thinking.message', {
            chunkId: chunk.chunkId.toString(),
            messageId: chunk.messageId,
            runId: parseRunId(input.runId),
          })
        } catch (error) {
          console.warn('[worker] thinking recorder failed to announce a message chunk', input.runId, error)
        }
      })
    },
    close: async () => {
      if (closed) return
      closed = true
      clearBufferTimer()
      await enqueue(flushReasoning)
    },
    replaceToolLine: async (toolName, text) => {
      if (closed) return
      const content = text || describeToolProgress(toolName)
      await enqueue(async () => {
        const chunkId = latestToolLines.get(toolName)
        if (chunkId === undefined) return
        try {
          await input.prisma.runThinkingChunk.update({
            data: { content }, select: { id: true }, where: { id: chunkId },
          })
          await publish('tool', chunkId, content)
        } catch (error) {
          console.warn('[worker] thinking recorder failed to rewrite a tool line', input.runId, error)
        }
      })
    },
  }
}
