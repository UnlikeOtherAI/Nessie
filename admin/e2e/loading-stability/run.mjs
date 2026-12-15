// Loading stability: does a screen move while its reads arrive?
//
// Every API read is held for its own deterministic delay (spread between
// LOADING_E2E_MIN_MS and LOADING_E2E_MAX_MS, keyed by path), so the reads on
// one screen land one after another the way they do on a slow connection.
// Chrome's own layout-shift entries are collected from the first paint until
// the network has been quiet for a while. A screen whose placeholders hold the
// size of what replaces them scores zero; a "Loading…" line that becomes a
// table scores its full height.
//
// Each route is measured in a fresh browser context, so nothing is restored
// from the device's saved reads: this is the first visit, the worst case. A
// warm-up pass first makes the source server compile every route, so its
// compile time is never measured as a read.
//
// Usage (local only — UI suites never run in CI):
//   DATABASE_URL=... pnpm --filter @nessie/admin test:e2e:loading-stability
// Env: LOADING_E2E_ROUTES=comma,separated,substrings  LOADING_E2E_VIEWPORT=desktop|phone
//      LOADING_E2E_MAX_SCORE (default 0.01)  LOADING_E2E_OUTPUT=<dir>
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { call } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedLoadingTeam } from './seed.mjs'

const MIN_MS = Number(process.env.LOADING_E2E_MIN_MS ?? 150)
const MAX_MS = Number(process.env.LOADING_E2E_MAX_MS ?? 1300)
const QUIET_MS = 1500
const SETTLE_LIMIT_MS = 20_000
const MAX_SCORE = Number(process.env.LOADING_E2E_MAX_SCORE ?? 0.01)
const VIEWPORT = process.env.LOADING_E2E_VIEWPORT?.trim() || 'desktop'
const MODE = process.env.LOADING_E2E_MODE?.trim() === 'cold' ? 'cold' : 'navigate'
const OUTPUT = process.env.LOADING_E2E_OUTPUT?.trim() || join(tmpdir(), 'nessie-loading-stability')
const ONLY = (process.env.LOADING_E2E_ROUTES ?? '').split(',').map((part) => part.trim()).filter(Boolean)

const hash = (text) => {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619)
  return (value >>> 0) / 4294967296
}
const delayFor = (url) => Math.round(MIN_MS + (MAX_MS - MIN_MS) * hash(new URL(url).pathname))

// Runs in the page before any app script: record every shift that was not
// caused by the person, with the elements Chrome says moved and how far.
const observeShifts = () => {
  const describe = (node) => {
    if (!(node instanceof Element)) return node?.nodeName ?? 'unknown'
    const named = node.closest('[data-testid],[aria-label],[data-skeleton],[data-route-loading],h1,h2,section,main,nav')
    const own = `${node.tagName.toLowerCase()}${node.classList.length ? `.${[...node.classList].slice(0, 3).join('.')}` : ''}`
    const label = named && named !== node
      ? ` in ${named.tagName.toLowerCase()}${named.getAttribute('data-testid') ? `[data-testid=${named.getAttribute('data-testid')}]` : ''}${named.getAttribute('aria-label') ? `[aria-label="${named.getAttribute('aria-label')}"]` : ''}`
      : ''
    const text = (node.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 48)
    return `${own}${label}${text ? ` "${text}"` : ''}`
  }
  window.__loadingShifts = []
  // Chrome tracks a node, so a heading that is unmounted with its placeholder
  // and mounted again lower down is not a "shift" to it — but it is to a
  // person. Landmarks are therefore also followed by what they say: a
  // heading, a tab strip, a table head or a footer that appears at one height
  // and later at another has jumped, whichever node drew it.
  window.__landmarks = {}
  const LANDMARKS = 'h1,h2,h3,thead,[role="tablist"],.admin-page-footer,[data-testid]'
  const sample = () => {
    const now = Math.round(performance.now())
    // The stack keeps the screen being left mounted; only the current layer
    // is what the person is looking at.
    const scope = document.querySelector('[data-phone-navigation-layer="current"]') ?? document
    const seen = {}
    for (const element of scope.querySelectorAll(LANDMARKS)) {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0 || rect.bottom < 0 || rect.top > innerHeight) continue
      // Laid out but not painted is not seen moving.
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const text = (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
      const base = `${element.tagName.toLowerCase()}${element.getAttribute('data-testid') ? `[${element.getAttribute('data-testid')}]` : ''} "${text}"`
      // Six rows each saying "Idle" are six landmarks, told apart by order.
      seen[base] = (seen[base] ?? 0) + 1
      const key = seen[base] === 1 ? base : `${base} #${seen[base]}`
      const track = window.__landmarks[key] ?? (window.__landmarks[key] = [])
      const last = track[track.length - 1]
      const y = Math.round(rect.top)
      const x = Math.round(rect.left)
      if (!last || Math.abs(last.y - y) > 2 || Math.abs(last.x - x) > 2) track.push({ at: now, x, y })
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.hadRecentInput) continue
      // Whether the shift touched the screen being opened, rather than the
      // shell around it (the sidebar has its own menu-loading gates) or the
      // screen being left as the stack tears it down.
      const layer = document.querySelector('[data-phone-navigation-layer="current"]')
      window.__loadingShifts.push({
        at: Math.round(entry.startTime),
        inScreen: !layer || (entry.sources ?? []).some((source) => source.node && layer.contains(source.node)),
        sources: (entry.sources ?? []).map((source) => ({
          dy: Math.round(source.currentRect.y - source.previousRect.y),
          dh: Math.round(source.currentRect.height - source.previousRect.height),
          node: describe(source.node),
        })),
        value: entry.value,
      })
    }
  }).observe({ buffered: true, type: 'layout-shift' })
}

