import { createSitePageMcp, type SitePageMcp } from './page-mcp.js'
import { createLearningPage, type SiteLearningPage, type SiteLearningPolicy } from './learning-page.js'
import { createHostResources, type SiteAgentHostResourceAdapter } from './resource-host.js'
import { createHostChat, type SiteAgentPagePresentation } from './chat-host.js'
import type { SiteAgentChatCommand, SiteAgentChatResult, SiteAgentChatState } from './chat-contract.js'
import { siteAgentPresentation } from './presentation.js'
import { readSiteAgentSessionRequest } from './session-handoff.js'
import { registerSiteAgentCapabilities, type SiteAgentCapabilityDefinition } from './capability-registry.js'
import { isRecord, type SiteAgentResult } from './contract.js'
import {
  embedBytesFit, exactEmbedOrigin, isEmbedId, isEmbedLanguage, readEmbedMessage, readEmbedReady,
  SITE_AGENT_EMBED_PROTOCOL,
  type EmbedMessage, type EmbedPage,
} from './embed-contract.js'
import { siteAgentHostRoots, watchSiteAgentPage } from './host-page.js'
import { createSiteAgentShell } from './host-shell.js'
import { createPageTools } from './page-tools.js'
import { registerPageWebMcp } from './webmcp.js'

export type SiteAgentHostOptions = {
  installationId: string; apiOrigin: string; document?: Document
  mount?: HTMLElement; launcher?: boolean; open?: boolean; assistantName?: string
  presentation?: 'product'; onOpen?: () => void; onDismiss?: () => void; onResourceOpened?: () => void
  routeTemplate?: () => string | null; roots?: () => readonly Element[]
  /** Transport-safe title for hosts whose visible document title can contain private data. */
  pageTitle?: () => string
  /** Local observation identity. Default: the complete URL. Never sent over the bridge. */
  pageAddress?: () => string
  /** Explicit site policy; the default permits same-origin destinations only. */
  allowNavigation?: (destination: URL) => boolean
  showHelp?: (mode: 'help' | 'chat') => void; back?: () => void
  /** Mint an opaque installation/origin-bound grant using the host’s authenticated backend. */
  sessionHandoff?: () => Promise<string | { token: string; contextRef: string }>
  onSessionChanged?: () => void
  sessionEndpoint?: string
  beforeInspect?: () => Promise<void>; beforeAction?: () => Promise<void>
  onState?: (state: 'loading' | 'waiting' | 'ready' | 'closed' | 'refused' | 'disposed') => void
}
export type SiteAgentHostHandle = {
  /** Browser-local tools; server transports must prove their own caller and browser ownership. */
  mcp: SitePageMcp
  learning: (policy: SiteLearningPolicy) => SiteLearningPage
  open: () => void; close: () => void; dispose: () => void; notifyRoute: () => void
  setResourcePresenter: (adapter: SiteAgentHostResourceAdapter | undefined) => void
  chat: (command: SiteAgentChatCommand) => Promise<SiteAgentChatResult>
  subscribe: (listener: (state: SiteAgentChatState) => void) => () => void
  setPagePresentation: (adapter: SiteAgentPagePresentation | undefined) => void
  readonly frame: HTMLIFrameElement | null; ready: Promise<boolean>
  /**
   * Offer the host's own functions as page capabilities under `rootElement`, for hosts that load the drop-in
   * script and cannot import the registry. Returns the unregister function; disposing the handle unregisters all.
   */
  registerCapabilities: (rootElement: HTMLElement,
    definitions: readonly SiteAgentCapabilityDefinition[]) => () => void
}
type Bootstrap = { installationPublicId: string; hostOrigin: string; frameOrigin: string; framePath: string
  hostIdentity?: true }

