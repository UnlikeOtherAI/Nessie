// Ontology step 0 baseline: /api/ reads to open the five screens research F §4.5 counted,
// plus the "Before" pictures of document Y's backlinks panel for step 1 (README.md).
//
// Headless Chromium through playwright-core. Signs in once through the local
// password form, keeps the session in memory, and for each screen:
//   1. a fresh context settles the shell on a neutral route (BASELINE_NEUTRAL_PATH);
//   2. it records a quiet pre-window, so shell polling can be told apart;
//   3. it records while the app's own router opens the screen, until the screen's
//      marker is visible and no /api/ request has been open for 1.5 s.
// A second, direct load of each screen records the total with the shell included.
// Writes ui/screens.json and the PNGs to BASELINE_OUT_DIR, never to the repository.
import { join } from 'node:path'

import {
  baseUrl, env, fail, launchChromium, loadFixture, loadMemberCredentials, navigateInApp, newContext, outDir,
  runHeader, signInThroughUi, THEME, trackApiRequests, waitForApiIdle, waitForShell, writeJson,
} from './baseline-lib.mjs'

const SCRIPT = 'ui-capture'
const fixture = loadFixture(SCRIPT)
const credentials = loadMemberCredentials(SCRIPT)
const out = outDir(SCRIPT, 'ui')
const neutralPath = env('BASELINE_NEUTRAL_PATH', '/settings/appearance')
const preWindowMs = Number(env('BASELINE_PRE_WINDOW_MS', '3000'))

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

const markerVisible = async (locator) => {
  try {
    await locator.waitFor({ state: 'visible', timeout: 45_000 })
    return true
  } catch {
    return false
  }
}

const background = (preWindow) => new Set(preWindow.requests.map((request) => `${request.method} ${request.path}`))

const measureInApp = async (browser, storageState, screen) => {
  const context = await newContext(browser, { storageState })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const tracker = trackApiRequests(page)
  try {
    tracker.start()
    await page.goto(`${baseUrl()}${neutralPath}`, { waitUntil: 'domcontentloaded' })
    const shellSettled = await waitForShell(page, tracker)
    const shell = await tracker.stop()
    tracker.start()
    await page.waitForTimeout(preWindowMs)
    const preWindow = await tracker.stop()
    tracker.start()
    await navigateInApp(page, screen.path)
    const markerSeen = await markerVisible(screen.marker(page))
    const idle = await waitForApiIdle(tracker, { quietMs: 1500, timeoutMs: 60_000 })
    const result = await tracker.stop()
    const polling = background(preWindow)
    const requests = result.requests.map((request) => ({
      ...request, alsoInPreWindow: polling.has(`${request.method} ${request.path}`),
    }))
    return {
      mode: 'in-app navigation after the shell settled',
      neutralPath, shellSettled, shellRequests: shell.total, preWindowMs, preWindowRequests: preWindow.total,
      markerSeen, idle, finalUrl: page.url(),
      total: result.total,
      totalExcludingPreWindowTemplates: requests.filter((request) => !request.stream && !request.alsoInPreWindow).length,
      streamsOpened: result.streamsOpened,
      requests,
    }
  } finally {
    await context.close()
  }
}

const measureDirectLoad = async (browser, storageState, screen) => {
  const context = await newContext(browser, { storageState })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const tracker = trackApiRequests(page)
  try {
    tracker.start()
    await page.goto(`${baseUrl()}${screen.path}`, { waitUntil: 'domcontentloaded' })
    const markerSeen = await markerVisible(screen.marker(page))
    const idle = await waitForApiIdle(tracker, { quietMs: 1500, timeoutMs: 60_000 })
    const result = await tracker.stop()
    return { mode: 'direct load, shell included', markerSeen, idle, finalUrl: page.url(), ...result }
  } finally {
    await context.close()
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
    if (!(await markerVisible(toggle))) throw new Error(`${name}: the backlinks toggle never appeared`)
    await waitForApiIdle(tracker, { quietMs: 1500, timeoutMs: 60_000 })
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

const browser = await launchChromium()
try {
  const storageState = await signInThroughUi(browser, credentials).catch((error) => fail(SCRIPT, error.message, 3))
  const screens = {}
  for (const screen of SCREENS) {
    const inApp = await measureInApp(browser, storageState, screen)
    const direct = await measureDirectLoad(browser, storageState, screen)
    screens[screen.id] = { path: screen.path, route: screen.route, inApp, direct }
    console.log(`${screen.id}: ${inApp.total} /api/ reads in-app (marker ${inApp.markerSeen ? 'seen' : 'NOT seen'}), `
      + `${direct.total} on a direct load`)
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
  writeJson(file, { ...runHeader(import.meta.url, { script: SCRIPT, theme: THEME(), locale: 'en-US' }),
    fixture: { organizationId: fixture.organizationId, teamId: fixture.teamId }, screens, backlinksPictures: pictures })
  console.log(`wrote ${file}`)
} finally {
  await browser.close()
}