const routesFor = async (seed) => {
  const agents = await call('/api/v1/agents', { token: seed.token }).catch(() => [])
  const agent = Array.isArray(agents) ? agents[0] : agents?.items?.[0]
  return [
    '/projects',
    '/projects/directory',
    `/projects/${seed.project.id}`,
    '/admin/agents',
    agent ? `/admin/agents/${agent.id}` : null,
    '/admin/apps',
    '/admin/agent-store',
    '/admin/automations',
    '/admin/computers',
    '/admin/connections',
    '/admin/people',
    '/admin/teams',
    '/admin/models',
    '/admin/organisation',
    '/admin/overview',
    '/admin/usage',
    '/admin/keys',
    '/admin/security',
    '/admin/personal/profile',
    '/admin/personal/notifications',
    '/admin/personal/accounts',
    '/dev',
    '/threads',
    '/unread-messages',
    '/alerts',
    '/search',
    '/news',
    '/comms/inbox',
    '/comms/customers',
    '/comms/outreach',
    '/comms/newsletter',
    '/comms/saved-replies',
    // Channels and Docs restore from the device's saved reads and are measured
    // by their own gates (test:e2e:read-cache, test:e2e:channel-menu-loading).
  ].filter(Boolean).filter((path) => ONLY.length === 0 || ONLY.some((part) => path.includes(part)))
}

// Holds every API read for its own delay and counts what is still in flight,
// so "settled" means the network has gone quiet rather than a fixed sleep.
const delayedReads = () => {
  const state = { hold: true, inFlight: 0, lastChange: Date.now(), total: 0 }
  const handler = async (route) => {
    const request = route.request()
    if (!['fetch', 'xhr'].includes(request.resourceType())) return route.continue()
    // The event stream never completes; holding it would keep "in flight" forever.
    if (new URL(request.url()).pathname.endsWith('/events/stream')) return route.continue()
    state.total += 1
    state.inFlight += 1
    state.lastChange = Date.now()
    try {
      if (state.hold) await new Promise((done) => { setTimeout(done, delayFor(request.url())) })
      await route.continue()
    } catch {
      // The page navigated away or closed while the read was held.
    } finally {
      state.inFlight -= 1
      state.lastChange = Date.now()
    }
  }
  return { handler, state }
}

const settle = async (page, state) => {
  const started = Date.now()
  while (Date.now() - started < SETTLE_LIMIT_MS) {
    if (state.inFlight === 0 && Date.now() - state.lastChange >= QUIET_MS) return true
    await page.waitForTimeout(100)
  }
  return false
}

// `navigate` (the default) is what a person does all day: the app is already
// up, and they open a screen whose reads have not been made this session.
// `cold` loads the whole app at the route, shell and all, with nothing saved.
const START_PATH = '/admin/personal/appearance'

// A screen's heading, tried in this order: the title of a screen that opens as
// a dialog on a wide layout (News), the current layer's h1, any h1. Runs in the
// page, so it is passed into each evaluate rather than closed over.
const SCREEN_HEADINGS = ['[role="dialog"] :is(h1, h2)', '[data-phone-navigation-layer="current"] h1', 'h1']
const headingText = (selectors) => {
  for (const selector of selectors) {
    const element = document.querySelector(selector)
    if (element) return element.textContent
  }
  return null
}

