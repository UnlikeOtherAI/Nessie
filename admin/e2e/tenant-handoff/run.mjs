import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { runTeamSwitchFlow, TEAM_SWITCH_SCENARIOS } from './team-switch-flow.mjs'
import { createAdminProxy } from './admin-proxy.mjs'
import { DIRECT_HANDOFF_SCENARIOS, runDirectHandoffFlow } from './direct-handoff-flow.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'
import { TEAM_ARRIVAL_SCENARIOS, runTeamArrivalFlow } from './team-arrival-flow.mjs'

// Real admin, isolated HTTPS origins, source-only storage and two HttpOnly
// API cookies. The API boundary answers synthetic fixtures; proof security
// and family authority are exercised by the focused server regression gate.
const APP = 'https://nessie.test'
const TENANT = 'https://acme.nessie.test'
const API = 'https://api.nessie.test'
const PROVIDER = 'https://identity.nessie.test'
const SLOT_A = '0123456789abcdef'
const SLOT_B = 'fedcba9876543210'
const token = (team) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  exp: Math.floor(Date.now() / 1000) + 3600, team,
})).toString('base64url')}.fixture`
const TOKEN_A = token('source')
const TOKEN_TARGET = token('target')
const TOKEN_B = token('unrelated-account')
const TARGET_TEAM = '99999999-9999-4999-8999-999999999999'
const SOURCE = { organizationId: 'external-org', teamId: 'source', label: 'UnlikeOtherAI' }
const TARGET = { organizationId: 'external-org', teamId: 'target', label: 'KiloMayo' }
const SHOTS = resolve(process.env.NESSIE_TENANT_HANDOFF_EVIDENCE ?? resolve(REPO_ROOT, 'tmp', 'tenant-handoff-ui'))
process.env.VITE_API_BASE_URL = API

const run = async (browser, scenario, width) => {
  const entryFailure = ['entry-stalled', 'entry-throttled'].includes(scenario)
  const renewalCode = entryFailure ? 'UOA_SESSION_REQUIRED'
    : { 'renewal-proof': 'UOA_SESSION_REQUIRED', 'renewal-team': 'SSO_TEAM_REAUTH_REQUIRED' }[scenario]
  const recoveryPath = scenario === 'entry-stalled' ? '/design/channels' : `/design/projects/${ids.delivery}/board`
  const channelLanding = width === 390 ? '/design/channels' : `/design/channels/${ids.general}`
  let releaseRestoration
  const restorationGate = new Promise((resolve) => { releaseRestoration = resolve })
  const before = process.env.NESSIE_TENANT_RECOVERY_BEFORE === '1'
  let ordinaryRefreshes = 0
  let entryTenantRefreshes = 0
  let selectedSlot = SLOT_A
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  const fixture = createSidebarMenuFixtures({ session: (me) => ({
    ...me, auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    context: { ...me.context, teamId: serverTeam === 'target' ? TARGET_TEAM : ids.team },
    uoaTeams: [{ ...SOURCE, active: serverTeam === 'source' }, { ...TARGET, active: serverTeam === 'target' }],
  }) })
  const reauthorizing = ['reauthorize', 'cancel', 'stale', 'renewal-proof', 'renewal-team'].includes(scenario)
  let serverTeam = scenario === 'switch' || reauthorizing ? 'source' : 'target'
  let authorizations = 0
  let exchanges = 0
  let releaseExchange
  const exchangeGate = new Promise((resolve) => { releaseExchange = resolve })
  let heldMe
  let handoffs = 0
  let redemptions = 0
  let throttledAt = 0
  let unrelatedReads = 0
  let ordinaryDestinationRefreshes = 0
  let emptyDestinationAtRedemption = false
  let closing = false
  let addressAttempts = 0
  let releaseValidation
  const validationGate = new Promise((resolve) => { releaseValidation = resolve })
  let validationStarted
  const validationRequested = new Promise((resolve) => { validationStarted = resolve })
  const proxy = createAdminProxy(context)
  const json = (route, data, status = 200) => route.fulfill({ status, json: { data }, headers: cors(route.request()) })
  const error = (route) => route.fulfill({ status: 401, json: {
    error: { code: 'HANDOFF_INVALID', message: 'This sign-in could not be restored.' },
  }, headers: cors(route.request()) })
  const cors = (request) => ({
    'access-control-allow-origin': request.headers().origin ?? APP,
    'access-control-allow-credentials': 'true',
    'access-control-expose-headers': 'Retry-After',
    'access-control-allow-headers': 'authorization,content-type,x-nessie-account-slot',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  })
  await context.addCookies([SLOT_A, SLOT_B].map((slot, index) => ({
    name: `nessie_refresh_${slot}`, value: index ? 'family-b-cookie' : 'family-a-cookie',
    domain: 'api.nessie.test', path: '/api/auth', secure: true, httpOnly: true, sameSite: 'None',
  })))
  await context.addInitScript(({ app, tenant, a, b, slotA, slotB, bad, stale }) => {
    if (sessionStorage.getItem("fixture-seeded")) return
    sessionStorage.setItem("fixture-seeded", "1")
    const initial = location.origin === app ? { token: a, slot: slotA }
      : location.origin === tenant && (bad || stale) ? { token: bad ? b : a, slot: bad ? slotB : slotA } : null
    if (!initial) return
    localStorage.setItem('nessie.admin.token', initial.token)
    localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token: initial.token }))
    localStorage.setItem('nessie.admin.account-slot', JSON.stringify(initial))
  }, { app: APP, tenant: TENANT, a: TOKEN_A, b: TOKEN_B, slotA: SLOT_A, slotB: SLOT_B, bad: scenario === 'invalid', stale: scenario === 'stale' || Boolean(renewalCode) })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) })
      const path = url.pathname
      const headers = await request.allHeaders()
      if (path === '/api/auth/me' || path === '/api/shell/boot') {
        if (headers.authorization === `Bearer ${TOKEN_B}`) unrelatedReads += 1
        if (scenario === 'entry-stalled' && headers.origin === TENANT && !exchanges) {
          await restorationGate
          return error(route).catch(() => undefined) // Navigation can close the held request.
        }
        if (!headers.authorization || (renewalCode && !exchanges)) return error(route)
        if (path === '/api/shell/boot') {
          heldMe = fixture.me()
          const tenant = url.searchParams.get('host') === 'acme.nessie.test' && scenario !== 'organisation-root'
          return json(route, shellBootFixture(heldMe, { tenantTeam: { team: tenant
            ? { externalOrgId: TARGET.organizationId, externalTeamId: TARGET.teamId } : null } }))
        }
        const capture = createSidebarMenuFixtures({ session: (me) => {
          heldMe = { ...me, auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
            context: { ...me.context, teamId: serverTeam === 'target' ? TARGET_TEAM : ids.team },
            uoaTeams: [{ ...SOURCE, active: serverTeam === 'source' }, { ...TARGET, active: serverTeam === 'target' }] }
          return heldMe
        } })
        return capture.respond({ request: () => request, fulfill: (options) => route.fulfill({
          ...options, headers: { ...options.headers, ...cors(request) },
        }) })
      }
      if (path === '/api/auth/tenant-handoff') {
        assert.equal(headers['x-nessie-account-slot'], selectedSlot, 'mint identifies the selected source account')
        assert.ok(headers.cookie?.includes(`nessie_refresh_${selectedSlot}=family-a-cookie`))
        assert.equal(request.postDataJSON().targetOrigin, TENANT)
        handoffs += 1
        return json(route, { proof: `synthetic-target-account-a-proof-${handoffs}` })
      }
      if (path === '/api/auth/providers' && renewalCode) return json(route, [
        { providerId: 'uoa', type: 'uoa', label: 'Continue with UOA', enabled: true, autoRedirect: false },
      ])
      if (path === '/api/auth/refresh') {
        const body = request.postDataJSON()
        if (!body?.handoff) {
          ordinaryRefreshes += 1
          if (headers.origin === TENANT) entryTenantRefreshes += 1
          if (scenario === 'entry-throttled' && headers.origin === TENANT && !exchanges) return route.fulfill({ status: 429,
            json: { error: { code: 'RATE_LIMITED' } }, headers: { ...cors(request), 'retry-after': '600' } })
          if (renewalCode && !exchanges) return route.fulfill({ status: 403,
            json: { error: { code: renewalCode, message: 'Sign in again and select this team to continue.' } },
            headers: cors(request) })
          if (headers.origin === TENANT) ordinaryDestinationRefreshes += 1
          return error(route)
        }
        redemptions += 1
        if (scenario === 'invalid') return error(route)
        if (scenario === 'throttled' && redemptions === 1) {
          throttledAt = Date.now()
          return route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED' } },
            headers: { ...cors(request), 'retry-after': '5' } })
        }
        if (scenario === 'throttled' && handoffs === 1) return error(route)
        if (scenario === 'throttled') {
          assert.ok(Date.now() - throttledAt >= 5_000, 'no request before Retry-After')
          assert.equal(handoffs, 2, 'the source issues a fresh proof after the cooldown')
        }
        assert.equal(headers.origin, TENANT)
        assert.equal(headers['x-nessie-account-slot'], undefined, 'the destination cannot invent a slot')
        assert.ok(headers.cookie?.includes(`nessie_refresh_${selectedSlot}=family-a-cookie`))
        assert.ok(headers.cookie?.includes(`nessie_refresh_${SLOT_B}=family-b-cookie`))
        assert.equal(body.handoff, `synthetic-target-account-a-proof-${handoffs}`)
        assert.equal(new URL(request.frame().url()).hash, '', 'framework removes the proof before redemption')
        emptyDestinationAtRedemption = await request.frame().evaluate(() => localStorage.getItem('nessie.admin.token')) === null
        assert.equal(emptyDestinationAtRedemption, scenario !== 'stale' && !entryFailure,
          'pending restoration keeps its destination bearer until explicit sign-in applies')
        return json(route, { me: heldMe, token: TOKEN_TARGET, accountSlot: selectedSlot })
      }
      if (path === '/api/auth/providers/uoa/authorize') {
        authorizations += 1
        assert.equal(url.searchParams.get('redirectUri'), `${APP}/login`)
        assert.equal(url.searchParams.get('teamHint'), renewalCode ? null : TARGET.teamId)
        assert.equal(url.searchParams.get('organizationId'), TARGET.organizationId)
        return json(route, { authorizeUrl: `${PROVIDER}/signin?state=${url.searchParams.get('state')}` })
      }
      if (path === '/api/auth/session' && (reauthorizing || renewalCode)) {
        exchanges += 1
        assert.equal(request.postDataJSON().organizationId, TARGET.organizationId)
        await exchangeGate
        assert.deepEqual(request.postDataJSON().expectedTeam,
          renewalCode ? undefined : { organizationId: TARGET.organizationId, teamId: TARGET.teamId })
        if (renewalCode) {
          heldMe = fixture.me()
          selectedSlot = headers['x-nessie-account-slot']
          assert.ok(selectedSlot && selectedSlot !== SLOT_A && selectedSlot !== SLOT_B,
            'interactive sign-in creates its own selected cookie slot')
          await context.addCookies([{ name: `nessie_refresh_${selectedSlot}`, value: 'family-a-cookie',
            domain: 'api.nessie.test', path: '/api/auth', secure: true, httpOnly: true, sameSite: 'None' }])
        }
        serverTeam = 'target'
        heldMe = { ...heldMe, context: { ...heldMe.context, teamId: TARGET_TEAM },
          uoaTeams: [{ ...SOURCE, active: false }, { ...TARGET, active: true }] }
        releaseRestoration()
        return json(route, { me: heldMe, token: TOKEN_TARGET, accountSlot: selectedSlot })
      }
      if (path === '/api/auth/uoa/team') {
        if (reauthorizing) return route.fulfill({ status: 403,
          json: { error: { code: 'UOA_SESSION_REQUIRED' } }, headers: cors(request) })
        assert.equal(request.postDataJSON().teamId, TARGET.teamId)
        serverTeam = 'target'
        heldMe = { ...heldMe, context: { ...heldMe.context, teamId: TARGET_TEAM },
          uoaTeams: [{ ...SOURCE, active: false }, { ...TARGET, active: true }] }
        return json(route, { me: heldMe, token: TOKEN_TARGET })
      }
      if (path === '/api/hosts/resolve') {
        if (scenario === 'return-validation' && url.searchParams.get('host') === 'acme.nessie.test'
          && headers.origin === APP) { validationStarted(); await validationGate }
        return json(route, url.searchParams.get('host') === 'nessie.test'
          ? { kind: null, ...(entryFailure || ['shared-entry', 'return-validation', 'renewal-proof', 'renewal-team'].includes(scenario)
            ? { teamHostBaseDomain: 'nessie.test', signInOrigin: APP } : {}) }
          : { kind: 'organisation', organisation: { externalOrgId: 'external-org', name: 'Acme', slug: 'acme' },
            signInOrigin: APP })
      }
      if (path === '/api/hosts/team' && scenario === 'organisation-root') return json(route, { team: null })
      if (path === '/api/hosts/team') return json(route, { team: { externalOrgId: TARGET.organizationId,
        externalTeamId: TARGET.teamId } })
      if (path === '/api/hosts/address') {
        assert.equal(url.searchParams.get('shape'), 'path')
        addressAttempts += 1
        if (scenario === 'shared-entry' && addressAttempts === 1) return json(route, { url: null })
        return json(route, { url: TENANT + '/design' })
      }
      // The fixture's ordinary product reads retain CORS even though they are
      // served on another synthetic origin.
      const responseRoute = { request: () => request, fulfill: (options) => route.fulfill({
        ...options, headers: { ...options.headers, ...cors(request) },
      }) }
      return fixture.respond(responseRoute)
    }
    if (url.origin === PROVIDER) {
      const params = new URLSearchParams({ state: url.searchParams.get('state') })
      params.set(scenario === 'cancel' ? 'error' : 'code', scenario === 'cancel' ? 'access_denied' : 'fixture-code')
      return route.fulfill({ contentType: 'text/html', body:
        `<h1>Identity provider fixture</h1><a href="${APP}/login?${params}">Continue</a>` })
    }
    if (url.origin === APP || url.origin === TENANT) {
      try {
        return await proxy(route)
      } catch (error) {
        if (!closing) throw error
        return route.abort().catch(() => undefined)
      }
    }
    return route.abort()
  })
  const page = await context.newPage()
  await page.routeWebSocket('**/*', (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (error) => console.error(`Fixture page error: ${error.message}`))
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
  page.on('requestfailed', (request) => console.error(`Fixture request failed: ${request.url()} ${request.failure()?.errorText}`))
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(120_000)
  try {
    if (scenario === 'organisation-root') {
      const portalTeam = label => page.getByRole('button').filter({ has: page.getByText(label, { exact: true }) })
      await page.goto(`${APP}/channels`)
      await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
      await page.goto(TENANT)
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      await page.screenshot({ path: resolve(SHOTS, `organisation-root-sign-in-${width}.png`) })
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await portalTeam(TARGET.label).waitFor()
      await portalTeam(SOURCE.label).waitFor()
      assert.equal(new URL(page.url()).origin, TENANT)
      assert.equal(await page.locator('.admin-shell').count(), 0, 'multiple held teams open the organisation portal')
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot')).slot), SLOT_A)
      assert.deepEqual([handoffs, redemptions, authorizations, exchanges], [1, 1, 0, 0])
      await page.screenshot({ path: resolve(SHOTS, `organisation-root-portal-${width}.png`) })
      await page.reload()
      await portalTeam(TARGET.label).waitFor()
      assert.deepEqual([handoffs, redemptions, authorizations, exchanges], [1, 1, 0, 0])
      await page.screenshot({ path: resolve(SHOTS, `organisation-root-reload-${width}.png`) })
      return
    }
    if (entryFailure) {
      const openWaitingEntry = async (path) => {
        const throttled = scenario === 'entry-throttled'
          ? page.waitForResponse((response) => response.url().endsWith('/api/auth/refresh') && response.status() === 429)
          : null
        await page.goto(`${TENANT}${path}`)
        // Restoration is still running, so the wait has no words yet: the card is what is up.
        await page.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
        if (!before) {
          // An ordinary wait shows no button; the tenant's sign-in appears once it has run long.
          assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
          await page.screenshot({ path: resolve(SHOTS, `${scenario}-opening-${width}.png`) })
        }
        if (throttled) await throttled
        if (!before) await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      }
      await openWaitingEntry(scenario === 'entry-stalled' ? '/' : recoveryPath)
      assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), before ? 0 : 1)
      await page.screenshot({ path: resolve(SHOTS, `${scenario}-waiting-${width}.png`) })
      if (!before) {
        const waitingUrl = page.url()
        await page.getByRole('button', { name: 'Sign in', exact: true }).click()
        await page.getByRole('button', { name: 'Get in', exact: true }).waitFor()
        assert.equal(new URL(page.url()).searchParams.get('return'), waitingUrl)
        await openWaitingEntry(new URL(waitingUrl).pathname)
      }
      const waitingRefreshes = entryTenantRefreshes
      await page.getByText('Your access could not be checked right now.', { exact: false }).waitFor({ timeout: 45_000 })
      assert.equal(await page.locator('.admin-shell').count(), 0, 'the previous team is never mounted')
      assert.equal(entryTenantRefreshes, waitingRefreshes, 'waiting does not bypass Retry-After')
      assert.equal(entryTenantRefreshes, scenario === 'entry-stalled' ? 0 : before ? 1 : 2)
      await page.screenshot({ path: resolve(SHOTS, `${scenario}-error-${width}.png`) })
      if (before) {
        assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
        return
      }
    }
    if (renewalCode) {
      if (!entryFailure) {
        const rejected = page.waitForResponse((response) => response.url().endsWith('/api/auth/refresh') && response.status() === 403, { timeout: 120_000 }).catch((error) => error)
        await page.goto(`${TENANT}${recoveryPath}`)
        const rejection = await rejected
        if (rejection instanceof Error) throw rejection
        if (before) {
          await page.getByText('Opening your team…', { exact: true }).waitFor()
          await page.screenshot({ path: resolve(SHOTS, `${scenario}-waiting-${width}.png`) })
          await page.getByText('Your access could not be checked right now.', { exact: false }).waitFor({ timeout: 45_000 })
          assert.ok(ordinaryRefreshes > 2, 'base revision retries the definitive refusal')
          await page.screenshot({ path: resolve(SHOTS, `${scenario}-error-${width}.png`) })
          return
        }
        await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
        await page.screenshot({ path: resolve(SHOTS, `${scenario}-entry-${width}.png`) })
        assert.equal(ordinaryRefreshes, 1, 'the tenant settles after one refused renewal')
      }
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.getByRole('button', { name: 'Get in', exact: true }).waitFor()
      await page.screenshot({ path: resolve(SHOTS, `${scenario}-login-${width}.png`) })
      if (!entryFailure) assert.equal(ordinaryRefreshes, 2, 'canonical restoration also settles after one refusal')
      await page.getByRole('button', { name: 'Get in', exact: true }).click()
      await page.waitForURL((url) => url.origin === PROVIDER)
      await page.screenshot({ path: resolve(SHOTS, `${scenario}-provider-${width}.png`) })
      const exchanging = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/session')
      await page.getByRole('link', { name: 'Continue', exact: true }).click()
      await exchanging
      await page.screenshot({ path: resolve(SHOTS, `${scenario}-callback-${width}.png`) })
      releaseExchange()
      await page.waitForURL(`${TENANT}${recoveryPath}`)
      await page.locator('.admin-shell').waitFor()
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      if (scenario === 'entry-stalled') await page.waitForURL(`${TENANT}${channelLanding}`)
      else await page.getByText('To do', { exact: true }).waitFor()
      assert.equal(authorizations, 1)
      assert.equal(exchanges, 1)
      assert.equal(handoffs, 1)
      assert.equal(redemptions, 1)
      await page.screenshot({ path: resolve(SHOTS, `${scenario}-${entryFailure ? 'destination' : 'board'}-${width}.png`), fullPage: true })
      if (entryFailure) {
        await page.reload()
        await page.locator('.admin-shell').waitFor()
        await page.locator('.entry-stage').waitFor({ state: 'detached' })
        assert.equal(new URL(page.url()).pathname, scenario === 'entry-stalled' ? channelLanding : recoveryPath)
        await page.goto(TENANT)
        await page.locator('.admin-shell').waitFor()
        await page.locator('.entry-stage').waitFor({ state: 'detached' })
        await page.waitForURL(`${TENANT}${channelLanding}`)
        assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
        assert.equal(authorizations, 1, 'reopening the tenant needs no further sign-in')
        await page.screenshot({ path: resolve(SHOTS, `${scenario}-reopen-${width}.png`), fullPage: true })
      }
      return
    }
    if (scenario === 'invalid') {
      await page.goto(`${TENANT}/design/channels#nessie-handoff=synthetic-refused-proof`)
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(new URL(page.url()).hash, '')
      assert.equal(unrelatedReads, 0, 'a saved account is never tried after a refused incoming handoff')
      assert.equal(ordinaryDestinationRefreshes, 0)
      await page.reload()
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      assert.equal(unrelatedReads, 0)
      assert.equal(ordinaryDestinationRefreshes, 0, 'the terminal fence survives a reload')
    } else if (scenario === 'return-validation') {
      const target = `${TENANT}/design/settings/profile`
      await page.goto(`${APP}/settings/profile?return=${encodeURIComponent(target)}`)
      await validationRequested
      await page.getByRole('status').waitFor()
      assert.equal(await page.locator('.admin-shell').count(), 0, 'shared entry waits for return validation')
      assert.equal(addressAttempts, 0, 'the active team cannot replace the requested destination')
      await page.screenshot({ path: resolve(SHOTS, `return-validation-waiting-${width}.png`) })
      releaseValidation()
      await page.waitForURL(target)
      await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
      assert.equal(addressAttempts, 0)
      assert.equal(handoffs, 1)
      assert.equal(redemptions, 1)
    } else if (scenario === 'shared-entry') {
      await page.goto(`${APP}/settings/profile`)
      await page.getByRole('alert').waitFor()
      await page.screenshot({ path: resolve(SHOTS, `shared-unavailable-${width}.png`) })
      assert.equal(await page.locator('.admin-shell').count(), 0,
        `shared entry must wait: origin=${new URL(page.url()).origin}, address reads=${addressAttempts}`)
      assert.equal(addressAttempts, 1, 'effect replay cannot silently retry an unavailable address')
      await page.getByRole('button', { name: 'Try again' }).click()
      await page.waitForURL(`${TENANT}/design/settings/profile`)
      await page.locator('.admin-shell').waitFor()
      await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
      assert.equal(handoffs, 1)
      assert.equal(redemptions, 1)
      assert.equal(addressAttempts, 2)
    } else {
      await page.goto(`${APP}/channels`)
      await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
      const stored = await context.storageState()
      assert.equal(stored.origins.some((origin) => origin.origin === TENANT), false,
        'the destination begins without a bearer or account-slot selector')
      if (scenario === 'switch') {
        await page.getByRole('button', { name: 'Switch team', exact: true }).click()
        await page.getByRole('menu').getByRole('button', { name: 'KiloMayo', exact: true }).click()
      } else {
        await page.goto(`${TENANT}/design/channels`)
        if (scenario !== 'stale') {
          await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
          if (scenario === 'throttled' || reauthorizing) {
            await page.screenshot({ path: resolve(SHOTS, `${scenario}-entry-${width}.png`) })
          }
          const paused = scenario === 'throttled'
            ? page.waitForResponse((response) => response.url().endsWith('/api/auth/refresh') && response.status() === 429)
            : null
          await page.getByRole('button', { name: 'Sign in', exact: true }).click()
          if (paused) {
            await paused
            await page.screenshot({ path: resolve(SHOTS, `waiting-${width}.png`) })
          }
        }
      }
      if (reauthorizing) {
        await page.waitForURL((url) => url.origin === PROVIDER)
        assert.equal(handoffs, 0, 'the source completes target authorization before handoff')
        await page.screenshot({ path: resolve(SHOTS, `${scenario}-provider-${width}.png`) })
        const exchangeStarted = scenario !== 'cancel'
          ? page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/session')
          : null
        await page.getByRole('link', { name: 'Continue', exact: true }).click()
        if (exchangeStarted) {
          await exchangeStarted
          await page.screenshot({ path: resolve(SHOTS, `${scenario}-callback-${width}.png`) })
          releaseExchange()
        }
        if (scenario === 'cancel') {
          await page.waitForURL((url) => url.origin === APP && url.pathname === '/channels')
          await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
          assert.equal(exchanges, 0)
          assert.equal(handoffs, 0)
          assert.equal(authorizations, 1, 'cancelling cannot restart sign-in')
          assert.equal(await page.evaluate(() => sessionStorage.getItem('nessie.tenant-return')), null)
          await page.screenshot({ path: resolve(SHOTS, `cancel-${width}.png`), fullPage: true })
          return
        }
        assert.equal(authorizations, 1)
      }
      await page.waitForURL((url) => url.origin === TENANT && url.hash === '')
      await page.getByRole('button', { name: 'Switch team', exact: true }).waitFor()
      assert.equal(handoffs, scenario === 'throttled' ? 2 : 1)
      assert.equal(redemptions, scenario === 'throttled' ? 2 : 1, 'each proof is redeemed once')
      assert.equal(emptyDestinationAtRedemption, scenario !== 'stale')
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot')).slot), SLOT_A)
      assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
    }
    assert.equal(await page.locator('.admin-shell').count(), scenario === 'invalid' ? 0 : 1)
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    await page.screenshot({ path: resolve(SHOTS, `${scenario}-${width}.png`), fullPage: true })
  } catch (error) {
    await page.screenshot({ path: resolve(SHOTS, `${scenario}-failed-${width}.png`) }).catch(() => undefined)
    console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 2000))
    throw error
  } finally {
    closing = true
    releaseRestoration()
    releaseExchange()
    releaseValidation()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }
}

