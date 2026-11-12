import { createFrameResources } from './resource-frame.js'
import { createFrameChat } from './chat-frame.js'
import type { SiteAgentResult } from './contract.js'
import {
  exactEmbedOrigin, isEmbedId, readEmbedAction, readEmbedHello, readEmbedMessage, SITE_AGENT_EMBED_PROTOCOL,
  type EmbedPage,
} from './embed-contract.js'
import { PAGE_TOOL_DESCRIPTORS, type PageToolDescriptor } from './page-tools.js'

export type SiteAgentFrameTransport = {
  resources?: ReturnType<typeof createFrameResources>
  chat?: ReturnType<typeof createFrameChat>
  descriptors: PageToolDescriptor[]
  inspect: (signal?: AbortSignal) => Promise<SiteAgentResult>
  execute: (name: string, args: unknown, signal?: AbortSignal) => Promise<SiteAgentResult>
  subscribeEpoch: (listener: (page: EmbedPage) => void) => () => void
  getPage: () => EmbedPage
  getLanguage: () => string
  subscribeLanguage: (listener: (language: string) => void) => () => void
  isVisible: () => boolean
  subscribeVisibility: (listener: (visible: boolean) => void) => () => void
  dismiss: () => void
  dispose: () => void
}
const failed = (error: string): SiteAgentResult => ({ status: error === 'outcome_unknown' ? 'outcome_unknown' : 'failed', error })

