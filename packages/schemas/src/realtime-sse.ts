import { z } from 'zod'

import {
  AgentIdSchema,
  type AgentId,
  type RunId,
  RunIdSchema,
  ThreadIdSchema,
  type ThreadId,
} from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

// SSE half of the realtime catalog: chat/thread streaming only. Agent activity
// and presence belong on the WebSocket (see realtime-ws.ts). Import from
// `./realtime.js`, which is the single surface over both halves.

// Why a document stream ended without a saved file. `superseded` is written
// only by the recorder's per-invocation bracket (a retried or re-issued
// inference attempt replaces an in-flight session).
export const DOCUMENT_STREAM_ERROR_REASONS = [
  'cancelled',
  'run_failed',
  'save_failed',
  'budget_stopped',
  'approval_required',
  /** A job operation is parked until its exact live resource grant is verified. */
  'access_required',
  /** The run suspended waiting for a person to press a button on a card. */
  'card_response',
  /** A generic worker needs its parent to extend permitted discovery. */
  'capability_required',
  /** An account-owned browser is collecting a durable asynchronous result. */
  'kelpie_result',
  'invalid_args',
  'truncated',
  'superseded',
  /**
   * The worker that was writing the document died. Written only by the
   * out-of-process reaper (`worker/src/control/document-session-reaper.ts`),
   * never by the recorder — every recorder reason implies a process that lived
   * long enough to write it, and this one exists precisely because none did.
   */
  'executor_lost',
] as const
export const DocumentStreamErrorReasonSchema = z.enum(DOCUMENT_STREAM_ERROR_REASONS)
export type DocumentStreamErrorReason = (typeof DOCUMENT_STREAM_ERROR_REASONS)[number]

// The server reserves the real card id before publication. A preview has no
// card spec, actions, links or field values. Revisions only move forward.
export const StreamCardPreviewEventSchema = z.object({
  runId: RunIdSchema,
  cardId: z.string().uuid(),
  content: z.literal(''),
  preview: z.discriminatedUnion('phase', [
    z.object({ phase: z.literal('preparing') }).strict(),
    z.object({
      phase: z.literal('display'), title: z.string().min(1).max(120),
      detail: z.string().min(1).max(300).optional(),
    }).strict(),
    z.object({ phase: z.literal('closed') }).strict(),
  ]),
}).strict()
export type StreamCardPreviewEvent = z.infer<typeof StreamCardPreviewEventSchema>