const bootstrap = async (
  options: SiteAgentHostOptions, document: Document, signal: AbortSignal,
): Promise<Bootstrap> => {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(document.location.hostname)
  const apiOrigin = exactEmbedOrigin(options.apiOrigin, local)
  if (!isEmbedId(options.installationId) || document.location.origin === 'null') throw new Error('invalid_installation')
  const response = await fetch(`${apiOrigin}/api/site-agent/installations/${options.installationId}/bootstrap`
    + `?origin=${encodeURIComponent(document.location.origin)}`, {
    credentials: 'omit', mode: 'cors', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok) throw new Error('installation_refused')
  const body = await response.text()
  if (body.length > 4_096) throw new Error('installation_refused')
  const envelope: unknown = JSON.parse(body)
  const value = isRecord(envelope) ? envelope.data : null
  if (!isRecord(value) || Object.keys(value).some((key) =>
    !['installationPublicId', 'hostOrigin', 'frameOrigin', 'framePath', 'hostIdentity', 'assistantName'].includes(key))
    || value.installationPublicId !== options.installationId || value.hostOrigin !== document.location.origin
    || (value.hostIdentity !== undefined && value.hostIdentity !== true)
    || typeof value.frameOrigin !== 'string' || typeof value.framePath !== 'string'
    || value.framePath !== `/site-agent/embed/${options.installationId}`) throw new Error('installation_refused')
  return { installationPublicId: options.installationId, hostOrigin: document.location.origin,
    frameOrigin: exactEmbedOrigin(value.frameOrigin, local), framePath: value.framePath,
    ...(value.hostIdentity === true ? { hostIdentity: true } : {}) }
}

const requestHostSession = async (endpointPath: string, installationId: string,
  document: Document, signal: AbortSignal): Promise<{ token: string; contextRef?: string }> => {
  const endpoint = new URL(endpointPath, document.location.href)
  if (endpoint.origin !== document.location.origin) throw new Error('invalid_session_endpoint')
  const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ installationId, hostOrigin: document.location.origin }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok) throw new Error('session_unavailable')
  const raw = await response.text()
  if (raw.length > 8192) throw new Error('session_unavailable')
  const body: unknown = JSON.parse(raw)
  if (!isRecord(body) || typeof body.token !== 'string' || body.token.length > 4096) {
    throw new Error('session_unavailable')
  }
  if (body.contextRef !== undefined && (typeof body.contextRef !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/u.test(body.contextRef))) throw new Error('session_unavailable')
  return { token: body.token, ...(typeof body.contextRef === 'string' ? { contextRef: body.contextRef } : {}) }
}

