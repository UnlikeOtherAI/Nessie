// Ontology step 0 baseline: /api/ reads to open the five screens research F §4.5 counted,
// plus the "Before" pictures of document Y's backlinks panel for step 1 (README.md).
//
// Headless Chromium through playwright-core. Signs in once through the local
// password form, keeps the session in memory, and for each screen and mode
// takes BASELINE_SAMPLES valid samples (default 3), each in a fresh context:
//   in-app: the shell settles on a neutral route (BASELINE_NEUTRAL_PATH), a quiet
//     pre-window is recorded so shell polling can be told apart, then the app's
//     own router opens the screen;
//   direct: the screen is loaded directly, shell included.
// The counting window ends when non-periodic /api/ requests have been quiet for
// BASELINE_QUIET_MS after the screen's marker appeared, or BASELINE_SETTLE_MS
// after the marker, whichever is first. Periodic requests (presence and
// heartbeat POSTs, steady repeats; PERIODIC_RULE in baseline-lib.mjs) are
// counted apart and never hold the window open. A sample with a full navigation
// (a dev-server reload included) or `[vite]` console output is invalid and is
// retaken, up to BASELINE_MAX_ATTEMPTS per screen and mode.
// Writes ui/screens.json and the PNGs to BASELINE_OUT_DIR, never to the repository.
import { join } from 'node:path'

import {
  assertLoopbackDatabase, baseUrl, env, fail, launchChromium, loadFixture, loadMemberCredentials, median, navigateInApp,
  newContext, outDir, PERIODIC_RULE, runHeader, signInThroughUi, THEME, trackApiRequests, waitForSettle, waitForShell,
  watchNavigations, writeJson,
} from './baseline-lib.mjs'

const SCRIPT = 'ui-capture'
const HARNESS = 'ui-capture/v2 (periodic requests apart, settle window, reload rejection, repeated samples)'
const fixture = loadFixture(SCRIPT)
const credentials = loadMemberCredentials(SCRIPT)
const out = outDir(SCRIPT, 'ui')
const neutralPath = env('BASELINE_NEUTRAL_PATH', '/settings/appearance')
const preWindowMs = Number(env('BASELINE_PRE_WINDOW_MS', '3000'))
const settleMs = Number(env('BASELINE_SETTLE_MS', '5000'))
const quietMs = Number(env('BASELINE_QUIET_MS', '1500'))
const samplesWanted = Number(env('BASELINE_SAMPLES', '3'))
const maxAttempts = Number(env('BASELINE_MAX_ATTEMPTS', String(samplesWanted * 3)))
const MARKER_TIMEOUT_MS = 45_000
const VIEWPORT = { width: 1440, height: 900 }

// Each screen's URL is the admin route (admin/src/router.tsx, router-clients-routes.tsx); the marker
// is what a person sees once it has opened.
const SCREENS = [
  { id: 'ticket', path: fixture.screens.ticket, route: 'admin/src/router.tsx:330 (?task= read at pages/project/ProjectView.tsx:72)',
    marker: (page) => page.getByText(fixture.ticket.title, { exact: false }).first() },
  { id: 'document', path: fixture.screens.document, route: 'admin/src/router.tsx:382 (navigation/knowledge-document-path.ts:2)',
    marker: (page) => page.locator('button', { hasText: /Linked from \(\d+\)/i }).first() },
  { id: 'channel', path: fixture.screens.channel, route: 'admin/src/router.tsx:295',
    marker: (page) => page.getByText('Finance wants a heads-up', { exact: false }).first() },
  { id: 'clientConversation', path: fixture.screens.clientConversation, route: 'admin/src/router-clients-routes.tsx:48',
    marker: (page) => page.getByText('Please confirm the credit note amount', { exact: false }).first() },
  { id: 'agent', path: fixture.screens.agent, route: 'admin/src/router.tsx:409 (About is the default tab, AgentPage.tsx:63-66)',
    marker: (page) => page.locator('[data-testid="agent-tab-about"]').first() },
]
const only = env('BASELINE_SCREENS')?.split(',').map((id) => id.trim()).filter(Boolean)
const selectedScreens = only ? SCREENS.filter((screen) => only.includes(screen.id)) : SCREENS
if (selectedScreens.length === 0) fail(SCRIPT, `BASELINE_SCREENS names no known screen (${SCREENS.map((s) => s.id).join(', ')})`)

