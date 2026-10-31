import type { ChatControl, SiteAgentChatCommand, SiteAgentChatResult, SiteAgentChatState } from './chat-contract.js'

export type SiteAgentPagePresentation = (input: { signal: AbortSignal }) => Promise<() => void>
/** Management never executes page tools; a turn must explicitly acquire a visible page. */
export const createHostChat = (send: (value: ChatControl) => void, available: () => boolean,
  options: { required?: boolean; onRelease?: () => void } = {}) => {
  let adapter: SiteAgentPagePresentation | undefined
  let disposed = false
  const listeners = new Set<(state: SiteAgentChatState) => void>()
  const pending = new Map<string, { finish: (result: SiteAgentChatResult) => void
    timer: ReturnType<typeof setTimeout> }>()
  const presentations = new Map<string, { controller: AbortController; release?: () => void; granted?: boolean }>()
  const release = (id: string, revoked = false) => {
    const item = presentations.get(id)
    if (!item) return
    presentations.delete(id)
    if (revoked) send({ type: 'page-revoked', requestId: id })
    item.controller.abort(); item.release?.(); options.onRelease?.()
  }
  const suspend = () => { for (const id of presentations.keys()) release(id, true) }
  return {
    canExecute: () => !options.required
      || [...presentations.values()].some((item) => item.granted && !item.controller.signal.aborted),
    setPagePresentation: (value: SiteAgentPagePresentation | undefined) => { suspend(); adapter = value },
    subscribe: (listener: (state: SiteAgentChatState) => void) => {
      listeners.add(listener); return () => { listeners.delete(listener) }
    },
    command: (command: SiteAgentChatCommand): Promise<SiteAgentChatResult> => {
      if (disposed || !available()) return Promise.resolve({ ok: false })
      const requestId = crypto.randomUUID()
      return new Promise((finish) => {
        const timer = setTimeout(() => { pending.delete(requestId); finish({ ok: false }) }, 30_000)
        pending.set(requestId, { finish, timer })
        send({ type: 'chat-command', requestId, command })
      })
    },
    receive: (message: ChatControl): boolean => {
      if (message.type === 'chat-state') {
        for (const listener of listeners) listener(message.state)
        return true
      }
      if (message.type === 'chat-result') {
        const item = pending.get(message.requestId)
        if (item) { clearTimeout(item.timer); pending.delete(message.requestId); item.finish(message.result) }
        return true
      }
      if (message.type === 'release-page') { release(message.requestId); return true }
      if (message.type !== 'present-page') return false
      if (disposed || !available() || presentations.size > 0 || (options.required && !adapter)) {
        send({ type: 'page-presented', requestId: message.requestId, ok: false }); return true
      }
      const item: { controller: AbortController; release?: () => void; granted?: boolean }
        = { controller: new AbortController() }
      presentations.set(message.requestId, item)
      void Promise.resolve().then(() => adapter?.({ signal: item.controller.signal })).then((restore) => {
        if (disposed || item.controller.signal.aborted) { restore?.(); return }
        item.release = restore; item.granted = true
        send({ type: 'page-presented', requestId: message.requestId, ok: true })
      }).catch(() => {
        release(message.requestId)
        send({ type: 'page-presented', requestId: message.requestId, ok: false })
      })
      return true
    },
    suspend,
    dispose: () => {
      disposed = true; suspend(); listeners.clear()
      for (const item of pending.values()) { clearTimeout(item.timer); item.finish({ ok: false }) }
      pending.clear()
    },
  }
}
