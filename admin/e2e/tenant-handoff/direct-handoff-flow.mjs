import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { createAdminProxy } from './admin-proxy.mjs'
import { runSharedEntryFlow } from './shared-entry-flow.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

// The sign-in chain carries its destination (docs/standards/team-hosts.md):
// an exchange or switch that answers `tenantHandoff` leaves for the team
// address at once, and the redeemed proof's `tenantTeam` answers the
// destination's team read. Neither journey may ask /api/hosts/team,
// /api/hosts/address or /api/auth/tenant-handoff.
//
// `shared-sign-in` signs in at the product's own address with no return. The
// exchange must ask for the address of the team it signs into
// (`activeTeamHandoff`) and leave for it at once: no shell on the shared
// entry, no address read and no proof minted afterwards. With
// NESSIE_TENANT_RECOVERY_BEFORE=1 it runs the base client's path instead, which
// asks for both, so the two can be compared.
export const DIRECT_HANDOFF_SCENARIOS = [
  'invitation-return', 'invitation-signed-out', 'invitation-cancel', 'invitation-back', 'invitation-reauthorize',
  'invitation-refused', 'invitation-malformed',
  'first-paint', 'direct-handoff', 'direct-handoff-host-race', 'direct-handoff-path-mismatch', 'switch-handoff',
  'shared-sign-in', 'shared-stalled', 'shared-stale-response', 'incoming-retry', 'departure-retry', 'renewal-retry',
]

