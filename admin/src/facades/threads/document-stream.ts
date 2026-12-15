// Live document composition and editing, client side: the `stream.document.*`
// frames folded into per-session entries, repaired from the bootstrap route
// whenever a hole appears, and published to React in two lanes.
//
// The two lanes are the whole point. Structural changes (a session started,
// was retargeted, saved, failed) go through React state — they are rare. The
// text does not: a `setState` per provider chunk would re-render the channel
// feed for every few tokens. Compose deltas and authorized edit snapshots mutate a store the frame
// handler owns. Only the components painting the document subscribe to it,
// each committing at most once per animation frame — see
// `document-stream-store.ts`. Edit frames request a coalesced snapshot read
// because its opaque watermark cannot safely order a splice.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type {
  DocumentStreamDetailResponse,
  DocumentStreamListResponse,
} from '@nessie/schemas'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import {
  applyDocumentDelta,
  applyDocumentEdit,
  applyDocumentSummary,
  createDocumentStreamEntry,
  mergeBootstrap,
  reconcileDocumentSessions,
  type DocumentDelta,
  type DocumentEdit,
  type DocumentFrame,
  type DocumentStreamEntry,
} from './document-stream-entries'
import type { DocumentStreamStore } from './document-stream-store'

export type DocumentStreamController = {
  bootstrapDocuments: () => void
  documentSessions: DocumentStreamEntry[]
  documentStore: DocumentStreamStore
  handleDocumentFrame: (event: string, data: DocumentFrameData) => void
}

// The union of the frames' payloads, read defensively: this is wire data.
export type DocumentFrameData = {
  chars?: number
  content?: string
  editIndex?: number
  /** `edit` sessions open on an existing document that must be loaded first. */
  mode?: 'compose' | 'edit'
  offset?: number
  removeLength?: number
  pageId?: string
  parentPageId?: string
  parentTitle?: string
  published?: boolean
  reason?: string
  restricted?: true
  runId?: string
  seq?: number
  sessionId?: string
  spaceId?: string
  spaceName?: string
  title?: string
  versionNumber?: number
}

// A repair is bounded: the durable lane trails the live one by ≲250 ms, so a
// handful of attempts always closes the gap. Giving up leaves the entry flagged
// and the next reconnect tries again.
const MAX_DETAIL_ATTEMPTS = 5
const DETAIL_RETRY_MS = 250

const errorStatus = (reason: string | undefined): DocumentStreamEntry['status'] =>
  reason === 'cancelled' ? 'cancelled' : reason === 'superseded' ? 'superseded' : 'failed'

/**
 * Owns every document session of one thread. Returned to `useThreadStream`,
 * which feeds it the SSE frames it already receives — there is exactly one SSE
 * connection per thread and this does not open a second one.
 */