export type SseEventMap = {
  // `rootMessageId` is the resolved reply anchor for this run (null = the reply
  // lands top-level in the channel), so a client can place the live "thinking"
  // surface where the answer will actually appear.
  // `steeringRequesterUserId` is the run's stored `Run.steeringRequesterUserId`:
  // who it takes steers from mid-run, null when it takes nothing.
  'stream.start': {
    runId: RunId
    threadId: ThreadId
    agentId: AgentId
    rootMessageId?: string | null
    steeringRequesterUserId?: string | null
  }
  // `chunkId` is the durable `RunThinkingChunk` id (stringified BigInt) — set
  // when the chunk was persisted, and used by clients to dedupe live events
  // against the REST thought log.
  'stream.reasoning': { runId: RunId; content: string; chunkId?: string }
  // One tool invocation line of the thought process (`toolName: inputSummary`).
  'stream.thinking.tool': { runId: RunId; content: string; chunkId?: string } | StreamCardPreviewEvent
  // Human-readable platform activity, distinct from model reasoning.
  'stream.thinking.status': { runId: RunId; content: ThinkingStatus; chunkId?: string }
  // A message the run read mid-run, as its durable chunk. Never the text: the
  // thread stream has no viewer to filter for, and the words are read through
  // the thought log's gates. `messageId` names the chat message it was, and is
  // absent for a thought steer.
  'stream.thinking.message': { runId: RunId; chunkId: string; messageId?: string | null }
  'stream.delta': { runId: RunId; content: string; replyStartedAt?: string }
  // `messageId` is absent when the run answered with a reaction: the
  // terminator still fires (clearing the bubble) but there is no message.
  'stream.done': {
    runId: RunId
    messageId?: string
    agentId?: AgentId
    content?: string
    metadata?: Record<string, unknown>
    createdAt?: string
    rootMessageId?: string
    // Set when the finished message is disclosure-restricted: content is
    // withheld and the client must refetch through the gated endpoint.
    restricted?: true
  }
  'message.reaction': MessageReactionEvent
  // Live document composition (`kb_document_compose`). `stream.document.delta`
  // is EPHEMERAL — notify-only, never a `thread_stream_events` row — because a
  // per-provider-chunk durable insert is the write-amplification mistake
  // `stream.delta` already makes. Reconnecting clients repair from the
  // document-stream bootstrap route instead. The other five are durable and
  // replay, so a reconnect still learns a session started/ended.
  'stream.document.start': {
    runId: RunId
    sessionId: string
    threadId: ThreadId
    agentId: AgentId
    toolCallId: string
    // `edit` means the session already has content — the document being
    // changed — which the client must load before any delta makes sense.
    // `compose` starts from nothing, so it needs no fetch.
    mode: 'compose' | 'edit'
    // A restricted session is announced so clients can close their pending
    // state, but its title, target and text never enter the thread broadcast.
    restricted?: true
  }
  'stream.document.meta': {
    runId: RunId
    sessionId: string
    title?: string
    spaceId?: string
    spaceName?: string
    parentPageId?: string
    parentTitle?: string
  }
  // `offset` is the decoded-markdown offset (UTF-16 code units, the unit JS
  // strings count in) before this fragment; `seq` is a per-session counter
  // assigned at publish time so merges/splits cannot fabricate gaps.
  'stream.document.delta': {
    runId: RunId
    sessionId: string
    seq: number
    offset: number
    content: string
  }
  'stream.document.done':
    | { runId: RunId; sessionId: string; restricted: true }
    | {
        runId: RunId
        sessionId: string
        pageId: string
        versionNumber: number
        title: string
        spaceId: string
        spaceName?: string
        chars: number
        published: boolean
      }
  'stream.document.error': {
    runId: RunId
    sessionId: string
    reason: DocumentStreamErrorReason
    restricted?: true
  }
  'stream.document.target':
    | { restricted: true; runId: RunId; sessionId: string }
    | {
        runId: RunId
        sessionId: string
        spaceId: string
        spaceName?: string
        parentPageId?: string
        parentTitle?: string
      }
  // An edit begins: `removeLength` code units at `offset` are being replaced,
  // and the write cursor moves there. Sent before the replacement text streams,
  // so a viewer can move to the edit site before there is anything to show. A
  // freshly composed document is the degenerate case — one edit at offset 0
  // removing nothing.
  'stream.document.edit': {
    runId: RunId
    sessionId: string
    editIndex: number
    offset: number
    removeLength: number
  }
}

export const StreamStartEventSchema = z.object({
  agentId: AgentIdSchema,
  runId: RunIdSchema,
  threadId: ThreadIdSchema,
  // Resolved reply anchor: a root message id, or null for a top-level reply.
  rootMessageId: z.string().uuid().nullish(),
  // Who the run takes steers from mid-run (`Run.steeringRequesterUserId`).
  // Optional: a publisher from before it existed sends none.
  steeringRequesterUserId: z.string().uuid().nullish(),
})
export type StreamStartEvent = z.infer<typeof StreamStartEventSchema>
export const StreamDeltaEventSchema = z.object({
  replyStartedAt: z.string().datetime().optional(),
  runId: RunIdSchema,
  content: z.string(),
})
export type StreamDeltaEvent = z.infer<typeof StreamDeltaEventSchema>
export const StreamReasoningEventSchema = z.object({
  runId: RunIdSchema,
  content: z.string(),
  // Durable RunThinkingChunk id (stringified BigInt) for client-side dedupe.
  chunkId: NonEmptyStringSchema.optional(),
})
export type StreamReasoningEvent = z.infer<typeof StreamReasoningEventSchema>
const StreamToolLineEventSchema = z.object({
  runId: RunIdSchema,
  content: z.string(),
  chunkId: NonEmptyStringSchema.optional(),
})
// Older replicas accept the content-free tool update and ignore its extra
// fields. A malformed preview cannot fall back to an ordinary tool line.
export const StreamThinkingToolEventSchema = z.union([StreamCardPreviewEventSchema,
  StreamToolLineEventSchema.extend({ preview: z.never().optional(), cardId: z.never().optional() })])
