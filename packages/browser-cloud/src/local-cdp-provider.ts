import { randomUUID } from 'node:crypto'

import type { BrowserbaseClient } from './browserbase-client.js'
import { connectCdp, type TargetAwareCdpClient } from './cdp-client.js'
import type { PinnedWebSocket, PinnedWebSocketOptions } from './pinned-websocket.js'
import type { CloudBrowserDeps } from './session-foundation.js'

/**
 * A CDP endpoint the test owns, standing in for Browserbase.
 *
 * Some proofs need pages only the test can serve — the secure-entry canary
 * pages, local browser fixtures — and a cloud provider cannot
 * reach them. This seam points the cloud-browser stack at a Chrome the test
 * started with remote debugging on loopback, by replacing exactly the two
 * provider edges and nothing else: the Browserbase client, whose every session
 * is that Chrome, and the CDP dial — a plain WebSocket to that one loopback
 * address, where production dials only Browserbase, over TLS, through the
 * pinned socket. Admission, the session rows, the sealed capability, the tab
 * rules, the verbs and the release all run as they do in production.
 *
 * It is off unless `NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT` names the test
 * Chrome's browser WebSocket (`ws://127.0.0.1:<port>/devtools/browser/<id>`,
 * the line Chrome prints at start). It is honoured only in local mode; set in
 * any other mode, or with `NODE_ENV=production`, it throws where the worker
 * builds its browser dependencies, so the process refuses to start rather than
 * browse wherever a test pointed it.
 *
 * One live session at a time: every session is the same Chrome, so opening a
 * session closes the pages the last one left — a fresh browser, as
 * Browserbase gives — and ending one leaves its pages for the test to read.
 */

export const LOCAL_CDP_ENDPOINT_ENV = 'NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT'

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

const refuse = (reason: string): Error =>
  new Error(`${LOCAL_CDP_ENDPOINT_ENV} ${reason} It is a test seam for a Chrome the test owns; unset it.`)

const parseEndpoint = (raw: string): string => {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw refuse('is not a URL.')
  }
  if (url.protocol !== 'ws:' || !LOOPBACK_HOSTS.has(url.hostname) || !url.port
    || !url.pathname.startsWith('/devtools/browser/') || url.search || url.hash || url.username || url.password) {
    throw refuse('must be a Chrome browser WebSocket on loopback: ws://127.0.0.1:<port>/devtools/browser/<id>.')
  }
  return url.toString()
}

/** The pinned socket's shape over Node's WebSocket, to the configured endpoint and nothing else. */
const openLocalSocket = (endpoint: string) => async (
  rawUrl: string,
  options: PinnedWebSocketOptions,
): Promise<PinnedWebSocket> => {
  if (rawUrl !== endpoint) throw refuse('refused a connect URL that is not the configured endpoint.')
  const socket = new WebSocket(endpoint)
  let resolveClosed: () => void = () => undefined
  const closed = new Promise<void>((resolve) => { resolveClosed = resolve })
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener('error', () => reject(new Error('The test Chrome refused the WebSocket.')), { once: true })
  })
  socket.addEventListener('message', (event) => {
    if (typeof event.data === 'string') options.onMessage(event.data)
  })
  socket.addEventListener('close', () => {
    options.onClose(null)
    resolveClosed()
  })
  return { close: () => socket.close(), closed, send: (payload) => socket.send(payload) }
}

const CLOSED_PAGE_WAIT_MS = 10_000
const CLOSED_PAGE_POLL_MS = 50

/** Close every page the last session left and open the one a new browser starts on. */
const freshBrowser = async (connect: (url: string) => Promise<TargetAwareCdpClient>, endpoint: string) => {
  const cdp = await connect(endpoint)
  try {
    const left = (await cdp.targets()).filter((target) => target.type === 'page')
    // Opened before the others close: a browser with no page at all may exit.
    await cdp.call('Target.createTarget', { url: 'about:blank' }, { sessionId: null })
    for (const page of left) {
      await cdp.call('Target.closeTarget', { targetId: page.targetId }, { sessionId: null })
    }
    // Chrome answers closeTarget before the page is gone. A page still closing
    // has no opener and no owner, so the new session's first attach would
    // claim it as the page the browser starts on and wait on a Page.enable
    // that never answers. The session is handed over once they have all left.
    const closed = new Set(left.map((page) => page.targetId))
    const deadline = Date.now() + CLOSED_PAGE_WAIT_MS
    while ((await cdp.targets()).some((target) => closed.has(target.targetId))) {
      if (Date.now() > deadline) throw new Error('The test Chrome kept a page the new session closed.')
      await new Promise((resolve) => { setTimeout(resolve, CLOSED_PAGE_POLL_MS) })
    }
  } finally {
    cdp.close()
  }
}

const localClient = (connect: (url: string) => Promise<TargetAwareCdpClient>, endpoint: string): BrowserbaseClient => ({
  verifyProject: async () => { throw refuse('cannot verify a real provider project.') },
  receipt: async () => { throw refuse('has no billable provider receipt.') },
  findByDispatch: async () => { throw refuse('has no billable provider directory.') },
  createSession: async () => {
    await freshBrowser(connect, endpoint)
    return { connectUrl: endpoint, id: `local-cdp-${randomUUID()}`, status: 'RUNNING' }
  },
  // The pages stay for the test to read; the next session starts fresh.
  endSession: async () => undefined,
  liveView: async () => {
    throw new Error('The test CDP endpoint has no live view.')
  },
  createContext: async () => ({ id: `local-cdp-context-${randomUUID()}` }),
  deleteContext: async () => undefined,
})

/**
 * The provider edges for a test Chrome, or null when the variable is unset.
 * Throws — refusing to start — when it is set where it must not be.
 */
export const localCdpProviderFromEnv = (input: {
  env: NodeJS.ProcessEnv
  mode: 'hosted' | 'selfHosted' | 'local'
}): Pick<CloudBrowserDeps, 'clientFactory' | 'connect'> | null => {
  const raw = input.env[LOCAL_CDP_ENDPOINT_ENV]?.trim()
  if (!raw) return null
  if (input.mode !== 'local') throw refuse(`is honoured only in local mode, and this is ${input.mode} mode.`)
  if (input.env.NODE_ENV === 'production') throw refuse('is refused in a production build (NODE_ENV=production).')
  if (input.env.UOA_BROWSER_RUNTIME_APP_KEY_NESSIE) throw refuse('cannot use a real browser billing credential.')
  const endpoint = parseEndpoint(raw)
  const connect = (connectUrl: string): Promise<TargetAwareCdpClient> =>
    connectCdp(connectUrl, { openImpl: openLocalSocket(endpoint) })
  return { clientFactory: () => localClient(connect, endpoint), connect }
}