/** A self-contained browser SDK: public bootstrap and an optional same-origin authenticated host handoff. */
export const loadSiteAgentHost = (options: SiteAgentHostOptions): SiteAgentHostHandle => {
  const document = options.document ?? globalThis.document
  const window = document.defaultView!
  const lifetime = new AbortController()
  const instanceId = crypto.randomUUID()
  let epoch = crypto.randomUUID()
  let admittedContext: string | null = null
  let disposed = false
  let opened = options.open ?? Boolean(options.mount)
  let frame: HTMLIFrameElement | null = null
  let configuration: Bootstrap | null = null
  let port: MessagePort | null = null
  let channelId = ''
  let sequence = 0
  let received = 0
  let invalidated = false
  let work = Promise.resolve()
  let nativeDispose: (() => void) | null = null
  const capabilityRegistrations = new Set<() => void>()
  let resolveReady!: (ready: boolean) => void
  const ready = new Promise<boolean>((resolve) => { resolveReady = resolve })
  const active = new Map<string, AbortController>()
  const route = () => options.routeTemplate ? options.routeTemplate() : '/'
  const roots = () => route() ? (options.roots?.() ?? siteAgentHostRoots(document)) : []
  const metadata = (): EmbedPage => ({ instanceId, epoch, routeTemplate: route() ?? '/',
    title: (options.pageTitle?.() ?? document.title).slice(0, 200) })
  const send = (payload: Record<string, unknown>) => {
    if (!port || disposed) return
    const message = { protocol: SITE_AGENT_EMBED_PROTOCOL, channelId, instanceId, epoch,
      sequence: ++sequence, ...payload }
    if (embedBytesFit(message)) port.postMessage(message)
    else if (payload.type === 'result') port.postMessage({ ...message,
      result: { status: 'outcome_unknown', error: 'result_too_large' } })
  }
  const chat = createHostChat(send, () => Boolean(port) && !disposed, {
    required: Boolean(options.mount) && options.presentation === 'product', onRelease: () => retire(),
  })
  const retire = () => {
    for (const controller of active.values()) controller.abort()
    active.clear()
    tools.invalidate()
    epoch = crypto.randomUUID()
    const page = metadata()
    send({ type: 'changed', routeTemplate: page.routeTemplate, title: page.title })
  }
  const disconnect = () => {
    for (const controller of active.values()) controller.abort()
    active.clear()
    tools.invalidate()
    send({ type: 'closed' })
    port?.close(); port = null; channelId = ''; received = 0; sequence = 0
    invalidated = true
    chat.suspend(); resources.suspend()
  }
  const open = () => {
    if (disposed) return
    opened = true; shell.open(); options.onOpen?.()
    if (frame && configuration && (frame.getAttribute('src') === 'about:blank' || invalidated)) {
      invalidated = false; frame.src = frameUrl(configuration)
    } else send({ type: 'resumed' })
  }
  const close = () => {
    if (disposed) return
    opened = false
    chat.suspend(); resources.suspend()
    for (const controller of active.values()) controller.abort()
    active.clear(); tools.invalidate(); send({ type: 'suspended' }); shell.close()
    options.onState?.('closed')
  }
  const hostSession = async () => {
    const received = await (options.sessionHandoff?.() ?? (options.sessionEndpoint
      ? requestHostSession(options.sessionEndpoint, options.installationId, document, lifetime.signal)
      : Promise.resolve(null)))
    const grant: { token: string; contextRef?: string } | null = typeof received === 'string' ? { token: received } : received
    if (configuration?.hostIdentity) {
      if (!grant?.token.startsWith('nessie-site-host-v1.') || !grant.contextRef) throw new Error('host_session_required')
      if (admittedContext && admittedContext !== grant.contextRef) {
        dispose(); options.onSessionChanged?.(); throw new Error('host_session_changed')
      }
      admittedContext = grant.contextRef
    }
    return grant?.token ?? null
  }
  const authorizePage = async () => {
    if (!configuration || disposed) return false
    if (!configuration.hostIdentity) return true
    try { await hostSession(); return !disposed }
    catch { if (!disposed) retire(); return false }
  }
  const resources = createHostResources(send, authorizePage, () => opened && Boolean(port) && !disposed,
    options.onResourceOpened)
  const shell = createSiteAgentShell(document, { ...options, onOpen: open, onClose: close })
  const tools = createPageTools({ document, epoch: () => epoch, roots, authorize: authorizePage,
    beforeInspect: options.beforeInspect,
    showHelp: options.showHelp ?? ((mode) => { if (mode === 'chat') { open(); return true }; return false }),
    back: options.back ?? (() => false), beforeAction: options.beforeAction,
    allowNavigation: (destination) => destination.origin === document.location.origin
      && (options.allowNavigation?.(destination) ?? true),
    available: () => Boolean(route()),
    onCapabilitiesChanged: retire,
  })
  const stopWatching = watchSiteAgentPage(document, roots, retire, options.pageAddress)
  const publishLanguage = () => {
    const language = document.documentElement.lang
    send({ type: 'language', language: isEmbedLanguage(language) ? language : '' })
  }
  const languageObserver = new MutationObserver(publishLanguage)
  languageObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  const frameUrl = (config: Bootstrap) => `${config.frameOrigin}${config.framePath}`
    + '?'+new URLSearchParams({hostOrigin:config.hostOrigin,sdk:'chat-v1',
      lang:document.documentElement.lang.slice(0,35),
      ...(options.presentation==='product'?{presentation:'product'}:{}),
    }).toString()
  const result = (request: Extract<EmbedMessage, { type: 'inspect' | 'execute' }>, value: SiteAgentResult) => {
    if (request.channelId === channelId && request.epoch === epoch) {
      send({ type: 'result', requestId: request.requestId, result: value })
    }
  }
  const receive = (event: MessageEvent<unknown>) => {
    const message = readEmbedMessage(event.data)
    if (!message || message.channelId !== channelId || message.instanceId !== instanceId
      || message.sequence <= received) { disconnect(); return }
    received = message.sequence
    if ((message.type === 'resource-request' || message.type === 'resource-cancel') && resources.receive(message)) return
    if (message.type === 'chat-state' || message.type === 'chat-result'
      || message.type === 'present-page' || message.type === 'release-page') {
      if (message.type === 'present-page' && !opened) {
        send({ type: 'page-presented', requestId: message.requestId, ok: false }); return
      }
      if (chat.receive(message)) return
    }
    if (message.type === 'accepted' && message.epoch === epoch) {
      resolveReady(true); options.onState?.(opened ? 'ready' : 'closed'); return
    }
    if (message.type === 'dismiss') {
      if (message.epoch === epoch && opened) { close(); options.onDismiss?.() }
      return
    }
    if (message.type === 'cancel') { active.get(message.requestId)?.abort(); return }
    if (message.type !== 'inspect' && message.type !== 'execute') { disconnect(); return }
    if (message.epoch !== epoch || !opened || !route() || !chat.canExecute()) {
      send({ type: 'result', requestId: message.requestId,
        result: { status: 'failed', error: opened ? 'stale_page' : 'frame_hidden' } }); return
    }
    if (active.size >= 8 || active.has(message.requestId)) {
      result(message, { status: 'failed', error: 'busy' }); return
    }
    const controller = new AbortController()
    active.set(message.requestId, controller)
    work = work.then(async () => {
      if (controller.signal.aborted || message.epoch !== epoch || !port || !chat.canExecute()) return
      const value = await shell.uncover(async () => {
        if (message.type === 'inspect') {
          if (controller.signal.aborted || message.epoch !== epoch) return { status: 'failed', error: 'stale_page' } as const
          return tools.inspect(controller.signal)
        }
        return tools.execute(message.name, message.args, controller.signal)
      })
      if (value.status === 'observed' && isRecord(value.value)) {
        // Apply to direct inspection and the page_inspect tool alike. Even an origin may identify a tenant.
        const snapshot = { ...value.value }
        delete snapshot.url
        result(message, { status: 'observed', value: { ...snapshot, ...metadata() } })
      } else result(message, value)
    }).catch(() => { result(message, { status: 'outcome_unknown', error: 'page_changed' }) })
      .finally(() => { active.delete(message.requestId) })
  }
  const connect = (event: MessageEvent<unknown>) => {
    if (!disposed && configuration && event.source === frame?.contentWindow
      && event.origin === configuration.frameOrigin && event.ports.length === 0) {
      const request = readSiteAgentSessionRequest(event.data)
      if (request?.installationId === options.installationId) {
        const target = frame.contentWindow!
        void hostSession().then((token) => {
          if (!disposed && frame?.contentWindow === target) target.postMessage({
            protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'session_handoff', installationId: options.installationId,
            attempt: request.attempt, token,
          }, configuration!.frameOrigin)
        }).catch(() => {
          if (!disposed && frame?.contentWindow === target) target.postMessage({
            protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'session_handoff', installationId: options.installationId,
            attempt: request.attempt, token: '',
          }, configuration!.frameOrigin)
        })
        return
      }
    }
    const hello = readEmbedReady(event.data)
    if (disposed || !configuration || event.source !== frame?.contentWindow
      || event.origin !== configuration.frameOrigin || !hello || hello.installationId !== options.installationId
      || event.ports.length > 0) return
    if (port) disconnect()
    invalidated = false
    const channel = new MessageChannel()
    channelId = crypto.randomUUID(); sequence = 0; received = 0
    port = channel.port1
    port.addEventListener('message', receive)
    port.addEventListener('messageerror', disconnect)
    port.start()
    frame.contentWindow!.postMessage({ protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'connect',
      installationId: options.installationId, instanceId, channelId }, configuration.frameOrigin, [channel.port2])
    const page = metadata()
    send({ type: 'ready', routeTemplate: page.routeTemplate, title: page.title })
    publishLanguage()
    if (!opened) send({ type: 'suspended' })
  }
  window.addEventListener('message', connect)
  const dispose = () => {
    if (disposed) return
    disconnect(); disposed = true; lifetime.abort(); stopWatching(); languageObserver.disconnect()
    nativeDispose?.(); tools.dispose()
    for (const unregister of capabilityRegistrations) unregister()
    capabilityRegistrations.clear()
    window.removeEventListener('message', connect)
    chat.dispose(); resources.setAdapter(undefined); frame?.remove(); frame = null; shell.remove(); resolveReady(false); options.onState?.('disposed')
  }
  options.onState?.('loading')
  void bootstrap(options, document, lifetime.signal).then(async (config) => {
    if (disposed) return
    configuration = config
    frame = document.createElement('iframe')
    frame.title = siteAgentPresentation(options.assistantName, document.documentElement.lang).title
    frame.referrerPolicy = 'no-referrer'
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox')
    // A widget nobody has opened stays blank, mounted drawer included: loading the protected document is what
    // asks the host for a session handoff, and a person who never opens Chat should cost neither.
    frame.src = opened ? frameUrl(config) : 'about:blank'
    shell.mountFrame(frame)
    if (opened) shell.open()
    options.onState?.('waiting')
    const stopNative = await registerPageWebMcp(document, tools, roots)
    if (disposed) stopNative(); else nativeDispose = stopNative
  }).catch(() => {
    if (disposed) return
    disconnect(); frame?.remove(); frame = null; shell.unavailable(); resolveReady(false)
    options.onState?.('refused')
  })
  const registerCapabilities = (rootElement: HTMLElement,
    definitions: readonly SiteAgentCapabilityDefinition[]): (() => void) => {
    if (disposed || rootElement.ownerDocument !== document) return () => undefined
    const unregister = registerSiteAgentCapabilities(rootElement, definitions)
    capabilityRegistrations.add(unregister)
    return () => { if (capabilityRegistrations.delete(unregister)) unregister() }
  }
  return { mcp: createSitePageMcp({ installationId: options.installationId, origin: document.location.origin,
      tools, lifetime: lifetime.signal, available: () => Boolean(configuration) && !disposed }),
    learning: (policy) => createLearningPage(tools, policy, lifetime.signal),
    open, close, dispose, notifyRoute: retire, get frame() { return frame }, ready, registerCapabilities,
    setResourcePresenter: (adapter) => { if (!disposed) resources.setAdapter(adapter) },
    chat: chat.command, subscribe: chat.subscribe, setPagePresentation: chat.setPagePresentation }
}
