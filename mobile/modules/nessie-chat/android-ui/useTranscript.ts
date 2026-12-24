import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import type { ChatSession } from './session'
import type { ConversationActivity } from './conversation-activity'
import {
  type ChatRecord, mergeTranscript, record, records, refreshesNativeTranscript, startChatRun, string, transcriptPath,
} from './conversation-model'

type Transcript = { rows: ChatRecord[]; parent?: ChatRecord; cursor?: string; loaded: boolean }
export type ThoughtEntry = { id: string; kind: string; content: string }
type Run = {
  id: string; root: string; text: string; agentId?: string; thoughts: ThoughtEntry[]
  requester: string; replyStartedAt?: string
}

function appendThought(list: ThoughtEntry[], packet: ChatRecord, kind: string): ThoughtEntry[] {
  const id = string(packet.chunkId) || string(packet.id)
  const content = string(packet.content)
  if (kind !== 'message' && !content) return list
  const entry: ThoughtEntry = { id, kind, content }
  if (id) {
    const existing = list.findIndex(item => item.id === id)
    if (existing >= 0) {
      if (kind === 'tool') {
        const updated = [...list]
        updated[existing] = entry
        return updated
      }
      return list
    }
  }
  const next = [...list, entry]
  return next.length > 60 ? next.slice(next.length - 60) : next
}
const emptyTranscript: Transcript = { rows: [], loaded: false }

export const describeError = (cause: unknown, fallback: string) =>
  cause instanceof Error && cause.message ? cause.message : fallback

export function waitForChatRetry(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return }
    const ready = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', ready)
      resolve()
    }
    const timer = setTimeout(ready, 1500)
    signal.addEventListener('abort', ready, { once: true })
  })
}

