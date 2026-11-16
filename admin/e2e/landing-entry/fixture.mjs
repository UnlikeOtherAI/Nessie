import assert from 'node:assert/strict'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

export const APP = 'https://nessie.test'
export const TENANT = 'https://rafiki.nessie.test'
export const API = 'https://api.nessie.test'
export const PROVIDER = 'https://identity.nessie.test'
export const DESTINATION = `${TENANT}/rafiki/channels`
export const SOURCE_TENANT = 'https://unlikeotherai.nessie.test'
export const SOURCE_DESTINATION = `${SOURCE_TENANT}/unlikeotherai/channels`
export const SLOT_A = '0123456789abcdef'
export const SLOT_B = 'fedcba9876543210'
const jwt = team => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  exp: Math.floor(Date.now() / 1000) + 3600, team,
})).toString('base64url')}.fixture`
export const TOKEN_A = jwt('selected-source')
export const TOKEN_TARGET = jwt('rafiki')
export const TOKEN_B = jwt('unrelated-account')
const TARGET_ID = '99999999-9999-4999-8999-999999999999'
const SOURCE = { organizationId: 'source-org', teamId: 'source', label: 'UnlikeOtherAI' }
const TARGET = { organizationId: 'rafiki-org', teamId: 'rafiki', label: 'Rafiki' }
const deferred = () => {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}

/** Only HTTP answers are synthetic. Both homepage and destination run their real applications. */
export const installLandingFixture = async ({ context, scenario, before, proxy }) => {
  const needsAuthorization = ['reauthorize', 'cancel', 'wrong-subject', 'retry-cancel'].includes(scenario)
  let serverTeam = needsAuthorization ? 'source' : 'target'
  let selectedSlot = SLOT_A
  let selectedCookie = 'family-a-cookie'
  const counters = { entries: 0, handoffs: 0, redemptions: 0, unrelatedReads: 0,
    ordinaryRefreshes: 0, authorizations: 0, exchanges: 0, wrongTeamReads: 0,
    sourceHandoffs: 0, sourceRedemptions: 0, revocations: 0, freshLogins: 0 }
  const entryGate = deferred()
  const entryStarted = deferred()
  const exchangeGate = deferred()
  const exchangeStarted = deferred()
  const retryExchangeGate = deferred()
  const retryExchangeStarted = deferred()
  const handoffGate = deferred()
  const handoffStarted = deferred()
  const redemptionGate = deferred()
  const redemptionStarted = deferred()
  let closing = false
  let throttledAt = 0
  const product = createSidebarMenuFixtures({ session: me => ({ ...me,
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    context: { ...me.context, teamId: serverTeam === 'target' ? TARGET_ID : ids.team },
    uoaTeams: [{ ...SOURCE, active: serverTeam === 'source' }, { ...TARGET, active: serverTeam === 'target' }],
  }) })
  const entryHref = new URL('/login', APP)
  entryHref.searchParams.set('return', DESTINATION)
  entryHref.hash = 'nessie-entry=synthetic-selected-account-entry'
  const cors = request => ({
    'access-control-allow-origin': request.headers().origin ?? APP,
    'access-control-allow-credentials': 'true', 'access-control-expose-headers': 'Retry-After',
    'access-control-allow-headers': 'authorization,content-type,x-nessie-account-slot',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  })
  const json = (route, data, headers = {}) => route.fulfill({
    json: { data }, headers: { ...cors(route.request()), ...headers },
  })
  const refusal = (route, code = 'LANDING_ENTRY_INVALID', status = 401) => route.fulfill({
    status, json: { error: { code, message: 'This sign-in could not open the requested team.' } },
    headers: cors(route.request()),
  })
  const payload = () => ({ me: product.me(), token: serverTeam === 'target' ? TOKEN_TARGET : TOKEN_A,
    accountSlot: selectedSlot })
  await context.addCookies([
    { name: `nessie_refresh_${SLOT_A}`, value: 'family-a-cookie' },
    { name: `nessie_refresh_${SLOT_B}`, value: 'family-b-cookie' },
    { name: 'nessie_refresh', value: 'unrelated-legacy-cookie' },
  ].map(cookie => ({ ...cookie, domain: 'api.nessie.test', path: '/api/auth',
    secure: true, httpOnly: true, sameSite: 'None' })))
  if (scenario === 'stale-account') await context.addInitScript(({ app, tenant, token, slot }) => {
    if (![app, tenant].includes(location.origin) || sessionStorage.getItem('fixture-seeded')) return
    sessionStorage.setItem('fixture-seeded', '1')
    localStorage.setItem('nessie.admin.token', token)
    localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token, mode: 'renewable' }))
    localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ token, slot }))
  }, { app: APP, tenant: TENANT, token: TOKEN_B, slot: SLOT_B })
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) })
      const headers = await request.allHeaders()
      const path = url.pathname
      // Entry, cancellation and retry may not revoke any current or unrelated
      // sign-in. Reject before the generic fixture can hide such a mutation.
      if (path.startsWith('/api/auth/') && (request.method() === 'DELETE'
        || /\/(?:logout|session-end|end-session|signout|sign-out)(?:[-/]|$)/.test(path))) {
        counters.revocations++
        return refusal(route, 'UNEXPECTED_SESSION_REVOCATION', 403)
      }
      if (path === '/api/auth/landing-teams') return json(route, { teams: [
        { label: 'Rafiki', orgName: 'Rafiki', active: !needsAuthorization, href: DESTINATION,
          entryHref: entryHref.href },
        { label: 'UnlikeOtherAI', orgName: 'UnlikeOtherAI', active: needsAuthorization,
          href: SOURCE_DESTINATION, entryHref: null },
      ] })
      if (path === '/api/auth/me' || path === '/api/shell/boot') {
        if (headers.authorization === `Bearer ${TOKEN_B}`) counters.unrelatedReads++
        if (![TOKEN_A, TOKEN_TARGET].some(token => headers.authorization === `Bearer ${token}`)) return refusal(route)
        assert.equal(headers.authorization, `Bearer ${serverTeam === 'target' ? TOKEN_TARGET : TOKEN_A}`)
        if (path === '/api/auth/me') return json(route, product.me())
        const host = url.searchParams.get('host')
        const team = host === new URL(SOURCE_TENANT).hostname ? SOURCE
          : host === new URL(TENANT).hostname ? TARGET : null
        return json(route, shellBootFixture(product.me(), { tenantTeam: { team: team
          ? { externalOrgId: team.organizationId, externalTeamId: team.teamId } : null } }))
      }
      if (path === '/api/auth/refresh') {
        const body = request.postDataJSON()
        if (body?.landingEntry) {
          counters.entries++
          assert.equal(headers.origin, APP)
          assert.equal(body.landingTarget, DESTINATION)
          assert.equal(body.landingEntry, 'synthetic-selected-account-entry')
          assert.ok(headers.cookie?.includes(`nessie_refresh_${SLOT_A}=family-a-cookie`))
          assert.equal(headers['x-nessie-account-slot'], undefined)
          assert.equal(new URL(request.frame().url()).hash, '', 'entry selector removed before redemption')
          entryStarted.release()
          await entryGate.promise
          if (scenario === 'ended') return refusal(route)
          if (scenario === 'throttled' && counters.entries === 1) {
            throttledAt = Date.now()
            return route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED' } },
              headers: { ...cors(request), 'retry-after': '2' } })
          }
          if (scenario === 'throttled') assert.ok(Date.now() - throttledAt >= 2000)
          return json(route, payload())
        }
        if (body?.handoff) {
          if (body.handoff === 'synthetic-source-account-handoff') {
            counters.sourceRedemptions++
            assert.equal(headers.origin, SOURCE_TENANT)
            assert.equal(serverTeam, 'source')
            assert.ok(headers.cookie?.includes(`nessie_refresh_${SLOT_A}=family-a-cookie`))
            assert.equal(headers['x-nessie-account-slot'], undefined)
            return json(route, payload())
          }
          counters.redemptions++
          assert.equal(body.handoff, 'synthetic-selected-account-handoff')
          assert.equal(headers.origin, TENANT)
          assert.ok(headers.cookie?.includes(`nessie_refresh_${selectedSlot}=${selectedCookie}`))
          assert.equal(new URL(request.frame().url()).hash, '')
          assert.equal(serverTeam, 'target')
          redemptionStarted.release()
          await redemptionGate.promise
          return json(route, payload())
        }
        counters.ordinaryRefreshes++
        if (before) { entryStarted.release(); await entryGate.promise }
        if (headers['x-nessie-account-slot'] === selectedSlot && (!before || counters.freshLogins > 0)) return json(route, payload())
        return refusal(route, 'SSO_TEAM_REAUTH_REQUIRED', 403)
      }
      if (path === '/api/auth/tenant-handoff') {
        assert.equal(headers['x-nessie-account-slot'], selectedSlot)
        if (request.postDataJSON().targetOrigin === SOURCE_TENANT) {
          counters.sourceHandoffs++
          assert.equal(serverTeam, 'source', 'cancel/refusal preserves the original team')
          assert.equal(headers.authorization, `Bearer ${TOKEN_A}`)
          return json(route, { proof: 'synthetic-source-account-handoff' })
        }
        counters.handoffs++
        if (before) assert.equal(counters.freshLogins, 1, 'baseline cannot hand off until the person signs in again')
        assert.equal(headers.authorization, `Bearer ${TOKEN_TARGET}`)
        assert.equal(serverTeam, 'target', 'no handoff before exact-target authorization')
        assert.equal(request.postDataJSON().targetOrigin, TENANT)
        handoffStarted.release()
        await handoffGate.promise
        return json(route, { proof: 'synthetic-selected-account-handoff' })
      }
      if (path === '/api/auth/providers') return json(route, [
        { providerId: 'uoa', type: 'uoa', label: 'Continue with UOA', enabled: true, autoRedirect: false },
      ])
      if (path === '/api/auth/uoa/team') {
        assert.equal(request.postDataJSON().teamId, TARGET.teamId)
        return refusal(route, 'INTERACTION_REQUIRED', 403)
      }
      if (path === '/api/auth/providers/uoa/authorize') {
        counters.authorizations++
        assert.equal(url.searchParams.get('organizationId'), TARGET.organizationId)
        assert.equal(url.searchParams.get('teamHint'), before ? null : TARGET.teamId)
        assert.equal(url.searchParams.get('prompt'), counters.authorizations === 1 ? null : 'select_account')
        assert.ok(counters.authorizations <= (['wrong-subject', 'retry-cancel'].includes(scenario) ? 2 : 1),
          'failure/cancellation must not automatically relaunch authorization')
        return json(route, { authorizeUrl: `${PROVIDER}/signin?state=${url.searchParams.get('state')}&attempt=${counters.authorizations}` })
      }
      if (path === '/api/auth/session') {
        counters.exchanges++
        if (before) {
          const body = request.postDataJSON()
          assert.equal(body.expectedTeam, undefined, 'baseline manual login is not authenticated target recovery')
          assert.equal(body.organizationId, TARGET.organizationId)
          assert.equal(body.providerId, 'uoa')
          assert.equal(body.redirectUri, `${APP}/login`)
          assert.equal(headers.authorization, undefined)
          const slot = headers['x-nessie-account-slot']
          assert.match(slot, /^[a-f0-9]{16}$/)
          assert.ok(slot !== SLOT_A && slot !== SLOT_B, 'baseline fresh login receives an independent account slot')
          exchangeStarted.release()
          await exchangeGate.promise
          counters.freshLogins++
          selectedSlot = slot
          selectedCookie = 'fresh-baseline-family-cookie'
          serverTeam = 'target'
          return json(route, payload(), { 'set-cookie': `nessie_refresh_${selectedSlot}=${selectedCookie}; Path=/api/auth; Secure; HttpOnly; SameSite=None` })
        }
        assert.equal(headers.authorization, `Bearer ${TOKEN_A}`, 'recovery remains bound to the source account')
        assert.equal(headers['x-nessie-account-slot'], SLOT_A)
        assert.deepEqual(request.postDataJSON().expectedTeam,
          { organizationId: TARGET.organizationId, teamId: TARGET.teamId })
        const retry = scenario === 'wrong-subject' && counters.exchanges === 2
        ;(retry ? retryExchangeStarted : exchangeStarted).release()
        await (retry ? retryExchangeGate : exchangeGate).promise
        if (scenario === 'wrong-subject' && counters.exchanges === 1) {
          assert.equal(serverTeam, 'source')
          return refusal(route, 'TEAM_IDENTITY_MISMATCH', 401)
        }
        serverTeam = 'target'
        return json(route, payload())
      }
      const sourceHost = url.searchParams.get('host') === new URL(SOURCE_TENANT).hostname
      if (path === '/api/hosts/resolve') return json(route, url.searchParams.get('host') === 'nessie.test'
        ? { kind: null, teamHostBaseDomain: 'nessie.test', signInOrigin: APP }
        : { kind: 'organisation', organisation: sourceHost
          ? { externalOrgId: SOURCE.organizationId, name: 'UnlikeOtherAI', slug: 'unlikeotherai' }
          : { externalOrgId: TARGET.organizationId, name: 'Rafiki', slug: 'rafiki' },
          signInOrigin: APP })
      if (path === '/api/hosts/team') return json(route, { team: {
        externalOrgId: sourceHost ? SOURCE.organizationId : TARGET.organizationId,
        externalTeamId: sourceHost ? SOURCE.teamId : TARGET.teamId } })
      if (path === '/api/hosts/address') return json(route, {
        url: url.searchParams.get('teamId') === SOURCE.teamId ? `${SOURCE_TENANT}/unlikeotherai` : `${TENANT}/rafiki` })
      if (headers.authorization === `Bearer ${TOKEN_B}`) counters.unrelatedReads++
      const owner = new URL(request.frame().url()).origin
      if (/\/api\/(channels|projects|threads)/.test(path) && (owner === APP
        || (owner === TENANT && serverTeam !== 'target')
        || (owner === SOURCE_TENANT && serverTeam !== 'source'))) counters.wrongTeamReads++
      return product.respond({ request: () => request, fulfill: options => route.fulfill({
        ...options, headers: { ...options.headers, ...cors(request) } }) })
    }
    if (url.origin === PROVIDER) {
      const params = new URLSearchParams({ state: url.searchParams.get('state') })
      const cancelled = !before && (scenario === 'cancel'
        || (scenario === 'retry-cancel' && url.searchParams.get('attempt') === '1'))
      params.set(cancelled ? 'error' : 'code', cancelled ? 'access_denied' : 'fixture-code')
      return route.fulfill({ contentType: 'text/html', body:
        `<h1>Identity provider fixture</h1><a href="${APP}/login?${params}">Continue</a>` })
    }
    if ([APP, TENANT, SOURCE_TENANT].includes(url.origin)) {
      try { return await proxy(route) } catch (error) {
        if (!closing) throw error
        return route.abort().catch(() => undefined)
      }
    }
    return route.abort()
  })
  return { counters, entryGate, entryStarted, exchangeGate, exchangeStarted, retryExchangeGate, retryExchangeStarted,
    handoffGate, handoffStarted, redemptionGate, redemptionStarted,
    close: () => { closing = true; entryGate.release(); exchangeGate.release(); retryExchangeGate.release();
      handoffGate.release(); redemptionGate.release() } }
}