const APP = 'https://nessie.test'
const TENANT = 'https://acme.nessie.test'
const API = 'https://api.nessie.test'
const PROVIDER = 'https://identity.nessie.test'
const SLOT = '0123456789abcdef'
const TARGET_TEAM = '99999999-9999-4999-8999-999999999999'
const SOURCE = { organizationId: 'external-org', teamId: 'source', label: 'UnlikeOtherAI' }
const TARGET = { organizationId: 'external-org', teamId: 'target', label: 'KiloMayo' }
const RETURN = `${TENANT}/design/channels`
const token = (team) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  exp: Math.floor(Date.now() / 1000) + 3600, team,
})).toString('base64url')}.fixture`
const TOKEN_SOURCE = token('source')
const TOKEN_TARGET = token('target')

export const runDirectHandoffFlow = async (browser, scenario, width, shots) => {
  const invitation = scenario.startsWith('invitation-')
  const signedOutInvitation = scenario === 'invitation-signed-out'
  const holdTenantHost = scenario === 'direct-handoff-host-race'
  const changedPath = scenario === 'direct-handoff-path-mismatch'
  if (holdTenantHost || changedPath) scenario = 'direct-handoff'
  const sharedStalled = ['shared-stalled', 'shared-stale-response'].includes(scenario)
  const renewalRetry = scenario === 'renewal-retry'
  let renewalReadyAt = 0
  let renewalLookups = 0
  let canonicalNavigations = 0
  let releaseCanonical
  const canonicalGate = new Promise(resolve => { releaseCanonical = resolve })
  let canonicalStarted
  const canonicalRequested = new Promise(resolve => { canonicalStarted = resolve })
  const lookupStarts = Array.from({ length: 2 }, () => {
    let resolve
    const promise = new Promise(done => { resolve = done })
    return { promise, resolve }
  })
  const incomingRetry = scenario === 'incoming-retry'
  const departureRetry = scenario === 'departure-retry'
  const sharedEntry = scenario === 'shared-sign-in' || sharedStalled || incomingRetry || departureRetry || renewalRetry
  let expiredProof = false
  let blockedDeparture = false
  let releaseRestoration
  const restorationGate = new Promise(resolve => { releaseRestoration = resolve })
  let restorationAnswered = false
  let bootTenantAnswers = 0
  const before = process.env.NESSIE_TENANT_RECOVERY_BEFORE === '1'
  // What the shared entry asked the API for after the exchange answered, and
  // whether it ever mounted the app's shell.
  const sharedEntryReads = []
  let exchangeAnswered = false
  let sharedEntryShell = false
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  let serverTeam = scenario === 'switch-handoff' || invitation ? 'source' : 'target'
  const session = (me) => ({
    ...me, auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    context: { ...me.context, teamId: serverTeam === 'target' ? TARGET_TEAM : ids.team },
    uoaTeams: [{ ...SOURCE, active: serverTeam === 'source' }, { ...TARGET, active: serverTeam === 'target' }],
  })
  const fixture = createSidebarMenuFixtures({ session })
  const counts = { authorize: 0, exchange: 0, switch: 0, redeem: 0, teamRead: 0, address: 0, mint: 0 }
  const documents = []
  let releaseValidation
  const validation = new Promise((done) => { releaseValidation = done })
  let releaseExchange
  const exchangeGate = new Promise((done) => { releaseExchange = done })
  let releaseTenantHost
  const tenantHostGate = new Promise((done) => { releaseTenantHost = done })
  let closing = false
  let exchangedSlot = SLOT
  const proxy = createAdminProxy(context)
  const cors = (request) => ({
    'access-control-allow-origin': request.headers().origin ?? APP,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'authorization,content-type,x-nessie-account-slot',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  })
  const json = (route, data, status = 200) => route.fulfill({ status, json: { data }, headers: cors(route.request()) })
  const refused = (route) => route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'No session.' } },
    headers: cors(route.request()) })
  if (sharedStalled || scenario === 'switch-handoff' || (invitation && !signedOutInvitation)) {
    await context.addCookies([{ name: `nessie_refresh_${SLOT}`, value: 'family-cookie', domain: 'api.nessie.test',
      path: '/api/auth', secure: true, httpOnly: true, sameSite: 'None' }])
    await context.addInitScript(({ app, value, slot, invitation }) => {
      if (location.origin !== app || sessionStorage.getItem('fixture-seeded')) return
      sessionStorage.setItem('fixture-seeded', '1')
      if (invitation) sessionStorage.setItem('nessie.tenant-return', 'https://previous.nessie.test/old/channels')
      localStorage.setItem('nessie.admin.token', value)
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token: value }))
      localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ token: value, slot }))
    }, { app: APP, value: TOKEN_SOURCE, slot: SLOT, invitation })
  }
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (renewalRetry && request.isNavigationRequest() && url.origin === APP
      && url.pathname === '/login' && counts.redeem === 1) {
      canonicalNavigations += 1
      canonicalStarted()
      await canonicalGate
    }
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) })
      const path = url.pathname
      if (sharedEntry && exchangeAnswered && request.headers().origin === APP) sharedEntryReads.push(path)
      if (path === '/api/auth/me' || path === '/api/shell/boot') {
        if (sharedStalled && (await request.allHeaders()).authorization === `Bearer ${TOKEN_SOURCE}`) {
          await restorationGate
          restorationAnswered = true
          return json(route, path === '/api/shell/boot' ? shellBootFixture(fixture.me()) : fixture.me())
            .catch(() => undefined)
        }
        if (!(await request.allHeaders()).authorization) return refused(route)
        if (path === '/api/shell/boot') {
          const tenant = url.searchParams.get('host') === 'acme.nessie.test'
          if (tenant) bootTenantAnswers += 1
          if (tenant && changedPath) assert.equal(url.searchParams.get('team'), 'research')
          return json(route, shellBootFixture(fixture.me(), { tenantTeam: { team: tenant && !changedPath
            ? { externalOrgId: TARGET.organizationId, externalTeamId: TARGET.teamId } : null } }))
        }
        return fixture.respond({ request: () => request, fulfill: (options) => route.fulfill({
          ...options, headers: { ...options.headers, ...cors(request) } }) })
      }
      if (path === '/api/themes') return json(route, { themes: [], organizationDefault: null,
        teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
      if (path === '/api/auth/providers') return json(route, [
        { providerId: 'uoa', type: 'uoa', label: 'Continue with UOA', enabled: true, autoRedirect: false },
      ])
      if (path === '/api/auth/providers/uoa/authorize') {
        counts.authorize += 1
        assert.equal(url.searchParams.get('redirectUri'), `${APP}/login`)
        // A sign-in with no return names no organisation: the person chooses at the provider.
        assert.equal(url.searchParams.get('organizationId'), sharedEntry ? null : TARGET.organizationId)
        return json(route, { authorizeUrl: `${PROVIDER}/signin?state=${url.searchParams.get('state')}` })
      }
      if (path === '/api/auth/session') {
        counts.exchange += 1
        const body = request.postDataJSON()
        if (invitation) {
          assert.equal(body.browserHandoff, undefined, 'an old tenant return never wins over an invitation')
          assert.equal(body.activeTeamHandoff, undefined, 'an invitation opens the invited team, not the active one')
          serverTeam = 'target'
        } else if (sharedEntry) {
          assert.equal(body.browserHandoff, undefined, 'a sign-in with no return names no address')
          assert.equal(body.activeTeamHandoff, before ? undefined : true,
            'the shared entry asks for the address of the team it signs into')
        } else {
          assert.deepEqual(body.browserHandoff, { targetUrl: RETURN }, 'the exchange carries the validated return')
          assert.equal(body.activeTeamHandoff, undefined, 'a named address is the only request')
        }
        await exchangeGate
        const slot = (await request.allHeaders())['x-nessie-account-slot']
        exchangedSlot = slot
        await context.addCookies([{ name: `nessie_refresh_${slot}`, value: 'family-cookie', domain: 'api.nessie.test',
          path: '/api/auth', secure: true, httpOnly: true, sameSite: 'None' }])
        exchangeAnswered = true
        // A server that was not asked for the active team answers none.
        const answersHandoff = !invitation && !(sharedEntry && before)
        return json(route, { me: fixture.me(), token: TOKEN_TARGET, accountSlot: slot,
          ...(answersHandoff ? { tenantHandoff: { url: `${changedPath ? `${TENANT}/research/channels` : RETURN}#nessie-handoff=direct-proof` } } : {}) })
      }
      if (path === '/api/auth/uoa/team') {
        counts.switch += 1
        assert.deepEqual(request.postDataJSON(), { organizationId: TARGET.organizationId, teamId: TARGET.teamId,
          browserHandoff: true })
        const reauthorization = scenario === 'invitation-cancel' || scenario === 'invitation-back'
          || (scenario === 'invitation-reauthorize' && counts.switch === 1)
        if (reauthorization || (scenario === 'invitation-refused' && counts.switch === 1)) {
          return route.fulfill({ status: reauthorization ? 403 : 503,
            json: { error: { code: reauthorization ? 'SSO_TEAM_REAUTH_REQUIRED' : 'UNAVAILABLE' } },
            headers: cors(request) })
        }
        await exchangeGate
        serverTeam = 'target'
        return json(route, { me: fixture.me(), token: TOKEN_TARGET,
          tenantHandoff: { url: `${TENANT}/design/channels#nessie-handoff=switch-proof` } })
      }
      if (path === '/api/auth/refresh') {
        const body = request.postDataJSON()
        if (!body?.handoff) return refused(route)
        counts.redeem += 1
        assert.equal(request.headers().origin, TENANT)
        if (renewalRetry && counts.redeem === 1) {
          renewalReadyAt = Date.now() + 1_000
          return route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED' } },
            headers: { ...cors(request), 'retry-after': '1', 'access-control-expose-headers': 'Retry-After' } })
        }
        if (incomingRetry && counts.redeem === 1) {
          await restorationGate
          return refused(route).catch(() => undefined)
        }
        if (departureRetry && body.handoff === 'direct-proof' && expiredProof) return refused(route)
        assert.equal(body.handoff, departureRetry || renewalRetry ? 'renewed-proof'
          : scenario === 'switch-handoff' || invitation ? 'switch-proof' : 'direct-proof')
        assert.equal(new URL(request.frame().url()).hash, '', 'the proof leaves the address before redemption')
        const answer = await json(route, { me: fixture.me(), token: TOKEN_TARGET, accountSlot: exchangedSlot,
          tenantTeam: { externalOrgId: TARGET.organizationId, externalTeamId: TARGET.teamId }, tenantTeamPath: '/design' })
        if (holdTenantHost) setTimeout(releaseTenantHost, 250)
        return answer
      }
      if (path === '/api/hosts/resolve') {
        if (renewalRetry && counts.redeem === 1 && request.headers().origin === TENANT
          && Date.now() >= renewalReadyAt && ++renewalLookups <= 2) {
          lookupStarts[renewalLookups - 1].resolve()
          await restorationGate
          return json(route, { signInOrigin: 'https://retired.nessie.test' }).catch(() => undefined)
        }
        if (holdTenantHost && request.headers().origin === TENANT) await tenantHostGate
        if (scenario === 'direct-handoff' && request.headers().origin === APP
          && url.searchParams.get('host') === 'acme.nessie.test') await validation
        return json(route, url.searchParams.get('host') === 'nessie.test'
          ? { kind: null, ...(invitation || sharedEntry ? { teamHostBaseDomain: 'nessie.test', signInOrigin: APP } : {}) }
          : { kind: 'organisation', organisation: { externalOrgId: 'external-org', name: 'Acme', slug: 'acme', iconUrl: null },
            signInOrigin: APP })
      }
      if (path === '/api/hosts/team') counts.teamRead += 1
      if (path === '/api/hosts/team' && renewalRetry) {
        assert.equal(url.searchParams.get('team'), 'design')
        return json(route, { team: { externalOrgId: TARGET.organizationId, externalTeamId: TARGET.teamId } })
      }
      if (path === '/api/hosts/team' && changedPath) {
        assert.equal(url.searchParams.get('team'), 'research')
        return json(route, { team: null })
      }
      if (path === '/api/hosts/address') counts.address += 1
      if (path === '/api/auth/tenant-handoff') counts.mint += 1
      if ((departureRetry || renewalRetry) && path === '/api/auth/tenant-handoff') {
        if (departureRetry) assert.equal(expiredProof, true, 'renewal happens only after the original proof expired')
        assert.equal(request.postDataJSON().targetOrigin, TENANT)
        assert.equal(request.headers().authorization, `Bearer ${TOKEN_TARGET}`)
        assert.equal(request.headers()['x-nessie-account-slot'], exchangedSlot)
        return json(route, { proof: 'renewed-proof' })
      }
      // The base client's path from the shared entry: the address, then a proof.
      if (sharedEntry && before && path === '/api/hosts/address') return json(route, { url: `${TENANT}/design` })
      if (sharedEntry && before && path === '/api/auth/tenant-handoff') return json(route, { proof: 'direct-proof' })
      if (['/api/hosts/team', '/api/hosts/address', '/api/auth/tenant-handoff'].includes(path)) {
        return route.fulfill({ status: 500, json: { error: { code: 'UNEXPECTED' } }, headers: cors(request) })
      }
      return fixture.respond({ request: () => request, fulfill: (options) => route.fulfill({
        ...options, headers: { ...options.headers, ...cors(request) } }) })
    }
    if (url.origin === PROVIDER) {
      return route.fulfill({ contentType: 'text/html', body:
        `<h1>Identity provider fixture</h1><a href="${APP}/login?error=access_denied&state=${url.searchParams.get('state')}">Cancel</a><a href="${APP}/login?code=fixture-code&state=${url.searchParams.get('state')}">Continue</a>` })
    }
    if (url.origin === 'https://mail.nessie.test') return route.fulfill({ contentType: 'text/html', body:
      `<h1>Invitation accepted</h1><a href="${APP}/login?uoa_invite_org=${TARGET.organizationId}${scenario === 'invitation-malformed' ? '' : `&uoa_invite_team=${TARGET.teamId}`}">Continue to Nessie</a>` })
    if (url.origin === APP || url.origin === TENANT) {
      if (departureRetry && url.origin === TENANT && request.isNavigationRequest() && !blockedDeparture) {
        blockedDeparture = true
        return route.abort('aborted')
      }
      // Before the bundle runs: the entry stylesheet without the app, as a
      // production first paint has it.
      if (scenario === 'first-paint' && url.pathname === '/src/main.tsx') {
        return route.fulfill({ contentType: 'text/javascript', body: "import '/src/styles.css'\n" })
      }
      try { return await proxy(route) } catch (error) {
        if (!closing) throw error
        return route.abort().catch(() => undefined)
      }
    }
    return route.abort()
  })
  const page = await context.newPage()
  if (sharedEntry) {
    await page.exposeFunction('reportSharedEntryShell', () => { sharedEntryShell = true })
    await page.addInitScript((app) => {
      if (location.origin !== app) return
      new MutationObserver(() => {
        if (document.querySelector('.admin-shell')) window.reportSharedEntryShell()
      }).observe(document, { childList: true, subtree: true })
    }, APP)
  }
  await page.routeWebSocket('**/*', (socket) => socket.onMessage(() => {}))
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const url = new URL(request.url())
      documents.push(`${url.origin}${url.pathname}`)
    }
  })
  page.on('pageerror', (error) => console.error(`Fixture page error: ${error.message}`))
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(300_000)
  const shot = (name) => page.screenshot({ path: resolve(shots, `${name}-${width}.png`) })
  try {
    if (invitation) {
      releaseExchange()
      await page.goto('https://mail.nessie.test/accepted')
      await page.getByRole('link', { name: 'Continue to Nessie', exact: true }).click()
      if (signedOutInvitation) {
        await page.getByRole('button', { name: 'Get in', exact: true }).click()
        await page.getByRole('link', { name: 'Continue', exact: true }).click()
      }
      if (scenario === 'invitation-reauthorize') {
        await page.getByRole('link', { name: 'Continue', exact: true }).click()
      }
      if (scenario === 'invitation-cancel' || scenario === 'invitation-back') {
        if (scenario === 'invitation-back') {
          await page.getByRole('link', { name: 'Cancel', exact: true }).waitFor()
          await page.goBack()
        } else await page.getByRole('link', { name: 'Cancel', exact: true }).click()
        await page.getByRole('button', { name: 'Try again', exact: true }).waitFor()
        assert.equal(counts.authorize, 1, 'cancellation cannot relaunch sign-in')
        assert.equal(await page.locator('.admin-shell').count(), 0)
        assert.equal(new URL(page.url()).searchParams.get('uoa_invite_team'), TARGET.teamId)
        return
      }
      if (scenario === 'invitation-malformed') {
        await page.getByRole('alert').waitFor()
        assert.equal(counts.switch, 0)
        assert.equal(await page.locator('.admin-shell').count(), 0)
        return
      }
      if (scenario === 'invitation-refused') {
        await page.getByRole('button', { name: 'Try again', exact: true }).waitFor()
        assert.equal(await page.locator('.admin-shell').count(), 0, 'failure cannot open the previous team')
        await page.getByRole('button', { name: 'Try again', exact: true }).click()
      }
      await page.waitForURL((url) => url.origin === TENANT && url.hash === '')
      await page.locator('.admin-shell').waitFor()
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      assert.equal(counts.redeem, 1)
      assert.equal(counts.switch, ['invitation-refused', 'invitation-reauthorize'].includes(scenario) ? 2 : 1)
      assert.equal(counts.authorize, signedOutInvitation || scenario === 'invitation-reauthorize' ? 1 : 0)
      assert.equal(counts.address, 0)
      assert.ok(!documents.some(url => url.includes('previous.nessie.test')))
      assert.equal(await page.evaluate(() => localStorage.getItem('nessie.admin.token')), TOKEN_TARGET)
      return
    }
    if (scenario === 'first-paint') {
      await page.goto(`${APP}/login`)
      await page.locator('#root .entry-stage .team-opening__mark').waitFor()
      assert.equal(await page.locator('#root .entry-stage .team-opening__card').count(), 1)
      assert.equal(await page.locator('#root .team-opening__message.team-opening__pending').count(), 1,
        'no words before the language is known')
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme })
        assert.equal(await page.locator('.entry-stage').evaluate(node => getComputedStyle(node).backgroundColor),
          'rgb(255, 255, 255)', 'the skeleton background matches the sign-in template')
      }
      await page.emulateMedia({ colorScheme: 'light' })
      await shot('first-paint')
      return
    }
    if (sharedEntry) {
      await runSharedEntryFlow({ page, scenario, width, shots, before, sharedStalled, counts, documents,
        releaseExchange, releaseRestoration, restorationAnswered: () => restorationAnswered,
        sharedEntryReads, sharedEntryShell: () => sharedEntryShell, lookupStarts,
        canonicalRequested, releaseCanonical, canonicalNavigations: () => canonicalNavigations,
        renewalLookups: () => renewalLookups,
        blockedDeparture: () => blockedDeparture, expireProof: () => { expiredProof = true } })
      return
    }
    if (scenario === 'direct-handoff') {
      await page.goto(`${APP}/login?return=${encodeURIComponent(RETURN)}`)
      // The form is up while the return is still being validated.
      await page.getByRole('button', { name: 'Get in', exact: true }).waitFor()
      await shot('direct-handoff-form-pending-return')
      await page.getByRole('button', { name: 'Get in', exact: true }).click()
      releaseValidation()
      await page.waitForURL((url) => url.origin === PROVIDER)
      const exchanging = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/session')
      await page.getByRole('link', { name: 'Continue', exact: true }).click()
      await exchanging
      assert.equal(new URL(page.url()).pathname, '/login', 'the callback completes in place')
      await page.locator('.entry-stage p.team-opening__message', { hasText: 'Opening your team…' }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Get in' }).count(), 0, 'no form during the callback')
      await shot('direct-handoff-callback')
      const callbackDocument = documents.length
      releaseExchange()
      await page.waitForURL((url) => url.origin === TENANT && url.hash === '')
      if (changedPath) {
        await page.getByRole('link', { name: 'Open Nessie', exact: true }).waitFor()
        assert.equal(await page.locator('.admin-shell').count(), 0, 'a changed path cannot render the hinted team')
        assert.ok(bootTenantAnswers > 0, 'boot answers the changed path with its own authoritative lookup')
        assert.equal(counts.teamRead, 0, 'the changed path does not repeat the seeded lookup')
        assert.deepEqual(documents.slice(callbackDocument), [`${TENANT}/research/channels`])
        return
      }
      await page.locator('.admin-shell').waitFor()
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      assert.deepEqual(documents.slice(callbackDocument), [RETURN], 'one document navigation, straight to the team')
      assert.deepEqual(counts, { authorize: 1, exchange: 1, switch: 0, redeem: 1, teamRead: 0, address: 0, mint: 0 })
      await page.screenshot({ path: resolve(shots, `direct-handoff-destination-${width}.png`), fullPage: true })
      return
    }
    await page.goto(`${APP}/channels`)
    await page.getByRole('button', { name: 'Switch team', exact: true }).click()
    const switching = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/uoa/team')
    await page.getByRole('menu').getByRole('button', { name: TARGET.label, exact: true }).click()
    await switching
    await page.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
    await shot('switch-handoff-opening')
    const switchDocument = documents.length
    releaseExchange()
    await page.waitForURL((url) => url.origin === TENANT && url.hash === '')
    await page.locator('.admin-shell').waitFor()
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    assert.deepEqual(documents.slice(switchDocument), [`${TENANT}/design/channels`])
    assert.deepEqual(counts, { authorize: 0, exchange: 0, switch: 1, redeem: 1, teamRead: 0, address: 0, mint: 0 })
    await page.screenshot({ path: resolve(shots, `switch-handoff-destination-${width}.png`), fullPage: true })
  } catch (error) {
    releaseCanonical()
    await page.screenshot({ path: resolve(shots, `${scenario}-failed-${width}.png`) }).catch(() => undefined)
    console.error(JSON.stringify({ counts, documents }))
    console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 2000))
    throw error
  } finally {
    closing = true
    releaseCanonical()
    releaseRestoration()
    releaseValidation()
    releaseExchange()
    releaseTenantHost()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }
}