// A fresh tab opens /api/events/stream without Last-Event-ID, so the server replays
// every retained realtime event the member may receive (listRealtimeEventsAfter in
// packages/runtime/src/realtime.ts, 24 h retention, capped at 5,000). Each replayed
// `thread.read`, written whenever the member opens the channel, invalidates channel
// and thread-activity reads, so a direct load's count grows with that backlog.
// In-app samples absorb the replay while the shell settles. Read-only and
// optional: it needs DATABASE_URL and BASELINE_DATABASE_NAME.
const openBacklogReader = async () => {
  if (!env('DATABASE_URL')) return null
  assertLoopbackDatabase(SCRIPT)
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient()
  const { organizationId, teamId } = fixture
  const memberId = fixture.users.member.id
  return {
    read: async () => {
      const rows = await prisma.$queryRaw`
        SELECT event_type, count(*)::int AS n FROM realtime_events
        WHERE organization_id = ${organizationId}::uuid
          AND (recipient_user_id = ${memberId}::uuid OR team_id = ${teamId}::uuid
            OR channel_id IN (SELECT channel_id FROM channel_members WHERE user_id = ${memberId}::uuid))
        GROUP BY event_type ORDER BY event_type`
      const byType = Object.fromEntries(rows.map((row) => [row.event_type, row.n]))
      return { events: rows.reduce((sum, row) => sum + row.n, 0), byType }
    },
    close: () => prisma.$disconnect(),
  }
}
const backlog = await openBacklogReader()

/** Wall-clock time the marker became visible, or null. */
const waitForMarker = async (locator) => {
  try {
    await locator.waitFor({ state: 'visible', timeout: MARKER_TIMEOUT_MS })
    return Date.now()
  } catch {
    return null
  }
}

const background = (preWindow) => new Set(preWindow.requests.map((request) => `${request.method} ${request.path}`))

/** Closes the counting window and returns the fields every sample shares. */
const closeWindow = async ({ page, tracker, navigation, windowStart, markerAt }) => {
  const settled = markerAt === null
    ? { end: 'no-marker', endAt: Date.now() }
    : await waitForSettle(tracker, { markerAt, quietMs, settleMs })
  const result = await tracker.stop()
  const navigated = await navigation.stop({ expectedDocumentNavigations: 1 })
  const window = {
    startAtSampleMs: windowStart - navigation.startedAt(),
    end: settled.end,
    settleMs,
    quietMs,
    markerAtMs: markerAt === null ? null : markerAt - windowStart,
    endAtMs: settled.endAt - windowStart,
    openNonPeriodicAtEnd: result.openNonPeriodicAtStop,
  }
  const invalidReasons = [...navigated.reasons, ...(markerAt === null ? ['marker-not-seen'] : [])]
  return { result, window, navigation: navigated, invalidReasons, finalUrl: page.url() }
}

const measureInApp = async (browser, storageState, screen) => {
  const context = await newContext(browser, { storageState, viewport: VIEWPORT })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const tracker = trackApiRequests(page)
  const navigation = await watchNavigations(page)
  try {
    navigation.start()
    tracker.start()
    await page.goto(`${baseUrl()}${neutralPath}`, { waitUntil: 'domcontentloaded' })
    await navigation.markDocument()
    const shellSettled = await waitForShell(page, tracker, { ignorePeriodic: true })
    const shell = await tracker.stop()
    tracker.start()
    await page.waitForTimeout(preWindowMs)
    const preWindow = await tracker.stop()
    tracker.start()
    const windowStart = tracker.startedAt()
    await navigateInApp(page, screen.path)
    const markerAt = await waitForMarker(screen.marker(page))
    const closed = await closeWindow({ page, tracker, navigation, windowStart, markerAt })
    const polling = background(preWindow)
    const requests = closed.result.requests.map((request) => ({
      ...request, alsoInPreWindow: polling.has(`${request.method} ${request.path}`),
    }))
    const invalidReasons = [...closed.invalidReasons, ...(shellSettled ? [] : ['shell-not-settled'])]
    return {
      mode: 'in-app navigation after the shell settled',
      neutralPath, shellSettled, shellRequests: shell.total, preWindowMs, preWindowRequests: preWindow.total,
      markerSeen: markerAt !== null, idle: closed.window.end === 'quiet', finalUrl: closed.finalUrl,
      total: closed.result.total,
      totalExcludingPreWindowTemplates: requests.filter((request) => !request.stream && !request.alsoInPreWindow).length,
      totalExcludingPeriodic: closed.result.totalExcludingPeriodic,
      periodic: closed.result.periodic,
      streamsOpened: closed.result.streamsOpened,
      streamsByResponseContentType: closed.result.streamsByResponseContentType,
      window: closed.window,
      navigation: closed.navigation,
      valid: invalidReasons.length === 0,
      invalidReasons,
      requests,
    }
  } finally {
    await context.close()
  }
}