/** This module never reads frame DOM, storage, cookies, API headers or authentication state. */
export const connectSiteAgentFrame = (options: {
  installationId: string; hostOrigin: string; window?: Window; signal?: AbortSignal; chatControls?: boolean
}): Promise<SiteAgentFrameTransport> => new Promise((resolve, reject) => {
  const window = options.window ?? globalThis.window
  try {
    exactEmbedOrigin(options.hostOrigin, ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname))
  } catch { reject(new Error('host_unavailable')); return }
  if (!isEmbedId(options.installationId) || window.parent === window || options.signal?.aborted) {
    reject(new Error('host_unavailable')); return
  }
  let port: MessagePort | null = null
  let channelId = ''
  let sequence = 0
  let received = 0
  let disposed = false
  let ready = false
  let visible = true
  let language = ''
  const languageListeners = new Set<(language: string) => void>()
  let page: EmbedPage | null = null
  const listeners = new Set<(page: EmbedPage) => void>()
  const visibilityListeners = new Set<(visible: boolean) => void>()
  const pending = new Map<string, {
    finish: (result: SiteAgentResult) => void
    timer: ReturnType<typeof setTimeout>
    dispatched: boolean
  }>()
  const send = (payload: Record<string, unknown>) => {
    if (!port || !page || disposed) return
    port.postMessage({ protocol: SITE_AGENT_EMBED_PROTOCOL, channelId, instanceId: page.instanceId,
      epoch: page.epoch, sequence: ++sequence, ...payload })
  }
  const chat = createFrameChat(send, () => ready && visible && !disposed)
  const resources = createFrameResources(send, () => ready && visible && !disposed)
  const clear = (reason: string) => {
    for (const [id, item] of pending) {
      clearTimeout(item.timer); item.finish(failed(item.dispatched ? 'outcome_unknown' : reason)); pending.delete(id)
    }
  }
  const dispose = () => {
    if (disposed) return
    // Cancellation must leave the port before its send guard and channel are retired.
    chat.suspend(); resources.dispose()
    disposed = true
    window.removeEventListener('message', connect)
    options.signal?.removeEventListener('abort', dispose)
    clear('frame_closed'); chat.dispose()
    port?.close()
    port = null
    listeners.clear()
    visibilityListeners.clear()
    languageListeners.clear()
    if (!ready) reject(new Error('frame_closed'))
  }
  const request = (type: 'inspect' | 'execute', name?: string, args?: unknown, signal?: AbortSignal) => {
    if (!ready || disposed || !page || signal?.aborted) return Promise.resolve(failed('frame_closed'))
    if (!visible) return Promise.resolve(failed('frame_hidden'))
    if (pending.size >= 8) return Promise.resolve(failed('busy'))
    const action = type === 'execute' ? readEmbedAction(name, args) : null
    if (type === 'execute' && !action) return Promise.resolve(failed('invalid_arguments'))
    return new Promise<SiteAgentResult>((finish) => {
      const requestId = crypto.randomUUID()
      const cancel = () => {
        send({ type: 'cancel', requestId })
        const item = pending.get(requestId)
        if (item) {
          clearTimeout(item.timer); pending.delete(requestId)
          item.finish(failed(item.dispatched ? 'outcome_unknown' : 'cancelled'))
        }
      }
      const timer = setTimeout(cancel, 15_000)
      pending.set(requestId, { timer, dispatched: type === 'execute', finish: (result) => {
        signal?.removeEventListener('abort', cancel); finish(result)
      } })
      signal?.addEventListener('abort', cancel, { once: true })
      send({ type, requestId, ...(action ? action : {}) })
    })
  }
  const receive = (event: MessageEvent<unknown>) => {
    const message = readEmbedMessage(event.data)
    if (!message || message.channelId !== channelId || message.instanceId !== page?.instanceId
      || message.sequence <= received) { dispose(); return }
    received = message.sequence
    if (message.type === 'resource-result' && resources.receive(message)) return
    if ((message.type === 'chat-command' || message.type === 'page-presented' || message.type === 'page-revoked')
      && chat.receive(message)) return
    if (message.type === 'language') {
      if (!ready || message.epoch !== page?.epoch) { dispose(); return }
      language = message.language
      for (const listener of languageListeners) listener(language)
      return
    }
    if (message.type === 'closed') { dispose(); return }
    if (message.type === 'suspended' || message.type === 'resumed') {
      if (!ready || message.epoch !== page?.epoch) { dispose(); return }
      visible = message.type === 'resumed'
      if (!visible) { clear('frame_hidden'); chat.suspend(); resources.suspend() }
      for (const listener of visibilityListeners) listener(visible)
      return
    }
    if (message.type === 'ready' || message.type === 'changed') {
      if ((message.type === 'ready') === ready) { dispose(); return }
      if (message.type === 'changed') clear('stale_page')
      page = { instanceId: message.instanceId, epoch: message.epoch,
        routeTemplate: message.routeTemplate, title: message.title }
      for (const listener of listeners) listener(page)
      if (!ready) {
        send({ type: 'accepted' })
        ready = true
        resolve({ ...(options.chatControls ? { chat, resources } : {}), descriptors: PAGE_TOOL_DESCRIPTORS, inspect: (signal) => request('inspect', undefined, undefined, signal),
          execute: (name, args, signal) => request('execute', name, args, signal), subscribeEpoch: (listener) => {
            listeners.add(listener); return () => { listeners.delete(listener) }
          }, getLanguage: () => language, subscribeLanguage: (listener) => {
            languageListeners.add(listener); return () => { languageListeners.delete(listener) }
          }, getPage: () => ({ ...page! }), isVisible: () => visible, subscribeVisibility: (listener) => {
            visibilityListeners.add(listener); return () => { visibilityListeners.delete(listener) }
          }, dismiss: () => {
            if (ready && !disposed && visible) send({ type: 'dismiss' })
          }, dispose })
      }
      return
    }
    if (message.type !== 'result' || message.epoch !== page?.epoch) return
    const item = pending.get(message.requestId)
    if (item) { clearTimeout(item.timer); pending.delete(message.requestId); item.finish(message.result) }
  }
  function connect(event: MessageEvent<unknown>) {
    const hello = readEmbedHello(event.data)
    if (event.source !== window.parent || event.origin !== options.hostOrigin || !hello
      || hello.installationId !== options.installationId || event.ports.length !== 1 || port || disposed) return
    channelId = hello.channelId
    // The first ready message must bind the same document identity offered by the host.
    page = { instanceId: hello.instanceId, epoch: '', routeTemplate: '/', title: '' }
    port = event.ports[0]!
    port.addEventListener('message', receive)
    port.addEventListener('messageerror', dispose)
    port.start()
  }
  window.addEventListener('message', connect)
  options.signal?.addEventListener('abort', dispose, { once: true })
  window.parent.postMessage({ protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'frame_ready',
    installationId: options.installationId }, options.hostOrigin)
})