export type StreamThinkingToolEvent = z.infer<typeof StreamThinkingToolEventSchema>
export const ThinkingStatusSchema = z.enum(['checking_completion', 'continuing'])
export type ThinkingStatus = z.infer<typeof ThinkingStatusSchema>
export const StreamThinkingStatusEventSchema = StreamToolLineEventSchema.extend({ content: ThinkingStatusSchema })
export type StreamThinkingStatusEvent = z.infer<typeof StreamThinkingStatusEventSchema>
// No `content` key on purpose: zod strips an undeclared one, so a publisher
// that handed over the text would still put nothing of it on the wire.
export const StreamThinkingMessageEventSchema = z.object({
  runId: RunIdSchema,
  chunkId: NonEmptyStringSchema,
  messageId: z.string().uuid().nullish(),
})
export type StreamThinkingMessageEvent = z.infer<typeof StreamThinkingMessageEventSchema>
export const StreamDoneEventSchema = z.object({
  metadata: z.record(z.unknown()).optional(),
  agentId: AgentIdSchema.optional(),
  content: z.string().optional(),
  createdAt: TimestampSchema.optional(),
  rootMessageId: z.string().uuid().optional(),
  runId: RunIdSchema,
  // The finished message draws on restricted sources, so its content is not on
  // this event. Clients must refetch through the gated list endpoint rather
  // than caching an empty body. Declared here because zod strips undeclared
  // keys: without it the marker never reached a client and the terminator
  // looked like an ordinary empty-content completion.
  restricted: z.literal(true).optional(),
  // Absent when the run answered with a reaction rather than a message.
  // `stream.done` is the run terminator either way: clients must always clear
  // the pending thinking bubble on it, and append a message row only when
  // `messageId` and `content` are both present.
  messageId: NonEmptyStringSchema.optional(),
})
export type StreamDoneEvent = z.infer<typeof StreamDoneEventSchema>
export const MessageReactionRecordSchema = z.object({
  id: NonEmptyStringSchema,
  messageId: NonEmptyStringSchema,
  agentId: NonEmptyStringSchema.nullish(),
  onBehalfOfUserId: z.string().uuid().nullish(),
  userId: z.string().uuid().nullish(),
  emoji: z.string(),
  createdAt: TimestampSchema,
})
export type MessageReactionRecord = z.infer<typeof MessageReactionRecordSchema>

export const MessageReactionEventSchema = z.object({
  threadId: ThreadIdSchema.optional(),
  messageId: NonEmptyStringSchema,
  agentId: AgentIdSchema.optional(),
  userId: z.string().uuid().optional(),
  onBehalfOfUserId: z.string().uuid().optional(),
  emoji: z.string(),
  // Older durable events have no mutation and require a fresh authorized read.
  mutation: z.object({
    operation: z.enum(['upsert', 'remove']),
    reaction: MessageReactionRecordSchema,
  }).optional(),
})
export type MessageReactionEvent = z.infer<typeof MessageReactionEventSchema>
const SessionIdSchema = z.string().uuid()

export const StreamDocumentStartEventSchema = z.object({
  agentId: AgentIdSchema,
  mode: z.enum(['compose', 'edit']).default('compose'),
  runId: RunIdSchema,
  sessionId: SessionIdSchema,
  threadId: ThreadIdSchema,
  toolCallId: NonEmptyStringSchema,
  restricted: z.literal(true).optional(),
})
export type StreamDocumentStartEvent = z.infer<typeof StreamDocumentStartEventSchema>

export const StreamDocumentMetaEventSchema = z.object({
  parentPageId: z.string().uuid().optional(),
  parentTitle: z.string().optional(),
  runId: RunIdSchema,
  sessionId: SessionIdSchema,
  spaceId: z.string().uuid().optional(),
  spaceName: z.string().optional(),
  title: z.string().optional(),
})
export type StreamDocumentMetaEvent = z.infer<typeof StreamDocumentMetaEventSchema>

export const StreamDocumentDeltaEventSchema = z.object({
  content: z.string(),
  offset: z.number().int().nonnegative(),
  runId: RunIdSchema,
  seq: z.number().int().nonnegative(),
  sessionId: SessionIdSchema,
})
export type StreamDocumentDeltaEvent = z.infer<typeof StreamDocumentDeltaEventSchema>