export const useDocumentStreams = (threadId?: string): DocumentStreamController => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const [documentSessions, setDocumentSessions] = useState<DocumentStreamEntry[]>([])

  const entriesRef = useRef(new Map<string, DocumentStreamEntry>())
  const listenersRef = useRef(new Map<string, Set<() => void>>())
  const bufferedRef = useRef(new Map<string, DocumentFrame[]>())
  const detailAttemptsRef = useRef(new Map<string, number>())
  const pendingDetailRef = useRef(new Set<string>())
  const refreshAfterDetailRef = useRef(new Set<string>())
  const startedAtRef = useRef(new Map<string, number>())
  // Edit sessions persist a whole-document snapshot rather than an append log,
  // which changes what a bootstrap may do with buffered frames.
  const snapshotSessionsRef = useRef(new Set<string>())
  const threadScope = useMemo(() => ({ active: false, threadId }), [threadId])
  // Pending `requestDetail` retries, keyed by session, cancelled on thread switch.
  const retryTimersRef = useRef(new Map<string, number>())

  const notify = useCallback((sessionId: string) => {
    for (const listener of listenersRef.current.get(sessionId) ?? []) {
      listener()
    }
  }, [])

  // Republish the structural view. Deltas deliberately never call this.
  const publish = useCallback(() => {
    setDocumentSessions([...entriesRef.current.values()])
  }, [])

  const setEntry = useCallback(
    (entry: DocumentStreamEntry, structural: boolean) => {
      entriesRef.current.set(entry.sessionId, entry)
      notify(entry.sessionId)
      if (structural) {
        publish()
      }
    },
    [notify, publish],
  )

  const bufferFrame = useCallback((sessionId: string, frame: DocumentFrame) => {
    const buffered = bufferedRef.current.get(sessionId)
    if (buffered) {
      buffered.push(frame)
      return
    }
    bufferedRef.current.set(sessionId, [frame])
  }, [])

  const fetchDetail = useCallback(
    (sessionId: string) =>
      queryClient.fetchQuery({
        queryKey: threadKeys.documentStream(threadId, sessionId),
        queryFn: () =>
          apiClient.get<DocumentStreamDetailResponse>(
            `/api/v1/messaging/threads/${threadId}/document-streams/${sessionId}`,
          ),
        staleTime: 0,
      }),
    [apiClient, queryClient, threadId],
  )

  /**
   * Repair one session from its durable watermark. Deltas that arrive while
   * this is in flight are buffered, then merged on the offset watermark; a
   * watermark still behind them means the durable lane has not caught up yet,
   * so it is read again rather than applied across the hole.
   */
  const requestDetail = useCallback(
    (sessionId: string) => {
      if (!threadScope.active || !threadId || pendingDetailRef.current.has(sessionId)) {
        return
      }
      const retry = retryTimersRef.current.get(sessionId)
      if (retry !== undefined) window.clearTimeout(retry)
      retryTimersRef.current.delete(sessionId)
      const attempts = detailAttemptsRef.current.get(sessionId) ?? 0
      if (attempts >= MAX_DETAIL_ATTEMPTS) {
        return
      }
      detailAttemptsRef.current.set(sessionId, attempts + 1)
      pendingDetailRef.current.add(sessionId)

      void fetchDetail(sessionId)
        .then((detail) => {
          if (!threadScope.active) {
            return
          }
          const current = entriesRef.current.get(sessionId)
          const base = current
            ? applyDocumentSummary(current, detail.session)
            : applyDocumentSummary(
                createDocumentStreamEntry({
                  runId: detail.session.runId,
                  sessionId,
                  startedAt: detail.session.startedAt,
                }),
                detail.session,
              )
          const buffered = bufferedRef.current.get(sessionId) ?? []
          bufferedRef.current.delete(sessionId)
          const snapshot = snapshotSessionsRef.current.has(sessionId) || detail.session.status === 'saved'
          const merged = mergeBootstrap(
            base,
            { lastSeq: detail.lastSeq, markdown: detail.markdown, offset: detail.offset },
            buffered,
            { snapshot },
          )
          if (merged.needsRefetch) {
            if (!snapshot) bufferedRef.current.set(sessionId, buffered)
          }
          if (!merged.needsRefetch || snapshot) {
            detailAttemptsRef.current.set(sessionId, 0)
          }
          setEntry(merged.entry, true)
          if (merged.needsRefetch) {
            retryTimersRef.current.set(sessionId, window.setTimeout(() => {
              if (!threadScope.active) return
              retryTimersRef.current.delete(sessionId)
              requestDetail(sessionId)
            }, DETAIL_RETRY_MS))
          }
        })
        .catch(() => {
          // A session the viewer cannot read (or that never existed) is not a
          // session: drop it rather than leaving a stuck popup behind.
          if (!threadScope.active) {
            return
          }
          entriesRef.current.delete(sessionId)
          bufferedRef.current.delete(sessionId)
          publish()
        })
        .finally(() => {
          if (!threadScope.active) return
          pendingDetailRef.current.delete(sessionId)
          if (refreshAfterDetailRef.current.delete(sessionId)) {
            detailAttemptsRef.current.delete(sessionId)
            requestDetail(sessionId)
          }
        })
    },
    [fetchDetail, publish, setEntry, threadId, threadScope],
  )

  /**
   * One path for both text frames: a session that is mid-repair buffers, a hole
   * buffers and asks for a repair. Compose frames merge straight in when
   * ordered; opaque edit snapshots always request a coalesced authorized read.
   */
  const applyFrame = useCallback(
    (sessionId: string, frame: DocumentFrame) => {
      const current = entriesRef.current.get(sessionId)
      // A REST snapshot carries no live seq: even a later frame may already be included.
      if (snapshotSessionsRef.current.has(sessionId)) {
        bufferFrame(sessionId, frame)
        if (!pendingDetailRef.current.has(sessionId) && !retryTimersRef.current.has(sessionId)) {
          retryTimersRef.current.set(sessionId, window.setTimeout(() => {
            if (!threadScope.active) return
            retryTimersRef.current.delete(sessionId)
            requestDetail(sessionId)
          }, DETAIL_RETRY_MS))
        }
        return
      }
      if (!current || pendingDetailRef.current.has(sessionId)) {
        bufferFrame(sessionId, frame)
        requestDetail(sessionId)
        return
      }

      const application =
        frame.kind === 'delta'
          ? applyDocumentDelta(current, frame.delta)
          : applyDocumentEdit(current, frame.edit)

      if (application.outcome === 'duplicate') {
        return
      }
      if (application.outcome === 'gap') {
        bufferFrame(sessionId, frame)
        setEntry(application.entry, false)
        requestDetail(sessionId)
        return
      }
      setEntry(application.entry, false)
    },
    [bufferFrame, requestDetail, setEntry, threadScope],
  )

  const applyDelta = useCallback(
    (sessionId: string, delta: DocumentDelta) => applyFrame(sessionId, { delta, kind: 'delta' }),
    [applyFrame],
  )

  const applyEdit = useCallback(
    (sessionId: string, edit: DocumentEdit) => applyFrame(sessionId, { edit, kind: 'edit' }),
    [applyFrame],
  )

  const handleDocumentFrame = useCallback(
    (event: string, data: DocumentFrameData) => {
      if (!threadScope.active) return
      const sessionId = data.sessionId
      if (!sessionId) {
        return
      }
      if (event === 'stream.document.start') {
        startedAtRef.current.set(sessionId, Date.now())
        if (data.mode === 'edit') {
          snapshotSessionsRef.current.add(sessionId)
        }
      }
      if (event === 'stream.document.done' || event === 'stream.document.error') {
        snapshotSessionsRef.current.add(sessionId)
        detailAttemptsRef.current.delete(sessionId)
        if (pendingDetailRef.current.has(sessionId)) refreshAfterDetailRef.current.add(sessionId)
      }
      if (data.restricted) {
        snapshotSessionsRef.current.add(sessionId)
        // This frame is thread-wide because the live lane cannot filter by
        // viewer. Resolve the session through the viewer-authorized REST route:
        // entitled readers receive the durable document and a 404 drops it.
        requestDetail(sessionId)
        return
      }
      const current = entriesRef.current.get(sessionId)

      if (event === 'stream.document.start') {
        if (!current) {
          setEntry(
            createDocumentStreamEntry({ runId: data.runId ?? '', sessionId }),
            true,
          )
        }
        // An edit session opens on a document that already exists, and every
        // offset in the deltas that follow is relative to it. Compose starts
        // from nothing and needs no fetch.
        if (data.mode === 'edit') {
          requestDetail(sessionId)
        }
        return
      }

      if (event === 'stream.document.delta') {
        applyDelta(sessionId, {
          content: data.content ?? '',
          offset: data.offset ?? 0,
          seq: data.seq ?? 0,
        })
        return
      }

      // An edit begins: a span is being replaced, so the cursor jumps to it.
      if (event === 'stream.document.edit') {
        snapshotSessionsRef.current.add(sessionId)
        applyEdit(sessionId, {
          editIndex: data.editIndex ?? 0,
          offset: data.offset ?? 0,
          removeLength: data.removeLength ?? 0,
        })
        return
      }

      if (event === 'stream.document.meta' || event === 'stream.document.target') {
        // A `meta`/`target` frame for an unknown session means its `start` was
        // missed; the bootstrap owns that case.
        if (!current) {
          requestDetail(sessionId)
          return
        }
        // A retarget states the whole location — a document moved to a space
        // root carries no parent, and keeping the previous folder would show a
        // path the save will not use. `meta` only fills in what it parsed.
        const retargeted = event === 'stream.document.target'
        setEntry(
          {
            ...current,
            target: {
              parentPageId:
                data.parentPageId ?? (retargeted ? null : current.target.parentPageId),
              parentTitle:
                data.parentTitle ?? (retargeted ? null : current.target.parentTitle),
              spaceId: data.spaceId ?? current.target.spaceId,
              spaceName: data.spaceName ?? (retargeted ? null : current.target.spaceName),
            },
            title: data.title ?? current.title,
          },
          true,
        )
        return
      }

      if (event === 'stream.document.done') {
        // Saved is shown only with the final authorized bytes, never stale local splice text.
        requestDetail(sessionId)
        return
      }

      if (event === 'stream.document.error') {
        const base =
          current ?? createDocumentStreamEntry({ runId: data.runId ?? '', sessionId })
        setEntry(
          {
            ...base,
            errorReason:
              (data.reason as DocumentStreamEntry['errorReason']) ?? 'run_failed',
            status: errorStatus(data.reason),
          },
          true,
        )
      }
    },
    [applyDelta, applyEdit, requestDetail, setEntry, threadScope],
  )

  /**
   * Seed or repair from REST. `stream.document.delta` is ephemeral and never
   * replayed, so a fresh connect (and every reconnect) reads the durable list
   * and then each session's watermark. A session that announced itself after
   * this request went out is protected from the zombie guard, exactly as the
   * thinking bootstrap protects a just-started run.
   */
  const bootstrapDocuments = useCallback(() => {
    if (!threadScope.active || !threadId) {
      return
    }
    const requestedAt = Date.now()
    void queryClient
      .fetchQuery({
        queryKey: threadKeys.documentStreams(threadId),
        queryFn: () =>
          apiClient.get<DocumentStreamListResponse>(
            `/api/v1/messaging/threads/${threadId}/document-streams?active=1`,
          ),
        staleTime: 0,
      })
      .then((response) => {
        if (!threadScope.active) {
          return
        }
        const protectedSessionIds = new Set(
          [...startedAtRef.current.entries()]
            .filter(([, startedAt]) => startedAt >= requestedAt)
            .map(([sessionId]) => sessionId),
        )
        const reconciliation = reconcileDocumentSessions(
          [...entriesRef.current.values()],
          response.sessions,
          protectedSessionIds,
        )
        entriesRef.current = new Map(
          reconciliation.sessions.map((session) => [session.sessionId, session]),
        )
        publish()
        for (const sessionId of reconciliation.detailSessionIds) {
          detailAttemptsRef.current.set(sessionId, 0)
          requestDetail(sessionId)
        }
      })
      .catch(() => {
        // Best effort: a failed bootstrap only costs a late joiner its popup
        // until the next reconnect.
      })
  }, [apiClient, publish, queryClient, requestDetail, threadId, threadScope])

  // Opening another thread starts from nothing — a session belongs to the
  // conversation it was written in.
  useEffect(() => {
    threadScope.active = true
    entriesRef.current = new Map()
    listenersRef.current = new Map()
    bufferedRef.current = new Map()
    detailAttemptsRef.current = new Map()
    pendingDetailRef.current = new Set()
    refreshAfterDetailRef.current = new Set()
    startedAtRef.current = new Map()
    snapshotSessionsRef.current = new Set()
    retryTimersRef.current = new Map()
    setDocumentSessions([])
    return () => {
      threadScope.active = false
      for (const timer of retryTimersRef.current.values()) window.clearTimeout(timer)
    }
  }, [threadScope])

  const documentStore = useMemo<DocumentStreamStore>(
    () => ({
      read: (sessionId) => entriesRef.current.get(sessionId),
      subscribe: (sessionId, listener) => {
        const listeners = listenersRef.current.get(sessionId) ?? new Set<() => void>()
        listeners.add(listener)
        listenersRef.current.set(sessionId, listeners)
        return () => {
          listeners.delete(listener)
        }
      },
    }),
    [],
  )

  return { bootstrapDocuments, documentSessions, documentStore, handleDocumentFrame }
}

export { useRetargetDocumentStream, type RetargetDocumentInput } from './document-stream-retarget'