const measureDirectLoad = async (browser, storageState, screen) => {
  const context = await newContext(browser, { storageState, viewport: VIEWPORT })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const tracker = trackApiRequests(page)
  const navigation = await watchNavigations(page)
  try {
    navigation.start()
    tracker.start()
    const windowStart = tracker.startedAt()
    await page.goto(`${baseUrl()}${screen.path}`, { waitUntil: 'domcontentloaded' })
    await navigation.markDocument()
    const markerAt = await waitForMarker(screen.marker(page))
    const closed = await closeWindow({ page, tracker, navigation, windowStart, markerAt })
    return {
      mode: 'direct load, shell included',
      markerSeen: markerAt !== null, idle: closed.window.end === 'quiet', finalUrl: closed.finalUrl,
      total: closed.result.total,
      totalExcludingPeriodic: closed.result.totalExcludingPeriodic,
      periodic: closed.result.periodic,
      streamsOpened: closed.result.streamsOpened,
      streamsByResponseContentType: closed.result.streamsByResponseContentType,
      window: closed.window,
      navigation: closed.navigation,
      valid: closed.invalidReasons.length === 0,
      invalidReasons: closed.invalidReasons,
      requests: closed.result.requests,
    }
  } finally {
    await context.close()
  }
}

const COUNTS = ['total', 'totalExcludingPeriodic', 'totalExcludingPreWindowTemplates', 'streamsOpened',
  'streamsByResponseContentType']

const medians = (samples) => {
  const summary = {}
  for (const field of COUNTS) {
    const values = samples.map((sample) => sample[field]).filter((value) => typeof value === 'number')
    if (values.length > 0) summary[field] = median(values)
  }
  const paths = new Set(samples.flatMap((sample) => Object.keys(sample.periodic)))
  summary.periodic = Object.fromEntries([...paths].sort()
    .map((path) => [path, median(samples.map((sample) => sample.periodic[path] ?? 0))]))
  summary.windowEnds = samples.map((sample) => sample.window.end)
  summary.realtimeBacklogEvents = samples.map((sample) => sample.realtimeBacklogAtStart?.events ?? null)
  return summary
}

/**
 * Takes samples until `samplesWanted` are valid or `maxAttempts` ran out. The
 * mode's top-level fields are the representative sample's (the valid sample
 * whose totalExcludingPeriodic is the median), so every field the first
 * harness wrote is still there; `median`, `samples` and `rejected` are added.
 */
const collect = async (label, measure) => {
  const samples = []
  const rejected = []
  let attempts = 0
  while (samples.length < samplesWanted && attempts < maxAttempts) {
    attempts += 1
    const realtimeBacklogAtStart = backlog ? await backlog.read() : null
    const sample = { attempt: attempts, realtimeBacklogAtStart, ...(await measure()) }
    if (sample.valid) {
      samples.push(sample)
      console.log(`  ${label} sample ${samples.length}: ${sample.totalExcludingPeriodic} excluding periodic, `
        + `${sample.total} total, window ended by ${sample.window.end}`
        + (realtimeBacklogAtStart ? `, realtime backlog ${realtimeBacklogAtStart.events}` : ''))
    } else {
      rejected.push(sample)
      console.log(`  ${label} attempt ${attempts} REJECTED: ${sample.invalidReasons.join('; ')}`)
    }
  }
  if (samples.length === 0) {
    return { mode: label, validSamples: 0, attempts, samplesWanted, complete: false, median: null, samples, rejected }
  }
  const summary = medians(samples)
  const index = samples.findIndex((sample) => sample.totalExcludingPeriodic === summary.totalExcludingPeriodic)
  const representative = samples[index === -1 ? 0 : index]
  return {
    ...representative,
    representativeSample: (index === -1 ? 0 : index) + 1,
    median: summary,
    validSamples: samples.length,
    attempts,
    samplesWanted,
    complete: samples.length === samplesWanted,
    samples,
    rejected,
  }
}