const arrive = async (page, reads, path) => {
  if (MODE === 'cold') {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    return
  }
  reads.state.hold = false
  // A source server busy compiling can miss one start; that is the harness,
  // not the screen being measured, so it gets one more try.
  for (let attempt = 1; ; attempt += 1) {
    await page.goto(`${ADMIN_URL}${START_PATH}`, { waitUntil: 'domcontentloaded' })
    const started = await page.locator('h1').first().waitFor({ timeout: 60_000 }).then(() => true, () => false)
    if (started) break
    if (attempt >= 2) throw new Error(`the start page ${START_PATH} never drew its heading`)
  }
  await settle(page, reads.state)
  reads.state.hold = true
  reads.state.total = 0
  const before = await page.evaluate(headingText, SCREEN_HEADINGS)
  await page.evaluate((next) => {
    window.__loadingShifts = []
    window.__landmarks = {}
    // The same history push a Link performs, then the popstate the router reads.
    window.history.pushState({}, '', next)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  reads.state.lastChange = Date.now()
  await page.waitForFunction(({ previous, selectors }) => {
    for (const selector of selectors) {
      const element = document.querySelector(selector)
      if (element) return element.textContent !== previous
    }
    return false
  }, { previous: before, selectors: SCREEN_HEADINGS }, { timeout: 30_000 }).catch(() => {})
}

const measure = async (browser, seed, path) => {
  const reads = delayedReads()
  const context = await openViewportContext(browser, { name: VIEWPORT, route: reads.handler, token: seed.token })
  const { page, errors } = await context.newPage()
  await page.addInitScript(observeShifts)
  try {
    await arrive(page, reads, path)
    const settled = await settle(page, reads.state)
    // A measurement of a screen that never drew is not a zero, it is a failure.
    const heading = await page.evaluate(headingText, SCREEN_HEADINGS)
    const { landmarks, shifts } = await page.evaluate(() => ({
      landmarks: window.__landmarks,
      shifts: window.__loadingShifts,
    }))
    // `cold` loads the shell with the screen, so every shift is the screen's.
    const score = shifts
      .filter((shift) => MODE === 'cold' || shift.inScreen)
      .reduce((sum, shift) => sum + shift.value, 0)
    // Vertical only: a phone push slides the layer sideways, which is motion,
    // not a jump, and Chrome's own score ignores transforms for the same reason.
    const jumps = Object.entries(landmarks)
      .filter(([, track]) => track.some((point, index) => index > 0 && Math.abs(point.y - track[index - 1].y) > 2))
      .map(([key, track]) => ({ key, track }))
    return {
      errors,
      heading,
      jumps,
      path,
      reads: reads.state.total,
      score: Number(score.toFixed(4)),
      settled,
      shifts,
    }
  } finally {
    await context.close()
  }
}

// The live event stream and the presence heartbeat keep the network busy for
// good, so "network idle" never comes; quiet API reads are the signal instead.
const warm = async (browser, seed, paths) => {
  const reads = delayedReads()
  reads.state.hold = false
  const context = await openViewportContext(browser, { name: VIEWPORT, route: reads.handler, token: seed.token })
  const { page } = await context.newPage()
  for (const path of paths) {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('h1').first().waitFor({ timeout: 60_000 }).catch(() => {})
    await settle(page, reads.state)
  }
  await context.close()
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(OUTPUT, { recursive: true })
  const seed = await seedLoadingTeam(api)
  const paths = await routesFor(seed)
  assert.ok(paths.length > 0, 'LOADING_E2E_ROUTES matched no route')
  await warm(browser, seed, paths)
  const results = []
  for (const path of paths) {
    const result = await measure(browser, seed, path)
    results.push(result)
    process.stdout.write(`${result.score.toFixed(4).padStart(8)}  ${String(result.jumps.length).padStart(3)} jumps  ${result.settled ? '' : '(unsettled) '}${path}\n`)
  }
  results.sort((a, b) => b.score - a.score || b.jumps.length - a.jumps.length)
  const report = join(OUTPUT, `report-${MODE}-${VIEWPORT}.json`)
  const summary = { maxMs: MAX_MS, minMs: MIN_MS, mode: MODE, results, viewport: VIEWPORT }
  await writeFile(report, JSON.stringify(summary, null, 2))
  process.stdout.write(`\nReport: ${report}\n`)
  const blank = results.filter((result) => !result.heading || result.reads === 0)
  assert.deepEqual(blank.map((result) => result.path), [], 'screens that never drew a heading or read anything')
  const moving = results.filter((result) => result.score > MAX_SCORE || result.jumps.length > 0)
  assert.deepEqual(moving.map((result) => `${result.path} score ${result.score}, ${result.jumps.length} jumps`), [],
    `screens moved while loading (layout-shift score above ${MAX_SCORE}, or a landmark changed position)`)
} finally {
  await browser.close()
  await stopProcess(admin)
  await stopProcess(api)
}
