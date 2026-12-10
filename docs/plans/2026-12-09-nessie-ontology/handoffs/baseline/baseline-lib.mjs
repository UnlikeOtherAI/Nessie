// Shared helpers for the ontology step 0 baseline scripts (README.md in this folder).
//
// Cross-platform Node 24 ESM. Nothing here prints a password, a session token or
// an MCP credential: credentials are read from the file the seed wrote and kept
// in memory only. Browser storage state (which holds the admin bearer token) is
// never written to disk.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROTOCOL = 'ontology-step0-baseline/v1'
export const EXPECTED_REVISION = 'a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12'
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export const fail = (script, message, code = 2) => {
  console.error(`${script}: ${message}`)
  process.exit(code)
}

export const env = (name, fallback) => {
  const value = process.env[name]?.trim()
  return value ? value : fallback
}

export const apiUrl = () => env('API_URL', 'http://127.0.0.1:15454').replace(/\/+$/, '')
export const baseUrl = () => env('BASE_URL', 'http://localhost:15455').replace(/\/+$/, '')

/** BASELINE_OUT_DIR: absolute, and not inside any git checkout (no screenshot may land in a repository). */
export const outDir = (script, ...sub) => {
  const raw = env('BASELINE_OUT_DIR')
  if (!raw || !isAbsolute(raw)) fail(script, 'BASELINE_OUT_DIR must be an absolute path outside any git checkout')
  const root = resolve(raw)
  for (let at = root; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) fail(script, `BASELINE_OUT_DIR ${root} is inside a git checkout (${at})`)
    if (dirname(at) === at) break
  }
  const dir = join(root, ...sub)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (error) {
    fail(script, `cannot create ${dir}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return dir
}

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
export const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)

export const loadFixture = (script) => {
  const path = env('BASELINE_FIXTURE_FILE', join(outDir(script), 'fixture.json'))
  if (!existsSync(path)) fail(script, `fixture file not found: ${path} (run seed-baseline-fixture.ts first)`)
  return readJson(path)
}

/** The synthetic member's sign-in, from the file the seed wrote. Never printed. */
export const loadMemberCredentials = (script) => {
  const path = env('BASELINE_CREDENTIALS_FILE', join(outDir(script), 'credentials.json'))
  if (!existsSync(path)) fail(script, `credentials file not found: ${path} (written by the seed, mode 0600)`)
  const { member } = readJson(path)
  if (!member?.email || !member?.password) fail(script, `credentials file ${path} has no member sign-in`)
  return { email: member.email, password: member.password }
}

/** The checkout the scripts were copied into: <checkout>/api/scripts/ontology-baseline/. */
export const checkoutRevision = (scriptUrl) => {
  const checkout = env('BASELINE_CHECKOUT', resolve(dirname(fileURLToPath(scriptUrl)), '../../..'))
  try {
    return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

export const runHeader = (scriptUrl, extra = {}) => {
  const revision = checkoutRevision(scriptUrl)
  return {
    protocol: PROTOCOL,
    expectedRevision: EXPECTED_REVISION,
    checkoutRevision: revision,
    revisionMatches: revision === EXPECTED_REVISION,
    recordedAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    apiUrl: apiUrl(),
    baseUrl: baseUrl(),
    ...extra,
  }
}

/** DATABASE_URL must point at loopback and name exactly BASELINE_DATABASE_NAME. Never prints the URL. */
export const assertLoopbackDatabase = (script) => {
  const raw = env('DATABASE_URL')
  if (!raw) fail(script, 'DATABASE_URL is not set')
  let url
  try {
    url = new URL(raw)
  } catch {
    fail(script, 'DATABASE_URL is not a URL')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) fail(script, 'DATABASE_URL is not a postgres URL')
  if (!LOOPBACK_HOSTS.has(url.hostname)) fail(script, `database host must be loopback, not ${url.hostname}`)
  if (url.searchParams.has('host')) fail(script, 'DATABASE_URL must not redirect the host with ?host=')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const expected = env('BASELINE_DATABASE_NAME')
  if (!expected) fail(script, 'BASELINE_DATABASE_NAME is not set; name the fixture database explicitly')
  if (name !== expected) fail(script, `DATABASE_URL names "${name}", BASELINE_DATABASE_NAME is "${expected}"`)
  return { host: url.hostname, port: url.port || '5432', name }
}

/** Local password sign-in, `POST /api/auth/session` (api/src/routes/auth-login.ts:59). No Origin header. */
export const apiSignIn = async (script, { email, password }) => {
  const response = await fetch(`${apiUrl()}/api/auth/session`, {
    body: JSON.stringify({ email, password }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok || !payload?.data?.token) {
    fail(script, `local sign-in refused: HTTP ${response.status} ${payload?.error?.code ?? ''}`.trim(), 3)
  }
  return payload.data.token
}

export const apiCall = async (token, method, path, body) => {
  const response = await fetch(`${apiUrl()}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    method,
  })
  const text = await response.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { status: response.status, json, chars: text.length, serverTiming: parseServerTiming(response.headers.get('server-timing')) }
}

