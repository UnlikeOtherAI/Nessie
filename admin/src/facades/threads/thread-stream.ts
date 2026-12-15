import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { StreamCardPreviewEventSchema } from '@nessie/schemas'
import { applyCardPreview, reconcileCardPreviewFrames, type CardPreviewFrame } from './card-previews'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { readSseStream, type SseFrame } from '../../lib/sse'
import { threadKeys } from './keys'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useDocumentStreams, type DocumentFrameData, type DocumentStreamController } from './document-stream'
import type { DocumentStreamStore } from './document-stream-store'
import type { DocumentStreamEntry } from './document-stream-entries'
import { upsertNewestThreadMessage, type ThreadMessagePages } from './queries'
import {
  classifySseResponse, reportStreamFrameFault, runStreamConnectionLoop, type StreamAttemptOutcome,
} from './stream-retry'
import {
  appendThinkingEntry, compareChunkIds, reconcileThreadThinking,
    type PendingStreamMessage, type ThinkingEntry, type ThinkingEntryKind,
  type ThreadThinking,
} from './thinking'
import { applyThreadReaction } from './reaction-updates'

type StreamState = {
  // Documents an agent is writing into this thread. Structural state only —
  // the live text of a session is read through `documentStore` so a delta never
  // re-renders the feed (see `document-stream.ts`).
  documentSessions: DocumentStreamEntry[]
  documentStore: DocumentStreamStore
  pendingMessages: PendingStreamMessage[]
}

type StreamEventData = {
  agentId?: string
  // Durable `run_thinking_chunks` id on thought-process events, so a bootstrap
  // fetch and the live stream can overlap without duplicating a chunk.
  chunkId?: string
  content?: string
  createdAt?: string
  // The finished reply on `stream.done`; the chat message a run read on
  // `stream.thinking.message` (null for a thought steer).
  messageId?: string | null
  metadata?: Record<string, unknown>
  // Set on `stream.done` when the finished reply draws on restricted sources:
  // its content is withheld from the stream, so the client must refetch through
  // the gated list endpoint rather than cache the empty body.
  restricted?: boolean
  rootMessageId?: string | null
  runId: string
  // `stream.start`: the run's stored `Run.steeringRequesterUserId`.
  steeringRequesterUserId?: string | null
}

const THINKING_EVENT_KINDS: Record<string, ThinkingEntryKind> = {
  'stream.reasoning': 'reasoning',
  'stream.thinking.tool': 'tool',
  'stream.thinking.status': 'status',
}

const baseUrl = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') ?? ''