export function useTranscript(api: ChatSession, channelId: string, threadId: string, rootId: string | undefined,
  focused: boolean, observe: boolean, markRead: boolean, fallback: string, onActivity?: ConversationActivity) {
  const [view, setView] = useState(emptyTranscript)
  const [runs, setRuns] = useState<Run[]>([])
  const [error, setError] = useState('')
  const [foreground, setForeground] = useState(AppState.currentState == null || AppState.currentState === 'active')
  const active = useRef(false)
  const latest = useRef(0)
  const eventId = useRef('')
  const channelEventId = useRef('')
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const earlierBusy = useRef(false)
  const lastAcknowledgedMessage = useRef<string | undefined>(undefined)

  useEffect(() => {
    active.current = true
    const observer = AppState.addEventListener('change', state => setForeground(state === 'active'))
    return () => { active.current = false; observer.remove() }
  }, [])

  const refresh = useCallback(async (cursor?: string, signal?: AbortSignal) => {
    const request = cursor ? 0 : ++latest.current
    const route = `/api/v1/messaging/threads/${threadId}/messages`
    const readOpts = cursor ? undefined : { cacheMode: 'force-network' as const }
    const page = record(await api.page(transcriptPath(threadId, rootId, cursor), 'GET', undefined, readOpts))
    const rows = records(page.data)
    const parentResult = rootId && !cursor ? record(await api.get(`${route}/${rootId}`, readOpts)).message : undefined
    const parent = parentResult ? record(parentResult) : undefined
    if (!active.current || signal?.aborted || (!cursor && request !== latest.current)) return rows
    const meta = record(page.meta)
    const nextCursor = meta.hasMore === true ? string(meta.nextCursor) || undefined : undefined
    setView(current => {
      const merged = mergeTranscript(rows, current.rows, Boolean(cursor))
      return {
        rows: merged,
        parent: cursor ? current.parent : parent,
        cursor: cursor || merged.length <= rows.length ? nextCursor : current.cursor,
        loaded: true,
      }
    })
    return rows
  }, [api, rootId, threadId])

  const replaceMessage = (value: unknown) => {
    const message = record(value)
    const id = string(message.id)
    if (!active.current || !id || message.threadId !== threadId) return
    setView(current => ({
      ...current, rows: current.rows.map(row => row.id === id ? message : row),
      parent: current.parent?.id === id ? message : current.parent,
    }))
  }

  useEffect(() => {
    if (!focused || !foreground) return
    const controller = new AbortController()
    const { signal } = controller
    const surface = `/api/v1/messaging/threads/${threadId}`
    const report = (cause: unknown) => {
      if (signal.aborted) return
      const status = cause && typeof cause === 'object' && 'status' in cause ? Number((cause as { status?: unknown }).status) : 0
      if (status === 403 || status === 404 || status === 410) {
        setView({ rows: [], parent: undefined, cursor: undefined, loaded: true })
      }
      setError(describeError(cause, fallback))
    }
    const refreshAndAcknowledge = async () => {
      const rows = await refresh(undefined, signal)
      if (signal.aborted) return
      const latest = mergeTranscript(rows.filter(row => row.requiresConfirmation !== true), []).at(-1)
      const lastReadMessageId = string(latest?.id) || rootId
      if (observe && markRead && lastReadMessageId && lastReadMessageId !== lastAcknowledgedMessage.current) {
        const body = rootId ? { rootMessageId: rootId, lastReadMessageId } : {}
        await api.request(`${surface}/read`, 'POST', body)
        if (!signal.aborted) lastAcknowledgedMessage.current = lastReadMessageId
      }
      if (!signal.aborted) setError('')
    }
    let refreshing = false, needsRefresh = false
    const queueRefresh = async () => {
      needsRefresh = true
      if (refreshing) return
      refreshing = true
      try {
        while (needsRefresh && !signal.aborted) {
          needsRefresh = false
          await refreshAndAcknowledge().catch(report)
        }
      } finally { refreshing = false }
    }
    const observeChannel = async () => {
      while (!signal.aborted) {
        try {
          await api.channelEvents(channelEventId.current, (name, id, envelope) => {
            if (signal.aborted) return
            if (id) channelEventId.current = id
            onActivity?.(name, envelope)
            if (refreshesNativeTranscript(name, envelope, channelId, threadId)) void queueRefresh()
          }, signal)
        } catch { /* Reconnect while the granted conversation is visible. */ }
        await waitForChatRetry(signal)
      }
    }
    const boot = async () => {
      await queueRefresh()
      if (!observe) return
      while (!signal.aborted) {
        try {
          const thinking = record(await api.get(`${surface}/thinking`))
          if (signal.aborted) return
          setRuns(current => records(thinking.runs).map(run => ({
            requester: string(run.steeringRequesterUserId),
            id: string(run.runId),
            root: string(run.rootMessageId),
            text: current.find(item => item.id === run.runId)?.text ?? '',
            replyStartedAt: current.find(item => item.id === run.runId)?.replyStartedAt,
            agentId: string(run.agentId) || undefined,
            thoughts: records(run.entries).map(entry => ({
              id: string(entry.id),
              kind: string(entry.kind) || 'reasoning',
              content: string(entry.content),
            })),
          })).reduce<Run[]>(startChatRun, []))
          await api.stream(threadId, eventId.current, (name, id, data) => {
            if (signal.aborted) return
            if (id) eventId.current = id
            const packet = record(data)
            const runId = string(packet.runId)
            if (name === 'stream.start' && runId) {
              const root = string(packet.rootMessageId)
              const agentId = string(packet.agentId) || undefined
              setRuns(current => startChatRun<Run>(current, {
                id: runId, root, text: '', agentId, thoughts: [], requester: string(packet.steeringRequesterUserId),
              }))
            } else if (name === 'stream.delta' && runId) {
              setRuns(current => current.map(run => run.id === runId
                ? { ...run, text: run.text + string(packet.content),
                  replyStartedAt: run.replyStartedAt || string(packet.replyStartedAt) } : run))
            } else if (name === 'stream.reasoning' && runId) {
              setRuns(current => current.map(run => run.id === runId
                ? { ...run, thoughts: appendThought(run.thoughts, packet, 'reasoning') } : run))
            } else if (name === 'stream.thinking.status' && runId) {
              setRuns(current => current.map(run => run.id === runId
                ? { ...run, thoughts: appendThought(run.thoughts, packet, 'status') } : run))
            } else if (name === 'stream.thinking.message' && runId) {
              setRuns(current => current.map(run => run.id === runId
                ? { ...run, thoughts: appendThought(run.thoughts, packet, 'message') } : run))
            } else if (name === 'stream.thinking.tool' && runId && packet.preview == null) {
              setRuns(current => current.map(run => run.id === runId
                ? { ...run, thoughts: appendThought(run.thoughts, packet, 'tool') } : run))
            } else if (name === 'stream.done' || name === 'stream.error') {
              setRuns(current => current.filter(run => run.id !== runId))
            }
            if (name.startsWith('message.') || name === 'stream.done' || name === 'stream.error') {
              onActivity?.(name, { data: { channelId, threadId } })
              void queueRefresh()
            }
          }, signal)
        } catch { /* Reconnect after the same bounded interval as the iPhone transcript. */ }
        await waitForChatRetry(signal)
        if (!signal.aborted) await queueRefresh()
      }
    }
    void boot()
    if (observe) void observeChannel()
    return () => controller.abort()
  }, [api, channelId, fallback, focused, foreground, markRead, observe, onActivity, refresh, rootId, threadId])

  const loadEarlier = async () => {
    if (!view.cursor || earlierBusy.current) return
    earlierBusy.current = true
    setLoadingEarlier(true)
    try { await refresh(view.cursor) }
    catch (cause) { if (active.current) setError(describeError(cause, fallback)) }
    finally {
      earlierBusy.current = false
      if (active.current) setLoadingEarlier(false)
    }
  }
  return { ...view, runs, error, setError, refresh, loadEarlier, loadingEarlier, replaceMessage }
}
