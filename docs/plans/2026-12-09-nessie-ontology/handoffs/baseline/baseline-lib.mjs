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

const isStream = (request) => /\/stream(?:$|\?)/.test(request.url())
  || (request.headers().accept ?? '').includes('text/event-stream')

/**
 * Counts every /api/ request a page makes while recording is on. Streams (SSE)
 * are listed apart and never hold up idle. Each finished request keeps its
 * method, path template, status, client timing and the server's Server-Timing.
 */
export const trackApiRequests = (page) => {
  let recording = false
  let started = 0
  const records = []
  const open = new Map()
  page.on('request', (request) => {
    if (!recording || !isApiRequest(request)) return
    const template = pathTemplate(request.url())
    const record = { method: request.method(), path: template.path, query: template.query,
      stream: isStream(request), startedMs: Date.now() - started, status: null, failed: null,
      clientMs: null, serverTiming: null, responseChars: null }
    records.push(record)
    if (!record.stream) open.set(request, record)
  })
  const settle = async (request, failure) => {
    const record = open.get(request)
    if (!record) return
    open.delete(request)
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
      started = Date.now()
      recording = true
    },
    /** Stops recording; requests still open are kept with `status: null`. */
    stop: async () => {
      recording = false
      await Promise.allSettled([...pending])
      const summary = summarize(records.map((record) => ({ ...record })))
      open.clear()
      return summary
    },
    inflight: () => open.size,
    lastActivityMs: () => Math.max(0, ...records.map((record) => record.startedMs)) + started,
  }
}

export const summarize = (records) => {
  const counted = records.filter((record) => !record.stream)
  return {
    total: counted.length,
    streamsOpened: records.length - counted.length,
    requests: records,
  }
}

/** Idle: no unfinished non-stream /api/ request for `quietMs`. Returns whether it settled before `timeoutMs`. */
export const waitForApiIdle = async (tracker, { quietMs = 1500, timeoutMs = 60_000 } = {}) => {
  const deadline = Date.now() + timeoutMs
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
export const waitForShell = async (page, tracker) => {
  await page.waitForFunction(() => !document.querySelector('[data-route-loading]')
    && !document.querySelector('.page-arrival[data-arrival="deciding"], .page-arrival[data-arrival="holding"]'),
  null, { timeout: 60_000 }).catch(() => undefined)
  return waitForApiIdle(tracker, { quietMs: 2000, timeoutMs: 60_000 })
}

/** Client-side navigation through the app's own router (createBrowserRouter listens to popstate). */
export const navigateInApp = async (page, path) => {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  }, path)
}