// BacklinksPanel (admin/src/components/features/knowledge/backlinks/BacklinksPanel.tsx:42-67) has no test id:
// its wrapper is `div.mt-8.border-t` around a toggle reading "Linked from (N)" (knowledgeContent.json:309).
const capturePanel = async (browser, storageState, { name, viewport, phone }) => {
  const context = await newContext(browser, { phone, storageState, viewport })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const tracker = trackApiRequests(page)
  try {
    tracker.start()
    await page.goto(`${baseUrl()}${fixture.screens.document}`, { waitUntil: 'domcontentloaded' })
    const toggles = page.locator('button', { hasText: /Linked from \(\d+\)/i })
    const toggle = toggles.first()
    const markerAt = await waitForMarker(toggle)
    if (markerAt === null) throw new Error(`${name}: the backlinks toggle never appeared`)
    await waitForSettle(tracker, { markerAt, quietMs, settleMs })
    await tracker.stop()
    const panel = page.locator('div.mt-8.border-t').filter({ has: toggles }).first()
    await panel.scrollIntoViewIfNeeded()
    const files = {}
    files.collapsed = join(out, `backlinks-${name}-collapsed.png`)
    await panel.screenshot({ path: files.collapsed })
    await toggle.click()
    await panel.locator('button', { hasText: fixture.knowledge.backlinkSource.title }).first()
      .waitFor({ state: 'visible', timeout: 30_000 })
    await panel.scrollIntoViewIfNeeded()
    files.expanded = join(out, `backlinks-${name}-expanded.png`)
    await panel.screenshot({ path: files.expanded })
    files.viewport = join(out, `backlinks-${name}-expanded-viewport.png`)
    await page.screenshot({ path: files.viewport })
    return { name, viewport, phone, deviceScaleFactor: phone ? 2 : 1, theme: THEME(), files }
  } finally {
    await context.close()
  }
}

/** Whether BASE_URL serves the Vite dev server (its HTML loads /@vite/client) or a built bundle. */
const describeAdmin = async () => {
  try {
    const response = await fetch(`${baseUrl()}/`)
    const html = await response.text()
    return { status: response.status, viteDevClient: html.includes('/@vite/client'),
      served: env('BASELINE_ADMIN_SERVE', null) }
  } catch (error) {
    return { status: null, error: error instanceof Error ? error.message : String(error) }
  }
}

const admin = await describeAdmin()
if (admin.viteDevClient) console.warn(`${SCRIPT}: BASE_URL serves the Vite dev server; reloads will be rejected as they happen`)
const browser = await launchChromium()
try {
  const storageState = await signInThroughUi(browser, credentials).catch((error) => fail(SCRIPT, error.message, 3))
  const screens = {}
  for (const screen of selectedScreens) {
    console.log(`${screen.id}:`)
    const inApp = await collect('in-app', () => measureInApp(browser, storageState, screen))
    const direct = await collect('direct', () => measureDirectLoad(browser, storageState, screen))
    screens[screen.id] = { path: screen.path, route: screen.route, inApp, direct }
    const line = (mode) => (mode.median
      ? `${mode.median.totalExcludingPeriodic} excluding periodic (median of ${mode.validSamples}), ${mode.median.total} total`
      : 'NO valid sample')
    console.log(`${screen.id}: in-app ${line(inApp)}; direct ${line(direct)}`)
  }
  const pictures = []
  for (const shot of [
    { name: 'desktop-1440x900', phone: false, viewport: { width: 1440, height: 900 } },
    { name: 'phone-390x844', phone: true, viewport: { width: 390, height: 844 } },
  ]) {
    try {
      pictures.push(await capturePanel(browser, storageState, shot))
    } catch (error) {
      pictures.push({ name: shot.name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const file = join(out, 'screens.json')
  writeJson(file, {
    ...runHeader(import.meta.url, { script: SCRIPT, theme: THEME(), locale: 'en-US' }),
    harness: HARNESS,
    viewport: VIEWPORT,
    colorScheme: 'light',
    admin,
    window: { settleMs, quietMs, markerTimeoutMs: MARKER_TIMEOUT_MS, preWindowMs },
    realtimeBacklog: backlog
      ? 'realtimeBacklogAtStart: realtime_events the member may be replayed, read before each sample'
      : 'not read: DATABASE_URL is unset',
    samples: { wanted: samplesWanted, maxAttempts, representative: 'the valid sample whose totalExcludingPeriodic is the median' },
    periodicRule: PERIODIC_RULE,
    fixture: { organizationId: fixture.organizationId, teamId: fixture.teamId },
    screens,
    backlinksPictures: pictures,
  })
  console.log(`wrote ${file}`)
} finally {
  await browser.close()
  await backlog?.close()
}