// --- Request accounting ------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `/api/tasks/<uuid>/comments?limit=20` → `/api/tasks/:id/comments` plus the query, ids replaced. */
export const pathTemplate = (rawUrl) => {
  const url = new URL(rawUrl)
  const path = url.pathname.split('/').map((part) => {
    if (UUID.test(part)) return ':id'
    if (/^\d+$/.test(part)) return ':n'
    if (part.length >= 32 && /^[A-Za-z0-9_-]+$/.test(part)) return ':token'
    return part
  }).join('/')
  const query = [...url.searchParams.entries()]
    .map(([key, value]) => `${key}=${UUID.test(value) ? ':id' : value}`)
    .sort()
  return { path, query: query.join('&') }
}

/** `admission;dur=1.2, uoa;dur=0.0;desc="0 calls", db;dur=3.4;desc="2 queries", total;dur=9.9` (api/src/lib/request-timing.ts:25). */
export const parseServerTiming = (header) => {
  if (!header) return null
  const spans = {}
  for (const entry of header.split(',')) {
    const [name, ...params] = entry.trim().split(';')
    const dur = params.find((param) => param.startsWith('dur='))
    const desc = params.find((param) => param.startsWith('desc='))
    spans[name] = { ms: dur ? Number(dur.slice(4)) : null, ...(desc ? { desc: desc.slice(5).replace(/"/g, '') } : {}) }
  }
  return spans
}

const isApiRequest = (request) => {
  try {
    return new URL(request.url()).pathname.startsWith('/api/')
  } catch {
    return false
  }
}

/** How a request is known to be an event stream before it is answered: `url`, `accept`, or null. */
const streamByRequest = (request) => {
  if (/\/stream(?:$|\?)/.test(request.url())) return 'url'
  if ((request.headers().accept ?? '').includes('text/event-stream')) return 'accept'
  return null
}

// --- Periodic background requests ---------------------------------------------
//
// An open screen keeps telling the server it is there. These requests are not
// reads that open the screen, and they never stop, so they must not hold the
// counting window open. Every occurrence of a named one is periodic.
export const NAMED_PERIODIC = [
  { method: 'POST', path: '/api/knowledge-base/pages/:id/presence',
    source: 'admin/src/components/shared/presence/useCollaborationPresence.ts (PRESENCE_HEARTBEAT_MS)' },
  { method: 'POST', path: '/api/push-surfaces/heartbeat',
    source: 'admin/src/bridges/PushSurfacePresenceHeartbeat.tsx (on surface or focus change, then every 25 s)' },
  { method: 'POST', path: '/api/presence/heartbeat',
    source: 'admin/src/providers/PresenceProvider.tsx (on state change, then every 25 s)' },
]
const NAMED_PERIODIC_KEYS = new Set(NAMED_PERIODIC.map(({ method, path }) => `${method} ${path}`))

// Any other request template (method, path and query) that repeats on a steady
// interval: at least STEADY_MIN_COUNT starts, every gap at least
// STEADY_MIN_GAP_MS and within STEADY_TOLERANCE of the median gap. Its first
// occurrence still counts as a read that opens the screen; the repeats are periodic.
// Three starts are not enough: on dictator, boot-time refetches of
// GET /api/threads/activity (about 0.6 s apart) and the retries of a 503
// GET /api/billing/capability looked steady by chance.
const STEADY_MIN_COUNT = 4
const STEADY_MIN_GAP_MS = 1000
const STEADY_TOLERANCE = 0.2

export const PERIODIC_RULE = {
  named: NAMED_PERIODIC,
  namedRule: 'every occurrence of a named template is periodic',
  steadyRepeat: { minCount: STEADY_MIN_COUNT, minGapMs: STEADY_MIN_GAP_MS, tolerance: STEADY_TOLERANCE,
    rule: 'same method, path template and query, started at least minCount times, every gap >= minGapMs and '
      + 'within tolerance of the median gap; the first occurrence counts as a read, the repeats are periodic' },
  streams: 'event streams are never counted in total and never hold the window open. A stream is known by its URL '
    + '(/stream), its Accept header, or, new in v2, a text/event-stream response (streamBy: response-content-type); '
    + 'the first harness counted that last kind in total',
}

const templateKey = (record) => `${record.method} ${record.path}${record.query ? `?${record.query}` : ''}`
const periodicLabel = (record) => `${record.method} ${record.path}`

export const median = (values) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const isSteady = (starts) => {
  if (starts.length < STEADY_MIN_COUNT) return false
  const gaps = starts.slice(1).map((at, index) => at - starts[index])
  const typical = median(gaps)
  return gaps.every((gap) => gap >= STEADY_MIN_GAP_MS && Math.abs(gap - typical) <= typical * STEADY_TOLERANCE)
}

/**
 * Marks each record `periodic: 'named' | 'steady-repeat' | false`. Streams stay
 * `false`; they are excluded from every count anyway.
 */
export const classifyPeriodic = (records) => {
  const starts = new Map()
  for (const record of records) {
    if (record.stream) continue
    const key = templateKey(record)
    starts.set(key, [...(starts.get(key) ?? []), record.startedMs])
  }
  const seen = new Map()
  for (const record of records) {
    if (record.stream) {
      record.periodic = false
      continue
    }
    if (NAMED_PERIODIC_KEYS.has(periodicLabel(record))) {
      record.periodic = 'named'
      continue
    }
    const key = templateKey(record)
    const occurrence = (seen.get(key) ?? 0) + 1
    seen.set(key, occurrence)
    record.periodic = occurrence > 1 && isSteady(starts.get(key)) ? 'steady-repeat' : false
  }
  return records
}

/**
 * Counts every /api/ request a page makes while recording is on. Streams (SSE)
 * are listed apart and never hold up idle. Each finished request keeps its
 * method, path template, status, client timing and the server's Server-Timing.
 * Periodic requests (see PERIODIC_RULE) are tracked as they happen, so the
 * window can close on non-periodic quiet alone.
 */
export const trackApiRequests = (page) => {
  let recording = false
  let started = 0
  let lastNonPeriodicActivity = 0
  const records = []
  const open = new Map()
  const startsByKey = new Map()
  // Decided when the request starts, from what has been seen so far in this window.
  const livePeriodic = (record) => {
    if (NAMED_PERIODIC_KEYS.has(periodicLabel(record))) return true
    const starts = startsByKey.get(templateKey(record)) ?? []
    return starts.length > 1 && isSteady(starts)
  }
  page.on('request', (request) => {
    if (!recording || !isApiRequest(request)) return
    const template = pathTemplate(request.url())
    const streamBy = streamByRequest(request)
    const record = { method: request.method(), path: template.path, query: template.query,
      stream: streamBy !== null, streamBy, startedMs: Date.now() - started, status: null, failed: null,
      clientMs: null, serverTiming: null, responseChars: null }
    records.push(record)
    if (record.stream) return
    const key = templateKey(record)
    startsByKey.set(key, [...(startsByKey.get(key) ?? []), record.startedMs])
    const live = livePeriodic(record)
    if (!live) lastNonPeriodicActivity = Date.now()
    open.set(request, { record, live })
  })
  // An event stream read through fetch() may send no `Accept: text/event-stream`
  // (the document live lane, admin/src/facades/knowledge/presence-lane.ts:41). Its
  // response says what it is; from then on it is a stream like any other: not
  // counted in total and never holding the window open.
  page.on('response', (response) => {
    const entry = open.get(response.request())
    if (!entry) return
    if (!(response.headers()['content-type'] ?? '').includes('text/event-stream')) return
    open.delete(response.request())
    entry.record.stream = true
    entry.record.streamBy = 'response-content-type'
    entry.record.status = response.status()
    if (!entry.live) lastNonPeriodicActivity = Date.now()
  })
  const settle = async (request, failure) => {
    const entry = open.get(request)
    if (!entry) return
    open.delete(request)
    const { record, live } = entry
    if (!live) lastNonPeriodicActivity = Date.now()
    if (failure) {
      record.failed = failure
      return
    }
    const response = await request.response().catch(() => null)
    record.status = response?.status() ?? null
    const headers = response ? await response.allHeaders().catch(() => ({})) : {}
    record.serverTiming = parseServerTiming(headers['server-timing'])
    const timing = request.timing()
    record.clientMs = timing.responseEnd > 0 ? Math.round(timing.responseEnd - Math.max(0, timing.requestStart)) : null
    const length = Number(headers['content-length'])
    record.responseChars = Number.isFinite(length) ? length : null
  }
  const pending = new Set()
  const track = (promise) => {
    pending.add(promise)
    void promise.finally(() => pending.delete(promise))
  }
  page.on('requestfinished', (request) => track(settle(request, null)))
  page.on('requestfailed', (request) => track(settle(request, request.failure()?.errorText ?? 'failed')))
  return {
    start: () => {
      records.length = 0
      open.clear()
      startsByKey.clear()
      started = Date.now()
      lastNonPeriodicActivity = started
      recording = true
    },
    /** Stops recording; requests still open are kept with `status: null`. */
    stop: async () => {
      recording = false
      const openNonPeriodicAtStop = [...open.values()].filter(({ live }) => !live).length
      await Promise.allSettled([...pending])
      const summary = summarize(records.map((record) => ({ ...record })))
      open.clear()
      return { ...summary, openNonPeriodicAtStop }
    },
    inflight: () => open.size,
    inflightNonPeriodic: () => [...open.values()].filter(({ live }) => !live).length,
    lastActivityMs: () => Math.max(0, ...records.map((record) => record.startedMs)) + started,
    /** Wall-clock time of the last start or finish of a request not (yet) known to be periodic. */
    lastNonPeriodicActivityAt: () => lastNonPeriodicActivity,
    startedAt: () => started,
  }
}

export const summarize = (records) => {
  classifyPeriodic(records)
  const counted = records.filter((record) => !record.stream)
  const periodic = {}
  for (const record of counted) {
    if (!record.periodic) continue
    const label = periodicLabel(record)
    periodic[label] = (periodic[label] ?? 0) + 1
  }
  return {
    total: counted.length,
    totalExcludingPeriodic: counted.filter((record) => !record.periodic).length,
    periodic,
    streamsOpened: records.length - counted.length,
    streamsByResponseContentType: records.filter((record) => record.streamBy === 'response-content-type').length,
    requests: records,
  }
}

/**
 * The counting window after a screen's marker appeared: it closes when no
 * non-periodic /api/ request has started, finished or been open for `quietMs`
 * (measured from the marker at the earliest), or `settleMs` after the marker,
 * whichever comes first. Returns which one happened.
 */
export const waitForSettle = async (tracker, { markerAt, settleMs = 5000, quietMs = 1500 }) => {
  const deadline = markerAt + settleMs
  while (Date.now() < deadline) {
    if (tracker.inflightNonPeriodic() === 0) {
      const quietSince = Math.max(markerAt, tracker.lastNonPeriodicActivityAt())
      if (Date.now() - quietSince >= quietMs) return { end: 'quiet', endAt: Date.now() }
    }
    await new Promise((done) => setTimeout(done, 50))
  }
  return { end: 'settle', endAt: Date.now() }
}

/**
 * Idle: no unfinished non-stream /api/ request for `quietMs`. Returns whether it settled before `timeoutMs`.
 * With `ignorePeriodic`, periodic requests (PERIODIC_RULE) neither hold it open nor restart the quiet time.
 */
export const waitForApiIdle = async (tracker, { quietMs = 1500, timeoutMs = 60_000, ignorePeriodic = false } = {}) => {
  const deadline = Date.now() + timeoutMs
  if (ignorePeriodic) {
    while (Date.now() < deadline) {
      await new Promise((done) => setTimeout(done, 100))
      if (tracker.inflightNonPeriodic() > 0) continue
      if (Date.now() - tracker.lastNonPeriodicActivityAt() >= quietMs) return true
    }
    return false
  }
  let quietSince = tracker.inflight() === 0 ? Date.now() : null
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100))
    if (tracker.inflight() > 0) {
      quietSince = null
      continue
    }
    const lastStart = tracker.lastActivityMs()
    quietSince = Math.max(quietSince ?? Date.now(), lastStart)
    if (Date.now() - quietSince >= quietMs) return true
  }
  return false
}

// --- Browser -----------------------------------------------------------------

export const launchChromium = async () => {
  const { chromium } = await import('playwright-core')
  const executablePath = env('CHROMIUM_PATH')
  return chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true })
}

