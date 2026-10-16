import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getBaseUrl, type ThreadMessageRecord } from '../../lib/api-client'
import { readSseStream, type SseFrame } from '../../lib/sse'
import { threadKeys } from './keys'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useDocumentStreams, type DocumentFrameData, type DocumentStreamController } from './document-stream'
import type { DocumentStreamStore } from './document-stream-store'
import type { DocumentStreamEntry } from './document-stream-entries'
import { upsertNewestThreadMessage, type ThreadMessagePages } from './queries'
import { classifyStreamResponse, runStreamConnectionLoop, type StreamAttemptOutcome } from './stream-retry'
import {
  appendThinkingEntry, reconcileThreadThinking, type PendingStreamMessage, type ThinkingEntry, type ThinkingEntryKind,
  type ThreadThinking,
} from './thinking'
import { applyThreadReaction } from './reaction-updates'
import { createThreadGapRecovery } from './thread-gap-recovery'
import { hasCachedThreadMessage, refreshThreadMessage } from './message-updates'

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

const baseUrl = getBaseUrl()

export const useThreadStream = (threadId?: string): StreamState => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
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
    const bootstrapThinking = async (signal: AbortSignal) => {
      const requestedAt = Date.now()
      try {
        const response = await fetch(`${baseUrl}/api/threads/${threadId}/thinking`, {
          headers: { authorization: `Bearer ${token}` },
          signal,
        })
        if (!response.ok || cancelled || !isCurrentTeamContent(context)) {
          return
        }

        const payload = (await response.json()) as { data?: ThreadThinking }
        if (cancelled || !isCurrentTeamContent(context)) {
          return
        }

        const protectedRunIds = new Set(
          [...liveRunStartedAt.entries()]
            .filter(([, startedAt]) => startedAt >= requestedAt)
            .map(([runId]) => runId),
        )
        setPendingMessages((current) =>
          reconcileThreadThinking(
            current,
            payload.data?.runs ?? [],
            protectedRunIds,
            finishedRunIds,
          ),
        )
      } catch {
        // Best effort: a failed bootstrap only costs a mid-run joiner its bubble.
      }
    }

    const recoverGap = createThreadGapRecovery({
      isCurrent: () => !cancelled && isCurrentTeamContent(context),
      queryClient,
      refreshDocuments: () => documentsRef.current.bootstrapDocuments(),
      refreshThinking: () => activeController ? bootstrapThinking(activeController.signal) : Promise.resolve(),
      threadId,
    })
    const handleFrame = (frame: SseFrame) => {
      if (cancelled || !isCurrentTeamContent(context)) {
        return
      }
      if (recoverGap(frame)) return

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

      if (frame.event === 'stream.start') {
        liveRunStartedAt.set(data.runId, Date.now())
        setPendingMessages((current) =>
          current.some((message) => message.runId === data.runId)
            ? current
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
        let refresh: Promise<void> | undefined
        // A restricted reply closes the stream content-free: the terminator
        // carries `restricted` and an empty `content`, because the thread SSE
        // connection has no viewer to filter per-recipient. Writing that empty
        // body into the cache would pin a blank message for an entitled reader
        // and never recover, so refetch through the gated list endpoint — which
        // returns the real content, or the withheld placeholder, per viewer.
        if (data.messageId && hasCachedThreadMessage(queryClient, threadId, data.messageId)) {
          // Watch completions can update an older row. Read it in place through
          // the current-record owner; a completion is not a new-feed insertion.
          refresh = refreshThreadMessage(queryClient, apiClient, threadId, data.messageId,
            () => !cancelled && isCurrentTeamContent(context))
        } else if (data.messageId && !data.restricted && data.content !== undefined) {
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
        liveRunStartedAt.delete(data.runId)
        finishedRunIds.add(data.runId)
        setPendingMessages((current) =>
          current.filter((message) => message.runId !== data.runId),
        )
        const reconcile = () => {
          if (cancelled || !isCurrentTeamContent(context)) return
          // Silent metadata writers still require full scoped reconciliation.
          // Run it after the target read so that read cannot cancel this safety net.
          void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
          if (data.rootMessageId) {
            void queryClient.invalidateQueries({ queryKey: threadKeys.repliesOf(threadId, data.rootMessageId) })
          }
        }
        if (refresh) void refresh.then(reconcile, reconcile)
        else reconcile()
        return
      }

      if (frame.event === 'message.reaction') {
        reactions = reactions.then(() => {
          if (!cancelled && isCurrentTeamContent(context)) {
            return applyThreadReaction(queryClient, threadId, data, () => !cancelled && isCurrentTeamContent(context))
          }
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

        const response = await fetch(`${baseUrl}/api/threads/${threadId}/stream`, {
          headers,
          signal: controller.signal,
        })

        const outcome = classifyStreamResponse(response)
        if (outcome !== 'connected' || !response.body) {
          return outcome
        }

        void bootstrapThinking(controller.signal)
        // `stream.document.delta` is ephemeral and never replayed, so every
        // (re)connect reads the durable watermark before trusting live deltas.
        documentsRef.current.bootstrapDocuments()
        try {
          await readSseStream(response.body, handleFrame)
        } catch {
          // Dropped mid-stream. The response itself was a readable stream, so
          // this is still 'connected'; whether it earns a backoff reset
          // depends on how long the cycle lasted, which the loop times
          // (STREAM_HEALTHY_CONNECTION_MS).
        }
        return 'connected'
      } finally {
        if (activeController === controller) {
          activeController = null
        }
      }
    }

    void runStreamConnectionLoop({
      attempt: connectOnce,
      isCancelled: () => cancelled || !isCurrentTeamContent(context),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    })

    return () => {
      context.signal.removeEventListener('abort', retire)
      cancelled = true
      activeController?.abort()
    }
  }, [apiClient, queryClient, threadId, token])

  return useMemo(
    () => ({
      documentSessions: documents.documentSessions,
      documentStore: documents.documentStore,
      pendingMessages,
    }),
    [documents.documentSessions, documents.documentStore, pendingMessages],
  )
}
