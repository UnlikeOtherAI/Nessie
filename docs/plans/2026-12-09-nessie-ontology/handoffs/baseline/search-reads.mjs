// Ontology step 0 baseline: reads and server time for one human message search and one Docs search
// (README.md). Driven through the UI so the client's fan-out is counted:
//
//   topBar      — the query typed into the shell's search box (admin/src/layouts/admin-shell/TopBarSearch.tsx:89,
//                 `useGlobalSearch`), from a settled neutral route;
//   resultsPage — the full results page, /search?query=…&mode=fulltext (router.tsx:562, SearchPage.tsx),
//                 opened by the app's own router from a settled neutral route.
//
// Both fire the nine reads of `useGlobalSearch` (admin/src/facades/search/hooks.ts:145-295), among them
// GET /api/messages/search (full text, :205-210) and POST /api/knowledge-base/search (keyword, :228-237).
// At a8aa75e0ba the Docs section has no search box of its own: the browser reaches the Docs search route
// only through that global search (and the editor's [[ autocomplete). `--direct` adds, or a UI failure falls
// back to, plain HTTP calls of the two routes, labelled `direct-http`. Writes search/search-reads.json.
import { join } from 'node:path'

import {
  apiCall, apiSignIn, baseUrl, env, fail, launchChromium, loadFixture, loadMemberCredentials, navigateInApp,
  newContext, outDir, runHeader, signInThroughUi, trackApiRequests, waitForApiIdle, waitForShell, writeJson,
} from './baseline-lib.mjs'

const SCRIPT = 'search-reads'
const fixture = loadFixture(SCRIPT)
const credentials = loadMemberCredentials(SCRIPT)
const out = outDir(SCRIPT, 'search')
const query = env('BASELINE_SEARCH_QUERY', fixture.searchTerm)
const neutralPath = env('BASELINE_NEUTRAL_PATH', '/settings/appearance')
const alsoDirect = process.argv.includes('--direct')

const isMessageSearch = (request) => request.method === 'GET' && request.path === '/api/messages/search'
const isDocsSearch = (request) => request.method === 'POST' && request.path === '/api/knowledge-base/search'

const describe = (summary) => {
  const pick = (match) => summary.requests.filter(match).map((request) => ({
    query: request.query, status: request.status, clientMs: request.clientMs,
    serverTotalMs: request.serverTiming?.total?.ms ?? null, serverTiming: request.serverTiming,
  }))
  const serverTotal = summary.requests.reduce((sum, request) => sum + (request.serverTiming?.total?.ms ?? 0), 0)
  return { total: summary.total, streamsOpened: summary.streamsOpened, serverTotalMsSum: Math.round(serverTotal),
    messageSearch: pick(isMessageSearch), docsSearch: pick(isDocsSearch), requests: summary.requests }
}

const settled = async (browser, storageState) => {
  const context = await newContext(browser, { storageState })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const tracker = trackApiRequests(page)
  tracker.start()
  await page.goto(`${baseUrl()}${neutralPath}`, { waitUntil: 'domcontentloaded' })
  const shellSettled = await waitForShell(page, tracker)
  await tracker.stop()
  return { context, page, tracker, shellSettled }
}

const topBar = async (browser, storageState) => {
  const { context, page, tracker, shellSettled } = await settled(browser, storageState)
  try {
    // TopBarSearch.tsx:174-201: input.admin-topbar-search-input, role combobox.
    const input = page.locator('input.admin-topbar-search-input').first()
    await input.waitFor({ state: 'visible', timeout: 30_000 })
    tracker.start()
    await input.fill(query)
    // useGlobalSearch debounces 250 ms (hooks.ts:21); wait for the first read, then for quiet.
    await page.waitForRequest((request) => new URL(request.url()).pathname.startsWith('/api/'), { timeout: 15_000 })
      .catch(() => undefined)
    const idle = await waitForApiIdle(tracker, { quietMs: 2000, timeoutMs: 60_000 })
    return { mode: 'ui: top bar search box', shellSettled, idle, ...describe(await tracker.stop()) }
  } finally {
    await context.close()
  }
}

const resultsPage = async (browser, storageState) => {
  const { context, page, tracker, shellSettled } = await settled(browser, storageState)
  try {
    tracker.start()
    await navigateInApp(page, `/search?${new URLSearchParams({ query, mode: 'fulltext' })}`)
    await page.waitForRequest((request) => new URL(request.url()).pathname === '/api/messages/search', { timeout: 30_000 })
      .catch(() => undefined)
    const idle = await waitForApiIdle(tracker, { quietMs: 2000, timeoutMs: 60_000 })
    return { mode: 'ui: /search results page', shellSettled, idle, finalUrl: page.url(), ...describe(await tracker.stop()) }
  } finally {
    await context.close()
  }
}

// The same two reads the UI makes, with the UI's parameters, one at a time.
const directHttp = async (label) => {
  const token = await apiSignIn(SCRIPT, credentials)
  const message = await apiCall(token, 'GET', `/api/messages/search?${new URLSearchParams({
    query, mode: 'fulltext', limit: '20' })}`)
  const docs = await apiCall(token, 'POST', '/api/knowledge-base/search', { query, mode: 'keyword', limit: 20 })
  const shape = (result) => ({ status: result.status, chars: result.chars, serverTiming: result.serverTiming,
    hits: Array.isArray(result.json?.data) ? result.json.data.length : null })
  return { mode: `direct-http (${label})`, total: 2, messageSearch: shape(message), docsSearch: shape(docs) }
}

/** @type {any[]} */
const measurements = []
const browser = await launchChromium()
try {
  const storageState = await signInThroughUi(browser, credentials).catch((error) => fail(SCRIPT, error.message, 3))
  for (const measure of [topBar, resultsPage]) {
    try {
      measurements.push(await measure(browser, storageState))
    } catch (error) {
      measurements.push({ mode: measure.name, error: error instanceof Error ? error.message : String(error) })
    }
  }
} finally {
  await browser.close()
}
const uiFailed = measurements.every((measurement) => measurement.error)
if (alsoDirect || uiFailed) measurements.push(await directHttp(uiFailed ? 'fallback: the UI runs failed' : 'requested'))

const file = join(out, 'search-reads.json')
writeJson(file, { ...runHeader(import.meta.url, { script: SCRIPT }), query, neutralPath, measurements })
for (const measurement of measurements) {
  console.log(`${measurement.mode}: ${measurement.error ? `ERROR ${measurement.error}` : `${measurement.total} /api/ reads`}`)
}
console.log(`wrote ${file}`)