export const THEME = () => env('BASELINE_THEME', 'nessie')

/**
 * A context with the pinned theme and locale; `storageState` carries the session (memory only).
 * @param {import('playwright-core').Browser} browser
 * @param {{ viewport?: { width: number, height: number }, phone?: boolean, storageState?: any }} [options]
 */
export const newContext = async (browser, { viewport = { width: 1440, height: 900 }, phone = false,
  storageState } = {}) => {
  const context = await browser.newContext({
    colorScheme: 'light',
    deviceScaleFactor: phone ? 2 : 1,
    hasTouch: phone,
    isMobile: phone,
    locale: 'en-US',
    viewport,
    ...(storageState ? { storageState } : {}),
  })
  // admin/src/lib/theme-storage.ts:44 — the explicit theme pick.
  await context.addInitScript((theme) => {
    try { window.localStorage.setItem('nessie.theme.choice', theme) } catch { /* storage blocked */ }
  }, THEME())
  return context
}

/**
 * Sign in through the real local form (admin/src/pages/LoginPage.tsx:397-435):
 * `#local-login-email`, `#local-login-password`, the form's submit button, which
 * posts `POST /api/auth/session`. Returns the context's storage state in memory.
 */
export const signInThroughUi = async (browser, credentials) => {
  const context = await newContext(browser)
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  await page.goto(`${baseUrl()}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#local-login-email').fill(credentials.email)
  await page.locator('#local-login-password').fill(credentials.password)
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/session'
    && response.request().method() === 'POST')
  await page.locator('form.signin-section button[type="submit"]').click()
  const response = await answered
  if (response.status() !== 200) {
    const body = await response.json().catch(() => null)
    throw new Error(`sign-in refused: HTTP ${response.status()} ${body?.error?.code ?? ''}`.trim())
  }
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 })
  const state = await context.storageState()
  await context.close()
  return state
}

/**
 * The shell has settled: no route loading marker, no page-arrival hold
 * (admin/src/components/shared/PageArrival.tsx:228, styles.css:4925), and the
 * /api/ traffic it started is idle.
 */
export const waitForShell = async (page, tracker, { ignorePeriodic = false } = {}) => {
  await page.waitForFunction(() => !document.querySelector('[data-route-loading]')
    && !document.querySelector('.page-arrival[data-arrival="deciding"], .page-arrival[data-arrival="holding"]'),
  null, { timeout: 60_000 }).catch(() => undefined)
  return waitForApiIdle(tracker, { quietMs: 2000, timeoutMs: 60_000, ignorePeriodic })
}

/**
 * Notices a dev-server reload or any other full navigation of the page while a
 * sample is recorded. Sources:
 * - `Page.frameNavigated` over CDP for the main frame: one event per new
 *   document (a same-document pushState or replaceState is
 *   `Page.navigatedWithinDocument` instead, so the app's own routing is not one);
 * - Playwright's `framenavigated` for the main frame, kept as evidence (it also
 *   fires for same-document navigations);
 * - console output containing `[vite]` (the dev client announces a lost
 *   connection and a reload);
 * - `performance.timeOrigin` read at `markDocument()` and at `stop()`: a new
 *   document has a new one.
 */
export const watchNavigations = async (page) => {
  let recording = false
  let started = 0
  let documentOrigin = null
  const documentNavigations = []
  const framenavigated = []
  const viteConsole = []
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.enable')
  cdp.on('Page.frameNavigated', ({ frame, type }) => {
    if (!recording || frame.parentId) return
    documentNavigations.push({ atMs: Date.now() - started, url: frame.url, type: type ?? null })
  })
  page.on('framenavigated', (frame) => {
    if (!recording || frame !== page.mainFrame()) return
    framenavigated.push({ atMs: Date.now() - started, url: frame.url() })
  })
  page.on('console', (message) => {
    if (!recording) return
    const text = message.text()
    if (text.includes('[vite]')) viteConsole.push({ atMs: Date.now() - started, type: message.type(), text: text.slice(0, 300) })
  })
  const timeOrigin = () => page.evaluate(() => performance.timeOrigin).catch(() => null)
  return {
    start: () => {
      documentNavigations.length = 0
      framenavigated.length = 0
      viteConsole.length = 0
      documentOrigin = null
      started = Date.now()
      recording = true
    },
    startedAt: () => started,
    /** Remembers the document the sample is about; call it once that document has loaded. */
    markDocument: async () => {
      documentOrigin = await timeOrigin()
    },
    /**
     * Stops recording. `expectedDocumentNavigations` is 1 for a direct load (its own
     * page.goto) and 0 for in-app navigation. Returns the evidence and the reasons
     * the sample is invalid, if any.
     */
    stop: async ({ expectedDocumentNavigations }) => {
      const finalOrigin = await timeOrigin()
      recording = false
      const reasons = []
      if (documentNavigations.length !== expectedDocumentNavigations) {
        reasons.push(`document-navigation: ${documentNavigations.length} full navigation(s), expected ${expectedDocumentNavigations}`)
      }
      if (viteConsole.length > 0) reasons.push(`vite-console: ${viteConsole.length} [vite] message(s)`)
      const documentChanged = documentOrigin !== null && finalOrigin !== null && documentOrigin !== finalOrigin
      if (documentChanged) reasons.push('document-changed: performance.timeOrigin differs at the end of the window')
      return {
        documentNavigations: documentNavigations.map((entry) => ({ ...entry })),
        expectedDocumentNavigations,
        framenavigated: framenavigated.map((entry) => ({ ...entry })),
        viteConsole: viteConsole.map((entry) => ({ ...entry })),
        documentChanged,
        reasons,
      }
    },
  }
}

/** Client-side navigation through the app's own router (createBrowserRouter listens to popstate). */
export const navigateInApp = async (page, path) => {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  }, path)
}
