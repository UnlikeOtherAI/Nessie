import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { createAdminProxy } from '../tenant-handoff/admin-proxy.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

// A return visit to a team address, on the real admin served from a synthetic
// tenant origin. Only HTTP is synthetic: the API answers fixtures, every one
// of its requests is recorded with when it started and when it was answered,
// and `/api/shell/boot` can be held to prove what paints before it answers.
//
//   first-visit   no snapshot: `/api/hosts/team` is asked while `/shell/boot` is held
//   cold-return   snapshot + remembered team: the shell paints with `/shell/boot` held
//   expired         an expired bearer and nothing saved: renewal first, no `/shell/boot`, no request with it
//   expired-return  an expired bearer with its snapshot: the shell paints while the renewal is held,
//                   the renewal is the first auth request, and nothing is sent with the expired bearer
const TENANT = 'https://acme.nessie.test'
const API = 'https://api.nessie.test'
const SLOT = '0123456789abcdef'
const TEAM = { organizationId: 'external-org', teamId: 'design', label: 'Design' }
const SHOTS = resolve(process.env.NESSIE_STARTUP_SNAPSHOT_EVIDENCE ?? resolve('tmp', 'startup-snapshot-ui'))
process.env.VITE_API_BASE_URL = API

const bearer = (secondsLeft, sub = ids.user) => `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${
  Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsLeft, sub })).toString('base64url')}.fixture`

