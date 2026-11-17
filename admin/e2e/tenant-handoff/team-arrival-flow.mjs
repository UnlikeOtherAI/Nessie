import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { createAdminProxy } from './admin-proxy.mjs'

// Sign-in finishes on the team's own address (docs/standards/team-hosts.md).
// The provider delivers the code to `<team>/login` on the organisation's
// address, and that one document exchanges it and opens the team: no callback
// on the shared entry, no handoff minted or redeemed, no team or address read.
//
// `team-arrival` signs in at the product's own address. `team-arrival-return`
// starts signed out on a team screen, whose Sign in opens the provider itself,
// and comes back to that screen: one sign-in page, none on the shared entry.
// `team-arrival-held` is the same press in a browser that already holds a
// signed-in account, which goes through the shared entry so that sign-in can
// be carried over. `team-arrival-fallback` is a sign-in that resolved no team
// (or an identity service that does not know the template): the code returns
// to the shared entry on the redirect that was asked for, and the existing
// chain completes it.
//
// With NESSIE_TENANT_RECOVERY_BEFORE=1 the same journeys run the base client's
// path, which finishes on the shared entry and hands the session over, so the
// two can be compared. NESSIE_TENANT_DOOR_BEFORE=1 runs `team-arrival-return`
// against a client whose door still goes to the shared entry first.
export const TEAM_ARRIVAL_SCENARIOS = ['team-arrival', 'team-arrival-return', 'team-arrival-held',
  'team-arrival-fallback']

const APP = 'https://nessie.test'
const TENANT = 'https://acme.nessie.test'
const API = 'https://api.nessie.test'
const PROVIDER = 'https://identity.nessie.test'
const ARRIVAL_REDIRECT = `${APP}/login?arrive=team`
const TEAM_ADDRESS = `${TENANT}/design/login`
const TARGET_TEAM = '99999999-9999-4999-8999-999999999999'
const TARGET = { organizationId: 'external-org', teamId: 'target', label: 'KiloMayo' }
const TOKEN = `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  exp: Math.floor(Date.now() / 1000) + 3600, team: 'target',
})).toString('base64url')}.fixture`

