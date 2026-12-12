import type { SiteAgentFrameTransport } from '@nessie/site-agent-browser'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useSiteAgent } from './site-agent-context'
import type { createHostConversationApi } from '../facades/site-agents/host-conversations'

const HistoryContext = createContext<null | {
  conversationId: string | null; hasEarlier: boolean; loading: boolean; runningElsewhere: boolean
  loadEarlier: () => Promise<void>; readLatest: () => void
}>(null)
export const useSiteAgentHostHistory = () => useContext(HistoryContext)

/** Only this controller selects conversations; the shared provider owns composing and execution. */
export const SiteAgentHostChatController = ({ transport, history, children }: {
  transport: SiteAgentFrameTransport; history: ReturnType<typeof createHostConversationApi>; children: ReactNode
}) => {
  const agent = useSiteAgent()
  const controls = transport.chat
  const [version, setVersion] = useState(0)
  const unread = useRef(0)
  const marked = useRef({ conversationId: '', version: -1 })
  useEffect(() => history.subscribe(() => setVersion((value) => value + 1)), [history])
  useEffect(() => {
    if (!agent || !controls) return
    return controls.subscribeCommand(async (command) => {
      if (command.action === 'list') return { ok: true, ...await history.list(command.cursor) }
      if (command.action === 'stop') { agent.stop(); return { ok: true } }
      if (agent.busy || !agent.replaceMessages) return { ok: false }
      if (command.action === 'new') return { ok: history.newConversation(agent.replaceMessages) }
      if (command.action === 'open') {
        const page = await history.read(command.conversationId, transport.getPage().instanceId, agent.replaceMessages)
        return { ok: true, ...(page ? { displayedVersion: page.activityVersion } : {}) }
      }
      await history.markRead(command.conversationId, command.throughVersion)
      setVersion((value) => value + 1)
      return { ok: true }
    })
  }, [agent, controls, history, transport])
  useEffect(() => {
    if (!controls) return
    const publish = () => controls.publishState({
      conversationId: history.getConversationId(), busy: agent?.busy ?? false,
      targetLocked: Boolean(history.getConversationId()), unreadCount: unread.current,
    })
    if (agent?.busy) { publish(); return }
    let cancelled = false
    void history.list().then((result) => {
      if (!cancelled) { unread.current = result.unreadCount; publish() }
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [agent?.busy, controls, history, version])
  const readLatest = useCallback(() => {
    const id = history.getConversationId()
    const displayed = history.getDisplayedVersion()
    if (!id || history.isSelecting() || agent?.busy || controls?.isPresenting()
      || !transport.isVisible() || document.visibilityState !== 'visible'
      || (marked.current.conversationId === id && marked.current.version >= displayed)) return
    marked.current = { conversationId: id, version: displayed }
    void history.markRead(id, displayed).then(() => setVersion((value) => value + 1))
      .catch(() => { marked.current = { conversationId: '', version: -1 } })
  }, [agent?.busy, controls, history, transport])
  const loadEarlier = async () => {
    const id = history.getConversationId()
    if (id && history.getMessageCursor() && agent?.prependMessages) {
      await history.read(id, transport.getPage().instanceId, agent.prependMessages, true)
    }
  }
  return <HistoryContext.Provider value={{ conversationId: history.getConversationId(),
    hasEarlier: Boolean(history.getMessageCursor()), loading: history.isSelecting(),
    runningElsewhere: history.isRunningElsewhere(), loadEarlier, readLatest }}>{children}</HistoryContext.Provider>
}