const run = async (browser, scenario, width) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  const fixture = createSidebarMenuFixtures({ session: (me) => ({
    ...me, auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    uoaTeams: [{ ...TEAM, active: true }],
  }) })
  const proxy = createAdminProxy(context)
  const startToken = bearer(scenario === 'expired' ? -120 : 3_600)
  const renewedToken = bearer(7_200)
  const log = []
  let holdMe = false
  // Every held boot waits here; the dev build's StrictMode can send two.
  const heldMe = new Set()
  const releaseMe = () => { for (const done of heldMe) done(); heldMe.clear() }
  let holdRefresh = false
  const heldRefresh = new Set()
  const releaseRefresh = () => { holdRefresh = false; for (const done of heldRefresh) done(); heldRefresh.clear() }
  let holdResolve = false
  const heldResolve = new Set()
  const releaseResolve = () => { holdResolve = false; for (const done of heldResolve) done(); heldResolve.clear() }
  let closing = false
  const cors = (request) => ({
    'access-control-allow-origin': request.headers().origin ?? TENANT,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'authorization,content-type,x-nessie-account-slot,x-nessie-session-client',
    'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  })
  const answer = async (route, entry, data, status = 200) => {
    const request = route.request()
    await route.fulfill({ status, json: status < 400 ? { data } : data, headers: cors(request) })
    entry.answeredAt = Date.now()
  }
  await context.addInitScript(({ token, slot }) => {
    if (sessionStorage.getItem('fixture-seeded')) return
    sessionStorage.setItem('fixture-seeded', '1')
    localStorage.setItem('nessie.admin.token', token)
    localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
    localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ slot, token }))
  }, { token: startToken, slot: SLOT })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) })
      const path = url.pathname
      const entry = { path, startedAt: Date.now(), answeredAt: null,
        bearer: (await request.allHeaders()).authorization ?? null }
      log.push(entry)
      if (path === '/api/shell/boot') {
        if (holdMe) await new Promise((done) => { heldMe.add(done) })
        if (closing) return route.abort().catch(() => undefined)
        return answer(route, entry, shellBootFixture(fixture.me(), {
          tenantTeam: { team: { externalOrgId: TEAM.organizationId, externalTeamId: TEAM.teamId } },
        }))
      }
      if (path === '/api/auth/refresh') {
        if (holdRefresh) await new Promise((done) => { heldRefresh.add(done) })
        if (closing) return route.abort().catch(() => undefined)
        return answer(route, entry, { me: fixture.me(), token: renewedToken, accountSlot: SLOT })
      }
      if (path === '/api/hosts/resolve') {
        if (holdResolve) await new Promise((done) => { heldResolve.add(done) })
        return answer(route, entry, { kind: 'organisation', signInOrigin: TENANT,
          organisation: { externalOrgId: TEAM.organizationId, name: 'Acme', slug: 'acme' } })
      }
      if (path === '/api/hosts/team') {
        return answer(route, entry, { team: { externalOrgId: TEAM.organizationId, externalTeamId: TEAM.teamId } })
      }
      const responseRoute = { request: () => request, fulfill: async (options) => {
        await route.fulfill({ ...options, headers: { ...options.headers, ...cors(request) } })
        entry.answeredAt = Date.now()
      } }
      return fixture.respond(responseRoute)
    }
    if (url.origin === TENANT) {
      try { return await proxy(route) } catch (error) {
        if (!closing) throw error
        return route.abort().catch(() => undefined)
      }
    }
    return route.abort()
  })
  const page = await context.newPage()
  await page.routeWebSocket('**/*', (socket) => socket.onMessage(() => {}))
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message) })
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(300_000)
  const first = (path) => log.find((entry) => entry.path === path)
  const shell = page.locator('.admin-shell')
  try {
    if (scenario === 'expired') {
      await page.goto(`${TENANT}/design/channels`)
      await shell.waitFor({ timeout: 300_000 })
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      const sessionReads = log.filter((entry) => entry.path === '/api/shell/boot' || entry.path === '/api/auth/refresh')
      assert.equal(sessionReads[0]?.path, '/api/auth/refresh', 'renewal is the first session request')
      assert.ok(first('/api/shell/boot'), 'renewal prepares boot with the renewed bearer')
      assert.equal(log.filter((entry) => entry.bearer === `Bearer ${startToken}`).length, 0,
        'nothing at all is sent with the expired bearer')
      assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token')), renewedToken)
      await page.screenshot({ path: resolve(SHOTS, `expired-renewed-${width}.png`) })
      return
    }
    if (scenario === 'expired-return') {
      // A visit that leaves its snapshot and the address's team behind...
      await page.goto(`${TENANT}/design/channels`)
      await shell.waitFor({ timeout: 300_000 })
      await page.waitForFunction(() => Boolean(localStorage.getItem('nessie.admin.session-snapshot')
        && localStorage.getItem('nessie.admin.tenant-teams')))
      // ...then a long time away: the same sign-in, its access token expired.
      // The snapshot is re-bound the way the app binds it (session-snapshot-storage.ts).
      const expiredToken = bearer(-3_600)
      const binding = createHash('sha256').update(JSON.stringify([API, SLOT, expiredToken])).digest('hex')
      await page.evaluate(({ token, slot, binding }) => {
        const snapshot = JSON.parse(localStorage.getItem('nessie.admin.session-snapshot'))
        localStorage.setItem('nessie.admin.session-snapshot', JSON.stringify({ ...snapshot, binding }))
        localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
        localStorage.setItem('nessie.admin.token', token)
        localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ slot, token }))
      }, { token: expiredToken, slot: SLOT, binding })
      log.length = 0
      holdRefresh = true
      await page.reload({ waitUntil: 'commit' })
      await shell.waitFor({ timeout: 300_000 })
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
      const authReads = log.filter((entry) => entry.path.startsWith('/api/auth/'))
      assert.equal(authReads[0]?.path, '/api/auth/refresh', 'the renewal is the first auth request')
      assert.equal(first('/api/auth/refresh').answeredAt, null, 'the shell painted before the renewal answered')
      assert.equal(first('/api/shell/boot'), undefined, 'no doomed boot')
      await page.screenshot({ path: resolve(SHOTS, `expired-return-first-paint-${width}.png`) })
      releaseRefresh()
      await page.waitForFunction((token) => localStorage.getItem('nessie.admin.token') === token, renewedToken)
      await page.waitForTimeout(1_000)
      // Every API-client read and the event stream wait for the renewal. The
      // presence heartbeat and authenticated image bytes use their own fetch
      // (PushSurfacePresenceHeartbeat, useAuthedFile) and still go first with
      // the expired bearer, recovering after its 401; they are left out here.
      const ownFetch = (path) => path === '/api/push-surfaces/heartbeat' || /\/avatar$/u.test(path)
      const sentExpired = log.filter((entry) => entry.bearer === `Bearer ${expiredToken}` && !ownFetch(entry.path))
      assert.deepEqual(sentExpired.map((entry) => entry.path), [],
        'data reads waited for the renewal and went with the new bearer')
      assert.ok(log.some((entry) => entry.bearer === `Bearer ${renewedToken}`), 'data reads ran after the renewal')
      assert.ok(first('/api/shell/boot'), 'renewal seeds the shell before publishing its candidate')
      assert.deepEqual(errors, [])
      return
    }

    // First visit: nothing remembered. boot starts while the host lookup is
    // still unanswered; the authenticated tenant check is included in boot.
    holdMe = true
    holdResolve = true
    await page.goto(`${TENANT}/design/channels`)
    const deadline = Date.now() + 300_000
    while (!first('/api/shell/boot') && Date.now() < deadline) await page.waitForTimeout(100)
    assert.ok(first('/api/shell/boot'), 'the first visit reads boot')
    assert.ok(first('/api/hosts/resolve'), 'the host lookup is in flight')
    assert.equal(first('/api/hosts/resolve').answeredAt, null, '/api/shell/boot started before /api/hosts/resolve answered')
    releaseResolve()
    assert.equal(first('/api/hosts/team'), undefined, 'the tenant answer will arrive in boot')
    assert.equal(first('/api/shell/boot').answeredAt, null)
    assert.equal(await shell.count(), 0, 'without a snapshot the shell waits for boot')
    holdMe = false
    releaseMe()
    await shell.waitFor()
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
    if (scenario === 'first-visit') {
      await page.screenshot({ path: resolve(SHOTS, `first-visit-${width}.png`) })
      return
    }
    // The first visit left its snapshot and the address's team behind.
    await page.waitForFunction(() => Boolean(localStorage.getItem('nessie.admin.session-snapshot')
      && localStorage.getItem('nessie.admin.tenant-teams')))

    // Cold return: a new document, boot held for good this time.
    log.length = 0
    holdMe = true
    const navigationStarted = Date.now()
    await page.reload({ waitUntil: 'commit' })
    await shell.waitFor({ timeout: 300_000 })
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    const paintedAt = Date.now()
    assert.ok(first('/api/shell/boot'), 'the return visit still re-reads boot')
    assert.equal(first('/api/shell/boot').answeredAt, null, 'the shell painted before /api/shell/boot answered')
    assert.equal(first('/api/hosts/team'), undefined, 'the remembered address waits for the boot tenant answer')
    await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
    await page.screenshot({ path: resolve(SHOTS, `cold-return-first-paint-${width}.png`) })
    console.log(`  ${width}px: shell painted ${paintedAt - navigationStarted} ms after reload with boot unanswered`)
    holdMe = false
    releaseMe()
    const answerDeadline = Date.now() + 60_000
    while (first('/api/shell/boot').answeredAt === null && Date.now() < answerDeadline) await page.waitForTimeout(50)
    assert.notEqual(first('/api/shell/boot').answeredAt, null, 'the held boot was answered')
    assert.equal(await shell.count(), 1, 'the admitted boot keeps the shell')
    assert.deepEqual(errors, [])
  } catch (error) {
    await page.screenshot({ path: resolve(SHOTS, `${scenario}-failed-${width}.png`) }).catch(() => undefined)
    console.error(JSON.stringify(log.map(({ path, startedAt, answeredAt }) => ({ path, startedAt, answeredAt }))))
    console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 2000))
    throw error
  } finally {
    closing = true
    releaseMe()
    releaseResolve()
    releaseRefresh()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }
}

await mkdir(SHOTS, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const scenarios = process.env.NESSIE_STARTUP_SNAPSHOT_SCENARIOS?.split(',') ?? ['cold-return', 'expired', 'expired-return']
  const widths = process.env.NESSIE_STARTUP_SNAPSHOT_WIDTHS?.split(',').map(Number) ?? [1280, 390]
  for (const width of widths) for (const scenario of scenarios) {
    await run(browser, scenario, width)
    console.log(`Startup snapshot: ${scenario} at ${width}px passed.`)
  }
  console.log(`Startup snapshot: ${scenarios.length * widths.length} scenarios passed; screenshots: ${SHOTS}`)
} finally { await browser.close(); await stopProcess(admin) }