export const StreamDocumentDoneEventSchema = z.union([
  z.object({
    restricted: z.literal(true),
    runId: RunIdSchema,
    sessionId: SessionIdSchema,
  }),
  z.object({
    chars: z.number().int().nonnegative(),
    pageId: z.string().uuid(),
    published: z.boolean(),
    runId: RunIdSchema,
    sessionId: SessionIdSchema,
    spaceId: z.string().uuid(),
    spaceName: z.string().optional(),
    title: NonEmptyStringSchema,
    versionNumber: z.number().int().positive(),
  }),
])
export type StreamDocumentDoneEvent = z.infer<typeof StreamDocumentDoneEventSchema>

export const StreamDocumentErrorEventSchema = z.object({
  reason: DocumentStreamErrorReasonSchema,
  restricted: z.literal(true).optional(),
  runId: RunIdSchema,
  sessionId: SessionIdSchema,
})
export type StreamDocumentErrorEvent = z.infer<typeof StreamDocumentErrorEventSchema>

export const StreamDocumentTargetEventSchema = z.union([
  z.object({ restricted: z.literal(true), runId: RunIdSchema, sessionId: SessionIdSchema }),
  z.object({
    parentPageId: z.string().uuid().optional(),
    parentTitle: z.string().optional(),
    runId: RunIdSchema,
    sessionId: SessionIdSchema,
    spaceId: z.string().uuid(),
    spaceName: z.string().optional(),
  }),
])
export type StreamDocumentTargetEvent = z.infer<typeof StreamDocumentTargetEventSchema>

export const StreamDocumentEditEventSchema = z.object({
  editIndex: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  removeLength: z.number().int().nonnegative(),
  runId: RunIdSchema,
  sessionId: SessionIdSchema,
})
export type StreamDocumentEditEvent = z.infer<typeof StreamDocumentEditEventSchema>

export const SseEventNameSchema = z.enum([
  'stream.start',
  'stream.reasoning',
  'stream.thinking.tool',
  'stream.thinking.status',
  'stream.thinking.message',
  'stream.delta',
  'stream.done',
  'message.reaction',
  'stream.document.start',
  'stream.document.meta',
  'stream.document.delta',
  'stream.document.done',
  'stream.document.error',
  'stream.document.target',
  'stream.document.edit',
])

/**
 * Events published notify-only, with no durable `thread_stream_events` row.
 *
 * The hub must treat these specially: no SSE `id:` line (an absent sequence
 * would otherwise set the client's Last-Event-ID to the string "undefined"),
 * no `connection.lastSequence` assignment, and dropped rather than buffered
 * during connect-hydration — a hydrating client bootstraps over REST, which
 * covers the gap by construction.
 */
export const EPHEMERAL_SSE_EVENTS: ReadonlySet<SseEvent['event']> = new Set([
  'stream.document.delta',
])

export const SseEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('stream.start'),
    data: StreamStartEventSchema,
  }),
  z.object({
    event: z.literal('stream.reasoning'),
    data: StreamReasoningEventSchema,
  }),
  z.object({
    event: z.literal('stream.thinking.tool'),
    data: StreamThinkingToolEventSchema,
  }),
  z.object({
    event: z.literal('stream.thinking.status'),
    data: StreamThinkingStatusEventSchema,
  }),
  z.object({
    event: z.literal('stream.thinking.message'),
    data: StreamThinkingMessageEventSchema,
  }),
  z.object({
    event: z.literal('stream.delta'),
    data: StreamDeltaEventSchema,
  }),
  z.object({
    event: z.literal('stream.done'),
    data: StreamDoneEventSchema,
  }),
  z.object({
    event: z.literal('message.reaction'),
    data: MessageReactionEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.start'),
    data: StreamDocumentStartEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.meta'),
    data: StreamDocumentMetaEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.delta'),
    data: StreamDocumentDeltaEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.done'),
    data: StreamDocumentDoneEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.error'),
    data: StreamDocumentErrorEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.target'),
    data: StreamDocumentTargetEventSchema,
  }),
  z.object({
    event: z.literal('stream.document.edit'),
    data: StreamDocumentEditEventSchema,
  }),
])
export type SseEvent = z.infer<typeof SseEventSchema>
