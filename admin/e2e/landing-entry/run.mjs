import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess, waitForUrl } from '../navigation/lib/servers.mjs'
import { APP, TENANT, API, PROVIDER, SOURCE_TENANT, DESTINATION, SLOT_A, TOKEN_A,
  installLandingFixture } from './fixture.mjs'

const before = process.env.NESSIE_LANDING_ENTRY_BEFORE === '1'
const output = resolve(process.env.NESSIE_LANDING_ENTRY_EVIDENCE ?? resolve(REPO_ROOT, 'tmp', 'landing-entry-ui'))
const webPort = Number(process.env.NESSIE_LANDING_ENTRY_WEB_PORT ?? 5481)
if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535) throw Error('Invalid website fixture port')
const webUrl = `http://127.0.0.1:${webPort}`
const scenarios = (process.env.NESSIE_LANDING_ENTRY_SCENARIOS ??
  'empty-storage,stale-account,new-tab,keyboard,throttled,ended,reauthorize,cancel,wrong-subject,retry-cancel').split(',')
const widths = (process.env.NESSIE_LANDING_ENTRY_WIDTHS ?? '1280,390').split(',').map(Number)
process.env.VITE_API_BASE_URL = API
process.env.VITE_NESSIE_API_ORIGIN = API

const waitForBoundary = async (boundary, name) => {
  let timeout
  try {
    await Promise.race([boundary.promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error(`Timed out waiting for ${name}`)), 180_000)
    })])
  } finally { clearTimeout(timeout) }
}