await mkdir(SHOTS, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const scenarios = process.env.NESSIE_TENANT_HANDOFF_SCENARIOS?.split(',')
    ?? ['switch', 'return', 'invalid', 'throttled', 'reauthorize', 'cancel', 'stale', 'shared-entry', 'return-validation',
      'renewal-proof', 'renewal-team', 'entry-stalled', 'entry-throttled', 'organisation-root', ...TEAM_SWITCH_SCENARIOS,
      ...DIRECT_HANDOFF_SCENARIOS, ...TEAM_ARRIVAL_SCENARIOS]
  const widths = process.env.NESSIE_TENANT_HANDOFF_WIDTHS?.split(',').map(Number) ?? [1280, 390]
  assert.ok(widths.length > 0 && widths.every((width) => [1280, 390].includes(width)), 'choose desktop or phone widths')
  for (const width of widths) for (const scenario of scenarios) {
    if (TEAM_SWITCH_SCENARIOS.includes(scenario)) await runTeamSwitchFlow(browser, scenario, width, SHOTS)
    else if (DIRECT_HANDOFF_SCENARIOS.includes(scenario)) await runDirectHandoffFlow(browser, scenario, width, SHOTS)
    else if (TEAM_ARRIVAL_SCENARIOS.includes(scenario)) await runTeamArrivalFlow(browser, scenario, width, SHOTS)
    else await run(browser, scenario, width)
    console.log(`Tenant handoff: ${scenario} at ${width}px passed.`)
  }
  console.log(`Tenant handoff: ${scenarios.length * widths.length} tenant-session browser scenarios passed.`)
} finally { await browser.close(); await stopProcess(admin) }
