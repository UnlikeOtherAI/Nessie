import type { ChatControl, SiteAgentChatCommand, SiteAgentChatResult, SiteAgentChatState } from './chat-contract.js'

export const createFrameChat = (send: (value: ChatControl) => void, available: () => boolean) => {
  const listeners = new Set<(command: SiteAgentChatCommand) => Promise<SiteAgentChatResult>>()
  const pending = new Map<string, { finish: (ok: boolean) => void }>()
  const presentations = new Set<string>()
  const revocationListeners = new Set<() => void>()
  let disposed = false
  return {
    isPresenting: () => presentations.size > 0 || pending.size > 0,
    subscribeRevocation: (listener: () => void) => {
      revocationListeners.add(listener); return () => { revocationListeners.delete(listener) }
    },
    subscribeCommand: (listener: (command: SiteAgentChatCommand) => Promise<SiteAgentChatResult>) => {
      listeners.add(listener); return () => { listeners.delete(listener) }
    },
    publishState: (state: SiteAgentChatState) => { if (!disposed) send({ type: 'chat-state', state }) },
    acquirePage: async (signal: AbortSignal): Promise<() => void> => {
      if (disposed || !available() || signal.aborted) throw new Error('frame_hidden')
      const requestId = crypto.randomUUID()
      const cancel = () => {
        pending.get(requestId)?.finish(false); pending.delete(requestId)
        presentations.delete(requestId); send({ type: 'release-page', requestId })
      }
      const timer = setTimeout(cancel, 10_000)
      signal.addEventListener('abort', cancel, { once: true })
      const ok = await new Promise<boolean>((finish) => {
        pending.set(requestId, { finish }); send({ type: 'present-page', requestId })
      })
      clearTimeout(timer); pending.delete(requestId)
      if (!ok || signal.aborted || disposed) {
        signal.removeEventListener('abort', cancel); send({ type: 'release-page', requestId })
        throw new Error('page_unavailable')
      }
      presentations.add(requestId)
      return () => {
        signal.removeEventListener('abort', cancel)
        if (presentations.delete(requestId)) send({ type: 'release-page', requestId })
      }
    },
    receive: (message: ChatControl): boolean => {
      if (message.type === 'page-revoked') {
        pending.get(message.requestId)?.finish(false)
        presentations.delete(message.requestId)
        for (const listener of revocationListeners) listener()
        return true
      }
      if (message.type === 'page-presented') {
        pending.get(message.requestId)?.finish(message.ok); return true
      }
      if (message.type !== 'chat-command') return false
      const listener = listeners.values().next().value
      if (!listener || disposed) { send({ type: 'chat-result', requestId: message.requestId, result: { ok: false } }); return true }
      void listener(message.command).catch(() => ({ ok: false })).then((result) => {
        if (!disposed) send({ type: 'chat-result', requestId: message.requestId, result })
      })
      return true
    },
    suspend: () => {
      for (const [requestId,item] of pending) { item.finish(false);send({type:'release-page',requestId}) }
      pending.clear()
      for (const requestId of presentations) send({ type: 'release-page', requestId })
      presentations.clear()
    },
    dispose: () => {
      disposed = true; listeners.clear(); revocationListeners.clear()
      for (const item of pending.values()) item.finish(false)
      pending.clear(); presentations.clear()
    },
  }
}