export const runTeamArrivalFlow = async (browser, scenario, width, shots) => {
  const before = process.env.NESSIE_TENANT_RECOVERY_BEFORE === '1'
  // The code comes back to the shared entry, which exchanges it and hands the session over.
  const shared = before || scenario === 'team-arrival-fallback'
  const asksFor = before ? `${APP}/login` : ARRIVAL_REDIRECT
  const held = scenario === 'team-arrival-held'
  const returning = scenario === 'team-arrival-return' || held
  // A signed-out press on the team's own door opens the provider from there.
  const direct = returning && !held && !before && process.env.NESSIE_TENANT_DOOR_BEFORE !== '1'
  const asked = `/design/projects/${ids.delivery}/board`
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  const fixture = createSidebarMenuFixtures({ session: (me) => ({
    ...me, auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    context: { ...me.context, teamId: TARGET_TEAM }, uoaTeams: [{ ...TARGET, active: true }],
  }) })
  // `ambient`: the team address trying whatever account this browser already
  // holds, between leaving for the provider and the arriving sign-in giving it
  // a session. A signed-out visit before the launch tries one, as it should.
  const counts = { authorize: 0, exchange: 0, redeem: 0, teamRead: 0, address: 0, mint: 0, ambient: 0 }
  let launched = false
  let tenantSignedIn = false
  const laterRefreshes = []
  const documents = []
  const codeInAddressAtExchange = []
  let releaseExchange
  const exchangeGate = new Promise((done) => { releaseExchange = done })
  let closing = false
  let exchangedSlot = null
  const proxy = createAdminProxy(context)
  const cors = (request) => ({
    'access-control-allow-origin': request.headers().origin ?? APP,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'authorization,content-type,x-nessie-account-slot',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  })
  const json = (route, data) => route.fulfill({ status: 200, json: { data }, headers: cors(route.request()) })
  const refused = (route) => route.fulfill({ status: 401,
    json: { error: { code: 'UNAUTHENTICATED', message: 'No session.' } }, headers: cors(route.request()) })
  const session = (slot, extra = {}) => ({ me: fixture.me(), token: TOKEN, accountSlot: slot, ...extra })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.isNavigationRequest() && request.frame() === request.frame().page().mainFrame()) {
      documents.push(`${url.origin}${url.pathname}`)
    }
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) })
      const path = url.pathname
      const headers = await request.allHeaders()
      if (path === '/api/auth/me' && !headers.authorization) return refused(route)
      if (path === '/api/themes') return json(route, { themes: [], organizationDefault: null,
        teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
      if (path === '/api/auth/providers') return json(route, [{
        providerId: 'uoa', type: 'uoa', label: 'Continue with UOA', enabled: true, autoRedirect: false,
        teamSignIn: { redirectUri: ARRIVAL_REDIRECT, cookieDomain: 'nessie.test' },
      }])
      if (path === '/api/auth/providers/uoa/authorize') {
        counts.authorize += 1
        assert.equal(url.searchParams.get('redirectUri'), asksFor, 'the browser asks to finish on a team address')
        assert.equal(url.searchParams.get('organizationId'), returning ? TARGET.organizationId : null)
        assert.equal(url.searchParams.get('teamHint'), direct ? 'design' : null,
          'the team the address names is the team asked for')
        assert.equal(headers.origin, direct ? TENANT : APP)
        return json(route, { authorizeUrl: `${PROVIDER}/signin?state=${url.searchParams.get('state')}` })
      }
      if (path === '/api/auth/session') {
        counts.exchange += 1
        const body = request.postDataJSON()
        assert.equal(headers.origin, shared ? APP : TENANT)
        assert.equal(body.code, 'fixture-code')
        assert.match(body.codeVerifier, /^[0-9a-f]{64}$/, 'the verifier travelled with the browser')
        assert.equal(body.redirectUri, shared ? asksFor : TEAM_ADDRESS,
          'the code is exchanged with the address it arrived on')
        if (!before) {
          assert.equal(body.browserHandoff, undefined)
          assert.equal(body.activeTeamHandoff, shared ? true : undefined)
        }
        assert.equal(body.organizationId, returning ? TARGET.organizationId : undefined)
        codeInAddressAtExchange.push(new URL(request.frame().url()).searchParams.has('code'))
        await exchangeGate
        exchangedSlot = headers['x-nessie-account-slot']
        assert.match(exchangedSlot ?? '', /^[0-9a-f]{16}$/, 'the sign-in gets a slot of its own')
        await context.addCookies([{ name: `nessie_refresh_${exchangedSlot}`, value: 'family-cookie',
          domain: 'api.nessie.test', path: '/api/auth', secure: true, httpOnly: true, sameSite: 'None' }])
        if (!shared) tenantSignedIn = true
        return json(route, session(exchangedSlot, shared
          ? { tenantHandoff: { url: `${TENANT}${returning ? asked : '/design/channels'}#nessie-handoff=fallback-proof` } }
          : { tenantTeam: { externalOrgId: TARGET.organizationId, externalTeamId: TARGET.teamId },
            tenantTeamPath: '/design' }))
      }
      if (path === '/api/auth/refresh') {
        const body = request.postDataJSON()
        if (!body?.handoff) {
          if (headers.origin === TENANT && launched && !tenantSignedIn) counts.ambient += 1
          else if (headers.origin === TENANT && launched) laterRefreshes.push(Object.keys(body ?? {}))
          return refused(route)
        }
        counts.redeem += 1
        assert.equal(body.handoff, 'fallback-proof')
        tenantSignedIn = true
        return json(route, session(exchangedSlot, {
          tenantTeam: { externalOrgId: TARGET.organizationId, externalTeamId: TARGET.teamId }, tenantTeamPath: '/design' }))
      }
      if (path === '/api/auth/accounts' && held) return json(route, { accounts: [{
        slot: 'fedcba9876543210', user: fixture.me().user, auth: { providerId: 'uoa', providerType: 'uoa' },
        context: fixture.me().context,
      }] })
      if (path === '/api/hosts/resolve') {
        return json(route, url.searchParams.get('host') === 'nessie.test'
          ? { kind: null, teamHostBaseDomain: 'nessie.test', signInOrigin: APP }
          : { kind: 'organisation', signInOrigin: APP,
            organisation: { externalOrgId: 'external-org', name: 'Acme', slug: 'acme', iconUrl: null } })
      }
      if (path === '/api/hosts/team') counts.teamRead += 1
      if (path === '/api/hosts/address') counts.address += 1
      if (path === '/api/auth/tenant-handoff') counts.mint += 1
      if (['/api/hosts/team', '/api/hosts/address', '/api/auth/tenant-handoff'].includes(path)) {
        return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED' } }, headers: cors(request) })
      }
      return fixture.respond({ request: () => request, fulfill: (options) => route.fulfill({
        ...options, headers: { ...options.headers, ...cors(request) } }) })
    }
    if (url.origin === PROVIDER) {
      launched = true
      // The identity service fills the team template for the team that was chosen.
      const callback = new URL(shared ? asksFor : TEAM_ADDRESS)
      callback.searchParams.set('code', 'fixture-code')
      callback.searchParams.set('state', url.searchParams.get('state'))
      return route.fulfill({ contentType: 'text/html', body:
        `<h1>Identity provider fixture</h1><a href="${callback.href}">KiloMayo</a>` })
    }
    if (url.origin === APP || url.origin === TENANT) {
      try { return await proxy(route) } catch (error) {
        if (!closing) throw error
        return route.abort().catch(() => undefined)
      }
    }
    return route.abort()
  })
  const page = await context.newPage()
  await page.routeWebSocket('**/*', (socket) => socket.onMessage(() => {}))
  page.on('pageerror', (error) => console.error(`Fixture page error: ${error.message}`))
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(120_000)
  const pendingCopies = async () => (await context.cookies()).filter(({ name }) => name.startsWith('__Secure-nessie_signin_'))
  try {
    if (returning) {
      // Signed out on a team screen: the team's own door.
      await page.goto(`${TENANT}${asked}`)
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
      await page.screenshot({ path: resolve(shots, `${scenario}-door-${width}.png`) })
      const door = documents.length
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      if (direct) {
        await page.waitForURL((url) => url.origin === PROVIDER)
        assert.deepEqual(documents.slice(door), [`${PROVIDER}/signin`],
          'the door opens the provider, and nothing between')
      }
    } else {
      await page.goto(`${APP}/login`)
    }
    if (!direct) {
      await page.getByRole('button', { name: 'Get in', exact: true }).waitFor()
      if (returning) await page.screenshot({ path: resolve(shots, `${scenario}-shared-entry-${width}.png`) })
      await page.getByRole('button', { name: 'Get in', exact: true }).click()
    }
    await page.waitForURL((url) => url.origin === PROVIDER)
    await page.screenshot({ path: resolve(shots, `${scenario}-provider-${width}.png`) })
    const [copy] = await pendingCopies()
    if (!before) {
      assert.ok(copy, 'the pending sign-in travels with the browser')
      assert.deepEqual([copy.domain, copy.path, copy.secure, copy.httpOnly, copy.sameSite],
        ['.nessie.test', '/', true, false, 'Lax'])
    }
    const provider = documents.length
    const exchanging = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/session')
    await page.getByRole('link', { name: 'KiloMayo', exact: true }).click()
    await exchanging
    if (!shared) {
      // One waiting card on the team's address, naming the organisation until the team is known.
      assert.equal(new URL(page.url()).origin, TENANT)
      await page.locator('.entry-stage').getByText('Acme', { exact: true }).waitFor()
    } else {
      await page.locator('.entry-stage').waitFor()
    }
    assert.equal(await page.locator('.admin-shell').count(), 0)
    await page.screenshot({ path: resolve(shots, `${scenario}-exchanging-${width}.png`) })
    releaseExchange()
    await page.locator('.admin-shell').waitFor()
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    const landed = new URL(page.url())
    assert.equal(landed.origin, TENANT)
    assert.equal(landed.search, '')
    if (returning) assert.equal(landed.pathname, asked, 'the screen that was asked for opens')
    else assert.ok(landed.pathname.startsWith('/design/channels'), landed.pathname)
    assert.deepEqual(await pendingCopies(), [], 'the address the code arrived on removed the copy')
    assert.deepEqual(codeInAddressAtExchange, [shared], 'a team address is cleaned before its code is spent')
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('nessie.admin.account-slot')).slot),
      exchangedSlot)
    if (shared) {
      assert.deepEqual(documents.slice(provider),
        [`${APP}/login`, `${TENANT}${returning ? asked : '/design/channels'}`])
      assert.deepEqual(counts, { authorize: 1, exchange: 1, redeem: 1, teamRead: 0, address: 0, mint: 0, ambient: 0 })
    } else {
      assert.deepEqual(documents.slice(provider), [TEAM_ADDRESS], 'one document from the provider to the team')
      assert.deepEqual(counts, { authorize: 1, exchange: 1, redeem: 0, teamRead: 0, address: 0, mint: 0, ambient: 0 })
    }
    console.log(JSON.stringify({ scenario, width, counts, laterRefreshes, documents: documents.slice(provider) }))
    await page.screenshot({ path: resolve(shots, `${scenario}-${width}.png`), fullPage: true })
  } catch (error) {
    await page.screenshot({ path: resolve(shots, `${scenario}-failed-${width}.png`) }).catch(() => undefined)
    console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 2000))
    throw error
  } finally {
    closing = true
    releaseExchange()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }
}
