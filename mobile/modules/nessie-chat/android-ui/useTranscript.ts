import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import type { ChatSession } from './session'
import { type ChatRecord, mergeTranscript, record, records, string, transcriptPath } from './conversation-model'

type Transcript = { rows: ChatRecord[]; parent?: ChatRecord; cursor?: string; loaded: boolean }
type Run = { id: string; root: string; text: string }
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

export function useTranscript(api: ChatSession, threadId: string, rootId: string | undefined, focused: boolean,
  observe: boolean, markRead: boolean, fallback: string) {
  const [view, setView] = useState(emptyTranscript)
  const [runs, setRuns] = useState<Run[]>([])
  const [error, setError] = useState('')
  const [foreground, setForeground] = useState(AppState.currentState == null || AppState.currentState === 'active')
  const active = useRef(false)
  const latest = useRef(0)
  const eventId = useRef('')
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const earlierBusy = useRef(false)
  const readMarked = useRef(false)

  useEffect(() => {
    active.current = true
    const observer = AppState.addEventListener('change', state => setForeground(state === 'active'))
    return () => { active.current = false; observer.remove() }
  }, [])

  const refresh = useCallback(async (cursor?: string, signal?: AbortSignal) => {
    const request = cursor ? 0 : ++latest.current
    const route = `/api/threads/${threadId}/messages`
    const page = record(await api.page(transcriptPath(threadId, rootId, cursor)))
    const rows = records(page.data)
    const parentResult = rootId && !cursor ? record(await api.get(`${route}/${rootId}`)).message : undefined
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
    const surface = `/api/threads/${threadId}`
    const report = (cause: unknown) => { if (!signal.aborted) setError(describeError(cause, fallback)) }
    const boot = async () => {
      try {
        const rows = await refresh(undefined, signal)
        if (signal.aborted) return
        setError('')
        if (observe && markRead && !readMarked.current) {
          const sorted = mergeTranscript(rows, [])
          const lastReadMessageId = string(sorted.at(-1)?.id) || rootId
          const body = rootId ? { rootMessageId: rootId, lastReadMessageId } : {}
          await api.request(`${surface}/read`, 'POST', body)
          if (!signal.aborted) readMarked.current = true
        }
      } catch (cause) { report(cause) }
      if (!observe) return
      while (!signal.aborted) {
        try {
          const thinking = record(await api.get(`${surface}/thinking`))
          if (signal.aborted) return
          setRuns(records(thinking.runs).map(run => ({ id: string(run.runId), root: string(run.rootMessageId), text: '' })))
          await api.stream(threadId, eventId.current, (name, id, data) => {
            if (signal.aborted) return
            if (id) eventId.current = id
            const packet = record(data)
            const runId = string(packet.runId)
            if (name === 'stream.start' && runId) {
              const root = string(packet.rootMessageId)
              setRuns(current => [...current.filter(run => run.id !== runId), { id: runId, root, text: '' }])
            } else if (name === 'stream.delta' && runId) {
              setRuns(current => current.map(run => run.id === runId
                ? { ...run, text: run.text + string(packet.content) } : run))
            } else if (name === 'stream.done' || name === 'stream.error') {
              setRuns(current => current.filter(run => run.id !== runId))
            }
            if (name.startsWith('message.') || name === 'stream.done' || name === 'stream.error') {
              void refresh(undefined, signal).catch(report)
            }
          }, signal)
        } catch { /* Reconnect after the same bounded interval as the iPhone transcript. */ }
        await waitForChatRetry(signal)
        if (!signal.aborted) await refresh(undefined, signal).catch(report)
      }
    }
    void boot()
    return () => controller.abort()
  }, [api, fallback, focused, foreground, markRead, observe, refresh, rootId, threadId])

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
