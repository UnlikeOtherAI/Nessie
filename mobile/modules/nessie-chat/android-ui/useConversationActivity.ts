import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { definitiveChatRefusal } from './chat-http-error'
import { conversationMatches } from './agent-conversations'
import { refreshesConversations } from './conversation-activity'
import { record, type ChatRecord } from './conversation-model'
import { useChatForeground } from './foreground'
import type { ChatSession } from './session'
import { waitForChatRetry } from './useTranscript'

function watchApp(notify: () => void) {
  const listener = AppState.addEventListener('change', notify)
  return () => listener.remove()
}

const isActive = () => AppState.currentState == null || AppState.currentState === 'active'

export function useConversationActivity(api: ChatSession, channel: string, agent: string, transcript: boolean) {
  const visible = useChatForeground()
  const foreground = useSyncExternalStore(watchApp, isActive)
  const active = visible && foreground && Boolean(agent)
  const cursor = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [revision, setRevision] = useState(0)
  const receive = useCallback((name: string, envelope: unknown) => {
    if (!active || timer.current !== undefined || !refreshesConversations(name, envelope, channel, agent)) return
    timer.current = setTimeout(() => {
      timer.current = undefined
      setRevision(value => value + 1)
    }, 150)
  }, [active, channel, agent])
  useEffect(() => () => {
    clearTimeout(timer.current)
    timer.current = undefined
  }, [receive])

  useEffect(() => {
    // A transcript already has this stream. It forwards the same envelopes to receive.
    if (!active || transcript) return
    const controller = new AbortController()
    const { signal } = controller
    const listen = async () => {
      while (!signal.aborted) {
        try {
          await api.channelEvents(cursor.current, (name, id, envelope) => {
            if (signal.aborted) return
            if (id) cursor.current = id
            receive(name, envelope)
          }, signal)
        } catch { /* A new connection refreshes through any gap. */ }
        await waitForChatRetry(signal)
      }
    }
    void listen()
    return () => controller.abort()
  }, [active, api, receive, transcript])
  return { active, revision, receive }
}

/** The server decides what the viewer can read. Never use a pointer or another room's title as the answer. */
export function useConversationRecord(api: ChatSession, agent: string, channel: string, thread: string,
  active: boolean, revision: number) {
  const [result, setResult] = useState<ChatRecord | null>()
  const [attempt, setAttempt] = useState(0)
  const [unavailable, setUnavailable] = useState('')
  const address = JSON.stringify([api.owner, agent, channel, thread])
  const withheld = unavailable === address
  useLayoutEffect(() => {
    if (!active || !thread || withheld) return
    let current = true
    void api.get('/api/v1/agents/threads/' + encodeURIComponent(thread) + '/conversation').then(value => {
      const item = record(value)
      if (!current) return
      if (conversationMatches(item, agent, channel, thread)) setResult(item)
      else { setResult(null); setUnavailable(address) }
    }, error => {
      if (!current) return
      if (definitiveChatRefusal(error)) { setResult(null); setUnavailable(address) }
      else setResult(previous => previous && conversationMatches(previous, agent, channel, thread) ? previous : null)
    })
    return () => { current = false }
  }, [api, agent, channel, thread, active, revision, attempt, address, withheld])
  const item = result && !conversationMatches(result, agent, channel, thread) ? undefined : result
  return { item, retry: withheld ? undefined : () => setAttempt(value => value + 1) }
}