const startWebsite = async () => {
  try {
    const response = await fetch(webUrl, { signal: AbortSignal.timeout(1000) })
    await response.arrayBuffer()
    throw Error(`Website port ${webPort} is already occupied; choose NESSIE_LANDING_ENTRY_WEB_PORT`)
  } catch (error) { if (!['TypeError', 'TimeoutError'].includes(error.name)) throw error }
  const child = spawn(process.execPath, [resolve(REPO_ROOT, 'node_modules/vite/bin/vite.js'),
    '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], {
    cwd: resolve(REPO_ROOT, 'web'), env: process.env, windowsHide: true,
    detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.on('data', data => { output += data })
  const server = { child, exited: new Promise(done => child.once('exit', done)) }
  try {
    await waitForUrl(webUrl, { label: 'Landing website' })
    assert.match(await (await fetch(webUrl)).text(), /@vite\/client/)
    return server
  } catch (error) { await stopProcess(server); throw Error(`${error.message}\n${output.slice(-4000)}`) }
}

// Dev modules use the same paths in the two applications. The requesting
// document identifies their owner; no substitute homepage or admin HTML exists.
const makeProxy = () => {
  let active = 0
  const waiting = []
  return async route => {
    const request = route.request()
    const url = new URL(request.url())
    const document = request.isNavigationRequest() ? url : new URL(request.frame().url())
    const website = document.origin === APP && document.pathname === '/'
    if (active >= 8) await new Promise(done => waiting.push(done))
    active++
    try {
      const upstream = `${website ? webUrl : ADMIN_URL}${url.pathname}${url.search}`
      const response = await route.fetch({ url: upstream, timeout: 120_000, maxRetries: 2 })
      return await route.fulfill({ response })
    } finally { active--; waiting.shift()?.() }
  }
}

const run = async (browser, scenario, width) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 },
    locale: 'en-GB', reducedMotion: 'reduce', serviceWorkers: 'block' })
  const fixture = await installLandingFixture({ context, scenario, before, proxy: makeProxy() })
  const pages = []
  const documents = []
  const errors = []
  const consoleErrors = []
  const failedResponses = []
  const requestFailures = []
  const safeUrl = raw => { const url = new URL(raw); return url.origin + url.pathname }
  const observe = async page => {
    pages.push(page)
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(120_000)
    await page.routeWebSocket('**/*', socket => socket.onMessage(() => {}))
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text()
        .replace(/https?:\/\/[^\s)]+/g, raw => { try { return safeUrl(raw) } catch { return '[URL]' } }).slice(0, 2000))
    })
    page.on('response', response => {
      if (response.status() >= 400) failedResponses.push({ status: response.status(), url: safeUrl(response.url()) })
    })
    page.on('requestfailed', request => requestFailures.push({ url: safeUrl(request.url()),
      failure: request.failure()?.errorText }))
    page.on('request', request => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        const url = new URL(request.url())
        documents.push(url.origin + url.pathname)
      }
    })
  }
  const page = await context.newPage()
  await observe(page)
  let destination = page
  const shot = (state, target = destination) => target.screenshot({
    path: resolve(output, `${scenario}-${state}-${width}.png`), fullPage: false,
  })
  try {
    await page.goto(APP)
    const tile = page.locator('.n-teams-entry').filter({ hasText: 'Rafiki' })
    await tile.waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.getByRole('heading', { name: 'You’re signed in', exact: true }).count(), 1)
    await shot('home')
    if (scenario === 'new-tab') {
      const opened = context.waitForEvent('page')
      await tile.click({ modifiers: ['ControlOrMeta'] })
      destination = await opened
      await observe(destination)
    } else if (scenario === 'keyboard') await tile.press('Enter')
    else await tile.click()
    await waitForBoundary(fixture.entryStarted, 'selected account entry')
    if (before) await destination.getByText('Opening your team…', { exact: true }).waitFor()
    else await destination.locator('main').waitFor()
    await shot('opening')
    if (!before) {
      assert.equal(new URL(destination.url()).origin, APP)
      assert.equal(await destination.getByRole('heading', { name: 'Sign in', exact: true }).count(), 0)
      assert.equal(await destination.getByText('Finishing sign-in…', { exact: true }).count(), 0)
      assert.equal(fixture.counters.ordinaryRefreshes, 0)
      assert.equal(fixture.counters.unrelatedReads, 0)
    }
    fixture.entryGate.release()
    if (before) {
      await destination.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(await destination.locator('.admin-shell').count(), 0)
      await shot('result')
      assert.equal(fixture.counters.handoffs, 0)
      assert.equal(fixture.counters.entries, 0)
      assert.equal(fixture.counters.exchanges, 0)
      await destination.getByRole('button', { name: 'Sign in', exact: true }).click()
      await destination.waitForURL(url => url.origin === APP && url.pathname === '/login')
      await destination.getByRole('button', { name: 'Log in or sign up', exact: true }).waitFor()
      assert.equal(new URL(destination.url()).searchParams.get('return'), DESTINATION)
      assert.equal(fixture.counters.handoffs, 0)
      await shot('shared-sign-in')
      await destination.getByRole('button', { name: 'Log in or sign up', exact: true }).click()
      await destination.waitForURL(url => url.origin === PROVIDER)
      await shot('provider')
      await destination.getByRole('link', { name: 'Continue', exact: true }).click()
      await waitForBoundary(fixture.exchangeStarted, 'baseline ordinary login exchange')
      await destination.getByText('Finishing sign-in…', { exact: true }).waitFor()
      await shot('provider-completion')
      fixture.exchangeGate.release()
      await waitForBoundary(fixture.handoffStarted, 'baseline authenticated tenant handoff')
      assert.equal(fixture.counters.freshLogins, 1)
      assert.equal(fixture.counters.entries, 0, 'baseline never gains account-bound homepage entry')
      await shot('admitted')
      fixture.handoffGate.release()
      await waitForBoundary(fixture.redemptionStarted, 'baseline incoming tenant handoff')
      await destination.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
      await shot('tenant-opening')
      fixture.redemptionGate.release()
      await destination.waitForURL(url => url.origin === TENANT && url.hash === '')
      await destination.locator('.admin-shell').waitFor()
      await destination.locator('.entry-stage').waitFor({ state: 'detached' })
      assert.equal(await destination.getByRole('button', { name: 'Switch team', exact: true }).getAttribute('title'), 'Team: Rafiki')
      const baselineSlot = await destination.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot)
      assert.ok(baselineSlot && baselineSlot !== SLOT_A, 'manual baseline sign-in is separate from the homepage source')
      await shot('manual-result')
      await destination.reload()
      await destination.locator('.admin-shell').waitFor()
      await destination.locator('.entry-stage').waitFor({ state: 'detached' })
      assert.equal(await destination.getByRole('button', { name: 'Switch team', exact: true }).getAttribute('title'), 'Team: Rafiki')
      assert.equal(await destination.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot), baselineSlot)
      assert.equal(fixture.counters.entries, 0)
      assert.equal(fixture.counters.authorizations, 1)
      assert.equal(fixture.counters.exchanges, 1)
      assert.equal(fixture.counters.handoffs, 1)
      assert.equal(fixture.counters.redemptions, 1, 'baseline reload never replays its handoff')
      assert.deepEqual(errors, [])
      await shot('reload')
      return { scenario, width, before, documents, counters: fixture.counters }
    }
    if (scenario === 'ended') {
      await destination.getByRole('button', { name: 'Log in or sign up', exact: true }).waitFor()
      assert.equal(fixture.counters.ordinaryRefreshes, 0)
      assert.equal(fixture.counters.unrelatedReads, 0)
      assert.equal(fixture.counters.handoffs, 0)
      await shot('result')
      await destination.reload()
      await destination.getByRole('button', { name: 'Log in or sign up', exact: true }).waitFor()
      assert.equal(fixture.counters.ordinaryRefreshes, 0, 'failed entry remains fenced after reload')
      await shot('reload')
      return { scenario, width, documents, counters: fixture.counters }
    }
    if (['reauthorize', 'cancel', 'wrong-subject', 'retry-cancel'].includes(scenario)) {
      await destination.waitForURL(url => url.origin === PROVIDER)
      await shot('provider')
      await destination.getByRole('link', { name: 'Continue', exact: true }).click()
      if (!['cancel', 'retry-cancel'].includes(scenario)) {
        await waitForBoundary(fixture.exchangeStarted, 'provider code exchange')
        await destination.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
        assert.equal(await destination.getByText('Finishing sign-in…', { exact: true }).count(), 0)
        assert.equal(await destination.getByText('Connecting to Nessie…', { exact: true }).count(), 0)
        await shot('provider-completion')
        fixture.exchangeGate.release()
      }
      if (['cancel', 'wrong-subject', 'retry-cancel'].includes(scenario)) {
        await destination.waitForURL(url => url.origin === SOURCE_TENANT && url.hash === '')
        const source = destination.getByRole('button', { name: 'Switch team', exact: true })
        await source.waitFor()
        await destination.locator('.entry-stage').waitFor({ state: 'detached' })
        assert.equal(await source.getAttribute('title'), 'Team: UnlikeOtherAI')
        const sourceState = await destination.evaluate(() => ({ token: localStorage.getItem('nessie.admin.token'),
          slot: JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot }))
        assert.deepEqual(sourceState, { token: TOKEN_A, slot: SLOT_A })
        assert.equal(fixture.counters.exchanges, scenario === 'wrong-subject' ? 1 : 0)
        assert.equal(fixture.counters.authorizations, 1)
        assert.equal(fixture.counters.handoffs, 0, 'a refused or cancelled candidate never enters the target')
        assert.equal(fixture.counters.redemptions, 0)
        assert.equal(fixture.counters.sourceHandoffs, 1)
        assert.equal(fixture.counters.sourceRedemptions, 1)
        assert.equal(await destination.evaluate(() => sessionStorage.getItem('nessie.tenant-return')), null)
        await shot('source-preserved')
        await destination.reload()
        await source.waitFor()
        assert.equal(await source.getAttribute('title'), 'Team: UnlikeOtherAI')
        assert.equal(fixture.counters.authorizations, 1, 'reopening the source cannot restart authorization')
        assert.equal(await destination.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot), SLOT_A)
        await shot('source-reload')
        if (scenario === 'cancel') return { scenario, width, documents, counters: fixture.counters }

        // Retry is another deliberate press of the real homepage tile. It
        // must still select A, and its authorize request must ask the provider
        // for account selection rather than repeating the wrong identity.
        await destination.goto(APP)
        await destination.locator('.n-teams-entry').filter({ hasText: 'Rafiki' }).click()
        await destination.waitForURL(url => url.origin === PROVIDER && url.searchParams.get('attempt') === '2')
        assert.equal(fixture.counters.authorizations, 2)
        assert.equal(fixture.counters.entries, 2)
        await shot('retry-provider')
        await destination.getByRole('link', { name: 'Continue', exact: true }).click()
        const retry = scenario === 'wrong-subject'
        await waitForBoundary(retry ? fixture.retryExchangeStarted : fixture.exchangeStarted, 'retried target exchange')
        await destination.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
        assert.equal(await destination.getByText('Finishing sign-in…', { exact: true }).count(), 0)
        assert.equal(await destination.getByText('Connecting to Nessie…', { exact: true }).count(), 0)
        await shot('retry-completion')
        ;(retry ? fixture.retryExchangeGate : fixture.exchangeGate).release()
      }
    }
    await waitForBoundary(fixture.handoffStarted, 'target handoff')
    assert.equal(await destination.getByRole('heading', { name: 'Sign in', exact: true }).count(), 0)
    await shot('admitted')
    fixture.handoffGate.release()
    await waitForBoundary(fixture.redemptionStarted, 'incoming target handoff')
    await destination.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
    assert.equal(await destination.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
    assert.equal(await destination.getByRole('heading', { name: 'Sign in', exact: true }).count(), 0)
    assert.equal(await destination.getByText('Finishing sign-in…', { exact: true }).count(), 0)
    assert.equal(await destination.getByText('Connecting to Nessie…', { exact: true }).count(), 0)
    assert.equal(await destination.locator('.admin-shell').count(), 0)
    await shot('tenant-opening')
    fixture.redemptionGate.release()
    await destination.waitForURL(url => url.origin === TENANT && url.hash === '')
    await destination.locator('.admin-shell').waitFor()
    await destination.locator('.entry-stage').waitFor({ state: 'detached' })
    assert.equal(await destination.getByRole('button', { name: 'Switch team', exact: true }).getAttribute('title'), 'Team: Rafiki')
    assert.equal(fixture.counters.handoffs, 1)
    assert.equal(fixture.counters.redemptions, 1)
    assert.equal(fixture.counters.entries, ['throttled', 'wrong-subject', 'retry-cancel'].includes(scenario) ? 2 : 1)
    assert.equal(fixture.counters.unrelatedReads, 0)
    assert.equal(fixture.counters.wrongTeamReads, 0)
    await shot('result')
    const savedSlot = await destination.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot)
    assert.equal(savedSlot, SLOT_A)
    await destination.reload()
    await destination.locator('.admin-shell').waitFor()
    await destination.locator('.entry-stage').waitFor({ state: 'detached' })
    assert.equal(fixture.counters.redemptions, 1, 'reload never replays the entry proof')
    assert.equal(await destination.getByRole('button', { name: 'Switch team', exact: true }).getAttribute('title'), 'Team: Rafiki')
    assert.equal(await destination.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot), SLOT_A)
    assert.equal(fixture.counters.unrelatedReads, 0)
    assert.equal(fixture.counters.wrongTeamReads, 0)
    await shot('reload')
    assert.deepEqual(errors, [])
    if (!['reauthorize', 'wrong-subject', 'retry-cancel'].includes(scenario)) {
      assert.equal(fixture.counters.authorizations, 0)
      assert.ok(documents.every(url => [APP + '/', APP + '/login', DESTINATION].includes(url)
        || url.startsWith(DESTINATION + '/')), 'no unrelated document redirects')
    }
    return { scenario, width, documents, counters: fixture.counters }
  } catch (error) {
    await shot('failure').catch(() => undefined)
    await writeFile(resolve(output, `${scenario}-failure-${width}.json`), JSON.stringify({
      message: error.message, documents, counters: fixture.counters,
      errors, consoleErrors, failedResponses, requestFailures,
      text: await destination.locator('body').innerText().catch(() => ''),
    }, null, 2))
    throw error
  } finally {
    fixture.close()
    await context.close()
    assert.equal(fixture.counters.revocations, 0,
      'entry, refusal, cancellation, retry and reload may not revoke sessions')
  }
}

let admin
let website
let browser
try {
  await mkdir(output, { recursive: true })
  admin = await startAdmin({ reuseExisting: false })
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  website = await startWebsite()
  browser = await launchBrowser()
  const results = []
  for (const width of widths) for (const scenario of scenarios) {
    results.push(await run(browser, scenario, width))
    console.log(`Landing entry ${scenario}, ${width}px, ${before ? 'before' : 'after'}: passed`)
    await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  }
  assert.ok(results.length > 0)
} finally {
  await browser?.close()
  await stopProcess(website)
  await stopProcess(admin)
}