export const useThreadStream = (threadId?: string): StreamState => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  const [pendingMessages, setPendingMessages] = useState<StreamState['pendingMessages']>([])
  const documents = useDocumentStreams(threadId)
  // The connection effect must not re-run when the document controller's
  // callbacks change identity — a reconnect would cost the thread its stream.
  const documentsRef = useRef<DocumentStreamController>(documents)
  documentsRef.current = documents

  useEffect(() => {
    // Always reset on threadId/token change: without this, pending stream
    // entries from a previous channel leak into the next one when the user
    // navigates mid-replay.
    setPendingMessages([])

    if (!threadId || !token) {
      return
    }

    const context = readTeamContentContext()
    let cancelled = false
    let reactions = Promise.resolve()
    let lastEventId = ''
    let activeController: AbortController | null = null
    const retire = () => { cancelled = true; activeController?.abort() }
    context.signal.addEventListener('abort', retire, { once: true })
    // When each live run announced itself, so a bootstrap response that was
    // already in flight never discards a run that started after it was sent.
    const liveRunStartedAt = new Map<string, number>()
    // Runs whose `stream.done` this session has seen. A bootstrap response
    // captured while such a run was still live must not re-seed it — that is
    // the zombie-bubble race. Run ids are never reused, so this only grows by
    // one entry per finished run in the open channel.
    const finishedRunIds = new Set<string>()

    // `stream.*` is never replayed from the backlog, so a mid-run joiner (or a
    // reconnect that missed events) rebuilds its bubbles over REST instead.
    let lastPreviewSequence = '0'
    const cardSnapshotWatermarks = new Map<string, string>()
    let bootstrapFrames: Map<string, CardPreviewFrame> | undefined
    const bootstrapThinking = async (signal: AbortSignal) => {
      const requestedAt = Date.now()
      const frames = new Map<string, CardPreviewFrame>()
      bootstrapFrames = frames
      try {
        const response = await fetch(`${baseUrl}/api/v1/messaging/threads/${threadId}/thinking`, {
          headers: { authorization: `Bearer ${token}` },
          signal,
        })
        if (!response.ok || cancelled || !isCurrentTeamContent(context)) {
          return
        }

        const payload = (await response.json()) as { data?: ThreadThinking }
        if (signal.aborted || cancelled || !isCurrentTeamContent(context)) {
          return
        }

        const protectedRunIds = new Set(
          [...liveRunStartedAt.entries()]
            .filter(([, startedAt]) => startedAt >= requestedAt)
            .map(([runId]) => runId),
        )
        const runs = (payload.data?.runs ?? []).map((run) => {
          const snapshotId = run.cardPreviewWatermark ?? '0'
          const seen = cardSnapshotWatermarks.get(run.runId)
          // A new execution started while the old snapshot was in flight.
          if (seen && compareChunkIds(snapshotId, seen) < 0) return { ...run, cardPreviews: [] }
          cardSnapshotWatermarks.set(run.runId, snapshotId)
          return run
        })
        const watermarks = new Map(cardSnapshotWatermarks)
        const duringBootstrap = [...frames.values()]
        setPendingMessages((current) =>
          reconcileCardPreviewFrames(reconcileThreadThinking(
            current,
            runs,
            protectedRunIds,
            finishedRunIds,
          ), duringBootstrap, watermarks),
        )
      } catch {
        // Best effort: a failed bootstrap only costs a mid-run joiner its bubble.
      } finally {
        if (bootstrapFrames === frames) bootstrapFrames = undefined
      }
    }

    const handleFrame = (frame: SseFrame) => {
      if (cancelled || !isCurrentTeamContent(context)) {
        return
      }

      // Track Last-Event-ID for reconnection
      if (frame.id) {
        lastEventId = frame.id
      }

      if (!frame.event || !frame.data) {
        return
      }

      const data = JSON.parse(frame.data) as DocumentFrameData & StreamEventData

      if (frame.event.startsWith('stream.document.')) {
        documentsRef.current.handleDocumentFrame(frame.event, data)
        return
      }

      if (frame.event === 'stream.thinking.tool' && 'preview' in data) {
        const parsed = StreamCardPreviewEventSchema.safeParse(data)
        if (!parsed.success || finishedRunIds.has(parsed.data.runId)) return
        const watermark = cardSnapshotWatermarks.get(parsed.data.runId)
        if (frame.id && watermark && compareChunkIds(frame.id, watermark) <= 0) return
        if (frame.id) {
          if (compareChunkIds(frame.id, lastPreviewSequence) <= 0) return
          lastPreviewSequence = frame.id
          bootstrapFrames?.set(parsed.data.cardId, { event: parsed.data, id: frame.id })
        }
        setPendingMessages((current) => applyCardPreview(current, parsed.data))
        return
      }

      if (frame.event === 'stream.start') {
        const watermark = cardSnapshotWatermarks.get(data.runId)
        if (frame.id && watermark && compareChunkIds(frame.id, watermark) <= 0) return
        if (frame.id) cardSnapshotWatermarks.set(data.runId, frame.id)
        finishedRunIds.delete(data.runId)
        // A resumed attempt can reuse the run. Clear the previous execution's
        // card frames before this attempt's provider starts emitting.
        for (const [id, frame] of bootstrapFrames ?? []) {
          if (frame.event.runId === data.runId) bootstrapFrames?.delete(id)
        }
        liveRunStartedAt.set(data.runId, Date.now())
        setPendingMessages((current) =>
          current.some((message) => message.runId === data.runId)
            ? current.map((message) => message.runId === data.runId ? { ...message, cardPreviews: undefined } : message)
            : [
                ...current,
                {
                  agentId: data.agentId ?? '',
                  content: '',
                  // Absent/null anchors the reply at the top level of the
                  // channel; an id anchors it in that message's thread.
                  rootMessageId: data.rootMessageId ?? null,
                  runId: data.runId,
                  ...(data.steeringRequesterUserId !== undefined
                    ? { steeringRequesterUserId: data.steeringRequesterUserId }
                    : {}),
                  thinking: [],
                },
              ],
        )
        return
      }

      const appendThinking = (entry: ThinkingEntry) =>
        setPendingMessages((current) =>
          current.map((message) => {
            if (message.runId !== data.runId) {
              return message
            }
            const thinking = appendThinkingEntry(message.thinking, entry)
            return thinking === message.thinking ? message : { ...message, thinking }
          }),
        )

      // A message the run read arrives as its chunk and pointer only, never
      // the text, so the entry is a boundary with nothing to paint but the
      // fixed line; the dialog reads the words through the thought log.
      if (frame.event === 'stream.thinking.message') {
        appendThinking({ content: '', id: data.chunkId, kind: 'message', messageId: data.messageId ?? null })
        return
      }

      const thinkingKind = frame.event ? THINKING_EVENT_KINDS[frame.event] : undefined
      if (thinkingKind) {
        const content = data.content ?? ''
        if (!content) {
          return
        }
        appendThinking({ content, id: data.chunkId, kind: thinkingKind })
        return
      }

      if (frame.event === 'stream.delta') {
        setPendingMessages((current) =>
          current.map((message) =>
            message.runId === data.runId
              ? {
                  ...message,
                  content: `${message.content}${data.content ?? ''}`,
                }
              : message,
          ),
        )
        return
      }

      if (frame.event === 'stream.done') {
        // A restricted reply closes the stream content-free: the terminator
        // carries `restricted` and an empty `content`, because the thread SSE
        // connection has no viewer to filter per-recipient. Writing that empty
        // body into the cache would pin a blank message for an entitled reader
        // and never recover, so refetch through the gated list endpoint — which
        // returns the real content, or the withheld placeholder, per viewer.
        if (data.messageId && data.restricted) {
          void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
        } else if (data.messageId && data.content !== undefined) {
          const historyKey = data.rootMessageId
            ? threadKeys.repliesOf(threadId, data.rootMessageId)
            : threadKeys.messages(threadId)
          queryClient.setQueryData<ThreadMessagePages | undefined>(
            historyKey,
            (current) => {
              const finalMessage: ThreadMessageRecord = {
                agentId: data.agentId ?? null,
                content: data.content ?? '',
                ...(data.metadata ? { metadata: data.metadata } : {}),
                createdAt: data.createdAt ?? new Date().toISOString(),
                id: data.messageId ?? '',
                reactions: [],
                role: 'assistant',
                rootMessageId: data.rootMessageId ?? null,
                threadId,
              }
              return upsertNewestThreadMessage(current, finalMessage)
            },
          )
        }
        cardSnapshotWatermarks.delete(data.runId)
        liveRunStartedAt.delete(data.runId)
        finishedRunIds.add(data.runId)
        setPendingMessages((current) =>
          current.filter((message) => message.runId !== data.runId),
        )
        void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
        if (data.rootMessageId) {
          void queryClient.invalidateQueries({
            queryKey: threadKeys.repliesOf(threadId, data.rootMessageId),
          })
        }
        return
      }

      if (frame.event === 'message.reaction') {
        reactions = reactions.then(() => {
          if (!cancelled && isCurrentTeamContent(context)) {
            return applyThreadReaction(queryClient, threadId, data, () => !cancelled && isCurrentTeamContent(context))
          }
        }).catch((error: unknown) => {
          if (!cancelled && isCurrentTeamContent(context)) reportStreamFrameFault(error, 'thread')
        })
      }
    }

    // One connect-and-drain cycle. The loop around it decides whether to try
    // again; only 403/404 end it, so a 401 mid token rotation or a transient
    // 5xx no longer kills this thread's stream for the rest of the mount.
    const connectOnce = async (): Promise<StreamAttemptOutcome> => {
      const controller = new AbortController()
      activeController = controller

      try {
        const headers: Record<string, string> = {
          authorization: `Bearer ${token}`,
        }
        // Resume from last known event ID on reconnect
        if (lastEventId) {
          headers['Last-Event-ID'] = lastEventId
        }

        const response = await fetch(`${baseUrl}/api/v1/messaging/threads/${threadId}/stream`, {
          headers,
          signal: controller.signal,
        })

        const outcome = classifySseResponse(response, 'thread')
        if (outcome !== 'connected' || !response.body) {
          return outcome
        }

        if (lastEventId) {
          void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
          void queryClient.invalidateQueries({ queryKey: threadKeys.replies(threadId) })
        }
        void bootstrapThinking(controller.signal)
        // `stream.document.delta` is ephemeral and never replayed, so every
        // (re)connect reads the durable watermark before trusting live deltas.
        documentsRef.current.bootstrapDocuments()
        try {
          await readSseStream(response.body, (frame) => {
            try {
              handleFrame(frame)
            } catch (error) {
              if (!cancelled) reportStreamFrameFault(error, 'thread')
            }
          })
        } catch {
          // Dropped mid-stream. The response itself was a readable stream, so
          // this is still 'connected'; whether it earns a backoff reset
          // depends on how long the cycle lasted, which the loop times
          // (STREAM_HEALTHY_CONNECTION_MS).
        }
        return 'connected'
      } finally {
        controller.abort()
        if (!cancelled && isCurrentTeamContent(context)) {
          setPendingMessages((current) => current.map((run) => run.cardPreviews?.length
            ? { ...run, cardPreviews: undefined } : run))
        }
        if (activeController === controller) {
          activeController = null
        }
      }
    }

    void runStreamConnectionLoop({
      attempt: connectOnce,
      source: 'thread',
      isCancelled: () => cancelled || !isCurrentTeamContent(context),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })

    return () => {
      context.signal.removeEventListener('abort', retire)
      cancelled = true
      activeController?.abort()
    }
  }, [queryClient, threadId, token])

  return useMemo(
    () => ({
      documentSessions: documents.documentSessions,
      documentStore: documents.documentStore,
      pendingMessages,
    }),
    [documents.documentSessions, documents.documentStore, pendingMessages],
  )
}
