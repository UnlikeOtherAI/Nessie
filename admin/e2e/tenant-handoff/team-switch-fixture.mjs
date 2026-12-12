import assert from 'node:assert/strict'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

export const APP = 'https://nessie.test'
export const SOURCE_ORIGIN = 'https://rafiki.nessie.test'
export const TARGET_ORIGIN = 'https://unlikeotherai.nessie.test'
export const SOURCE_URL = `${SOURCE_ORIGIN}/rafiki/channels`
export const TARGET_URL = `${TARGET_ORIGIN}/unlikeotherai/channels`
export const API = 'https://api.nessie.test'
export const PROVIDER = 'https://identity.nessie.test'
export const SLOT_A = '0123456789abcdef'
const SLOT_B = 'fedcba9876543210'
export const USER_A = ids.user
const USER_B = ids.maya
const LOCAL_TARGET = '99999999-9999-4999-8999-999999999999'
export const TARGET_LOCAL_ORG = '77777777-7777-4777-8777-777777777777'
export const TARGET_LOCAL_PROJECT = '88888888-8888-4888-8888-888888888888'
const SOURCE = { organizationId: 'org-rafiki', teamId: 'team-rafiki', label: 'Rafiki' }
export const TARGET = { organizationId: 'org-unlikeotherai', teamId: 'team-unlikeotherai', label: 'UnlikeOtherAI' }
const targetIds = new Map([[ids.org, TARGET_LOCAL_ORG], [ids.delivery, TARGET_LOCAL_PROJECT], [ids.team, LOCAL_TARGET]])
// Reuse the product fixture with one consistent target org/project/team graph.
const targetData = value => {
  if (typeof value === 'string') return targetIds.get(value) ?? value
  if (Array.isArray(value)) return value.map(targetData)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .map(([key, entry]) => [targetIds.get(key) ?? key, targetData(entry)]))
  return value
}
const token = (sub, team, org = ids.org, proj = ids.delivery) => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({
  sub, team, org, proj, exp: Math.floor(Date.now() / 1000) + 3600,
})).toString('base64url')}.fixture`
const SOURCE_TOKEN = token(USER_A, ids.team)
const TARGET_TOKEN = token(USER_A, LOCAL_TARGET, TARGET_LOCAL_ORG, TARGET_LOCAL_PROJECT)
const OTHER_TOKEN = token(USER_B, ids.billingTeam)
const deferred = () => {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}

/** Real documents and UI; only the API and provider boundary are synthetic. */
export const installTeamSwitchFixture = async ({ context, scenario, before, proxy }) => {
  const program = scenario === 'program-approval'
  const sourceContentReads = []
  const programReads = []
  const decisions = []
  const counters = { sourceSwitches: 0, canonicalSwitches: 0, sourceHandoffs: 0, targetHandoffs: 0,
    sourceRedemptions: 0, targetRedemptions: 0, authorizations: 0, exchanges: 0,
    unrelatedReads: 0, revocations: 0, wrongTeamReads: 0, prematureTargetHandoffs: 0 }
  const gates = Object.fromEntries(['switch', 'sourceMint', 'source', 'targetLookup', 'exchange', 'target', 'approval']
    .map(name => [name, { started: deferred(), finish: deferred() }]))
  const hold = async name => { gates[name].started.release(); await gates[name].finish.promise }
  let authorized = false
  let outageAnswered = false
  let closing = false
  const sourceProof = 'synthetic-source-handoff'
  const targetProof = 'synthetic-target-handoff'
  const productFor = (team, other = false) => createSidebarMenuFixtures({ session: me => {
    const scoped = { ...me,
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    user: { ...me.user, id: other ? USER_B : USER_A, displayName: other ? 'Other account' : 'Selected person' },
    context: { ...me.context, teamId: team === 'target' ? LOCAL_TARGET : ids.team },
    uoaTeams: other ? [{ organizationId: 'other-org', teamId: 'other-team', label: 'Other team', active: true }]
      : [{ ...SOURCE, ...(program && { label: 'KiloMayo', orgName: 'KiloMayo', interface: 'work' }), active: team === 'source' },
        { ...TARGET, ...(program && { orgName: TARGET.label, interface: 'work' }), active: team === 'target' }],
    }
    return team === 'target' ? targetData(scoped) : scoped
  } })
  const sourceProduct = productFor('source')
  const targetProduct = productFor('target')
  const otherProduct = productFor('source', true)
  const payload = target => ({ token: target ? TARGET_TOKEN : SOURCE_TOKEN,
    me: (target ? targetProduct : sourceProduct).me(), accountSlot: SLOT_A })
  const cors = request => ({ 'access-control-allow-origin': request.headers().origin ?? APP,
    'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'authorization,content-type,x-nessie-account-slot',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS' })
  const json = (route, data) => route.fulfill({ json: { data }, headers: cors(route.request()) })
  const refuse = (route, code = 'INTERACTION_REQUIRED', status = 403) => route.fulfill({ status,
    json: { error: { code, message: 'This team could not be opened.' } }, headers: cors(route.request()) })
  const sourceRequest = headers => {
    assert.ok(headers.authorization === `Bearer ${SOURCE_TOKEN}`, 'request must retain the selected source bearer')
    assert.equal(headers['x-nessie-account-slot'], SLOT_A)
    assert.ok(headers.cookie?.includes(`nessie_refresh_${SLOT_A}=source-family-cookie`), 'selected source cookie is required')
  }
  await context.addCookies([SLOT_A, SLOT_B].map((slot, index) => ({ name: `nessie_refresh_${slot}`,
    value: index ? 'other-family-cookie' : 'source-family-cookie', domain: 'api.nessie.test', path: '/api/auth',
    secure: true, httpOnly: true, sameSite: 'None' })))
  await context.addInitScript(({ app, source, target, a, b, slotA, slotB, automatic, program }) => {
    if (sessionStorage.getItem('team-switch-fixture-seeded')) return
    sessionStorage.setItem('team-switch-fixture-seeded', '1')
    const held = location.origin === app ? (program ? { token: a, slot: slotA } : { token: b, slot: slotB })
      : location.origin === source || automatic && location.origin === target ? { token: a, slot: slotA } : null
    if (!held) return
    localStorage.setItem('nessie.admin.token', held.token)
    localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token: held.token, mode: 'renewable' }))
    localStorage.setItem('nessie.admin.account-slot', JSON.stringify(held))
  }, { app: APP, source: SOURCE_ORIGIN, target: TARGET_ORIGIN, a: SOURCE_TOKEN, b: OTHER_TOKEN,
    slotA: SLOT_A, slotB: SLOT_B, automatic: program || scenario === 'tenant-switch-hostgate', program })
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === API) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(request) })
      const headers = await request.allHeaders()
      const path = url.pathname
      if (request.method() === 'DELETE' && path.startsWith('/api/auth/') || /\/auth\/(logout|.*session-end)$/.test(path)) {
        counters.revocations++
        return refuse(route, 'UNEXPECTED_SOURCE_REVOCATION')
      }
      if (headers.authorization === `Bearer ${OTHER_TOKEN}`) counters.unrelatedReads++
      if (program && headers.authorization === `Bearer ${SOURCE_TOKEN}` && ![
        '/api/auth/me', '/api/auth/session', '/api/auth/uoa/team', '/api/hosts/address', '/api/hosts/team',
      ].includes(path)) sourceContentReads.push(path)
      if (path === '/api/auth/me') {
        if (headers.authorization === `Bearer ${SOURCE_TOKEN}`) return json(route, sourceProduct.me())
        if (headers.authorization === `Bearer ${TARGET_TOKEN}`) return json(route, targetProduct.me())
        if (headers.authorization === `Bearer ${OTHER_TOKEN}`) return json(route, otherProduct.me())
        return refuse(route, 'AUTH_REQUIRED', 401)
      }
      if (path === '/api/auth/uoa/team') {
        sourceRequest(headers)
        // The switcher asks for the team's address and handoff in the same
        // request (browserHandoff); the tenant gate's own switch asks for none.
        const { browserHandoff, ...target } = request.postDataJSON()
        assert.deepEqual(target, { organizationId: TARGET.organizationId, teamId: TARGET.teamId })
        assert.ok(browserHandoff === undefined || browserHandoff === true, 'browserHandoff is a flag or absent')
        if (headers.origin === APP) counters.canonicalSwitches++
        else { counters.sourceSwitches++; await hold('switch') }
        return refuse(route)
      }
      if (path === '/api/auth/tenant-handoff') {
        const destination = request.postDataJSON().targetOrigin
        if (headers.authorization === `Bearer ${OTHER_TOKEN}`) return refuse(route, 'HANDOFF_TARGET_UNAVAILABLE')
        if (destination === APP) {
          sourceRequest(headers)
          counters.sourceHandoffs++
          if (scenario === 'tenant-switch-handoff-outage' && !outageAnswered) {
            outageAnswered = true
            return refuse(route, 'UOA_AUTHORIZATION_UNAVAILABLE', 503)
          }
          await hold('sourceMint')
          return json(route, { proof: sourceProof })
        }
        assert.equal(destination, TARGET_ORIGIN)
        if (!authorized) { counters.prematureTargetHandoffs++; return refuse(route, 'HANDOFF_TARGET_UNAVAILABLE') }
        assert.ok(headers.authorization === `Bearer ${TARGET_TOKEN}`, 'target handoff requires the fresh target bearer')
        assert.equal(headers['x-nessie-account-slot'], SLOT_A)
        assert.equal(authorized, true)
        counters.targetHandoffs++
        return json(route, { proof: targetProof })
      }
      if (path === '/api/auth/refresh') {
        const body = request.postDataJSON()
        if (body?.handoff === sourceProof) {
          assert.equal(headers.origin, APP)
          assert.equal(headers['x-nessie-account-slot'], undefined)
          assert.ok(headers.cookie?.includes(`nessie_refresh_${SLOT_A}=source-family-cookie`))
          assert.equal(new URL(request.frame().url()).hash, '')
          counters.sourceRedemptions++
          await hold('source')
          return json(route, payload(false))
        }
        if (body?.handoff === targetProof) {
          assert.equal(headers.origin, TARGET_ORIGIN)
          assert.equal(headers['x-nessie-account-slot'], undefined)
          assert.ok(headers.cookie?.includes(`nessie_refresh_${SLOT_A}=source-family-cookie`))
          assert.equal(authorized, true)
          assert.equal(new URL(request.frame().url()).hash, '')
          counters.targetRedemptions++
          await hold('target')
          return json(route, payload(true))
        }
        return refuse(route, 'UNEXPECTED_AMBIENT_REFRESH', 401)
      }
      if (path === '/api/auth/providers/uoa/authorize') {
        assert.equal(headers.origin, APP)
        assert.equal(url.searchParams.get('organizationId'), TARGET.organizationId)
        assert.equal(url.searchParams.get('teamHint'), TARGET.teamId)
        assert.equal(url.searchParams.get('redirectUri'), `${APP}/login`)
        if (!before) {
          const pinned = await request.frame().evaluate(() => {
            const held = JSON.parse(sessionStorage.getItem('nessie.pendingExternalAuth'))
            return { sourceUserId: held?.sourceUserId, targetTeam: held?.targetTeam }
          })
          assert.equal(pinned.sourceUserId, USER_A, 'PKCE must pin the selected person before leaving')
          assert.deepEqual(pinned.targetTeam, { organizationId: TARGET.organizationId, teamId: TARGET.teamId })
        }
        counters.authorizations++
        return json(route, { authorizeUrl: `${PROVIDER}/signin?state=${url.searchParams.get('state')}` })
      }
      if (path === '/api/auth/session') {
        sourceRequest(headers)
        assert.deepEqual(request.postDataJSON().expectedTeam,
          { organizationId: TARGET.organizationId, teamId: TARGET.teamId })
        if (program) {
          const target = new URL(request.postDataJSON().browserHandoff.targetUrl)
          assert.equal(target.origin, TARGET_ORIGIN)
          assert.equal(target.searchParams.get('approvalTeam'), TARGET.teamId)
        }
        counters.exchanges++
        await hold('exchange')
        if (scenario === 'tenant-switch-refused') return refuse(route, 'TEAM_SWITCH_ACCOUNT_MISMATCH')
        authorized = true
        return json(route, payload(true))
      }
      if (path === '/api/hosts/resolve') {
        const hostname = url.searchParams.get('host')
        const organization = hostname === new URL(SOURCE_ORIGIN).hostname ? SOURCE : TARGET
        return json(route, hostname === new URL(APP).hostname ? { kind: null, signInOrigin: APP, ...(program && { teamHostBaseDomain: 'nessie.test' }) }
          : { kind: 'organisation', signInOrigin: APP, teamHostBaseDomain: 'nessie.test', organisation: {
            externalOrgId: organization.organizationId, name: organization.label,
            slug: hostname === new URL(SOURCE_ORIGIN).hostname ? 'rafiki' : 'unlikeotherai' } })
      }
      if (path === '/api/hosts/team') {
        const target = url.searchParams.get('host') === new URL(TARGET_ORIGIN).hostname
        if (target && headers.origin === APP && !authorized && headers.authorization === `Bearer ${SOURCE_TOKEN}`) {
          await hold('targetLookup')
        }
        const unavailable = target && headers.origin === APP && scenario === 'tenant-switch-no-membership'
        const held = headers.authorization === `Bearer ${OTHER_TOKEN}` || unavailable ? null : target ? TARGET : SOURCE
        return json(route, { team: held ? { externalOrgId: held.organizationId, externalTeamId: held.teamId } : null })
      }
      if (path === '/api/hosts/address') {
        if (scenario === 'tenant-switch-address-outage' && !outageAnswered) {
          outageAnswered = true
          return refuse(route, 'UOA_AUTHORIZATION_UNAVAILABLE', 503)
        }
        if (scenario === 'tenant-switch-address-null') return json(route, { url: null })
        return json(route, { url: `${TARGET_ORIGIN}/unlikeotherai` })
      }
      if (program && path === '/api/v1/integrations/mcp/agent-access/authorization') {
        programReads.push({ target: headers.authorization === `Bearer ${TARGET_TOKEN}`, request: url.searchParams.get('request') })
        await hold('approval')
        return json(route, { clientName: 'Authenticator', requestedScopes: ['boards_read'], redirectHost: 'program.test',
          credentialExpiresAt: '2036-12-01T12:00:00Z' })
      }
      if (program && path === '/api/v1/integrations/mcp/agent-access/authorization/decide') {
        decisions.push({ target: headers.authorization === `Bearer ${TARGET_TOKEN}`, ...request.postDataJSON() })
        return json(route, { remaining: [], redirectTo: 'https://program.test/complete' })
      }
      if (headers.origin === TARGET_ORIGIN
        && /\/api\/v1\/(?:messaging\/(channels|threads)|tasks\/projects)(\/|$)/.test(path)
        && headers.authorization !== `Bearer ${TARGET_TOKEN}`) counters.wrongTeamReads++
      const product = headers.authorization === `Bearer ${TARGET_TOKEN}` ? targetProduct : sourceProduct
      const isTarget = product === targetProduct
      let fixtureUrl = request.url()
      if (isTarget) for (const [original, target] of targetIds) fixtureUrl = fixtureUrl.replaceAll(target, original)
      return product.respond({ request: () => ({ url: () => fixtureUrl, method: () => request.method(),
        postDataJSON: () => request.postDataJSON() }), fulfill: options => route.fulfill({ ...options,
        ...(isTarget && options.json ? { json: targetData(options.json) } : {}),
        headers: { ...options.headers, ...cors(request) } }) })
    }
    if (program && url.origin === 'https://program.test') return route.fulfill({ contentType: 'text/html', body: '<h1>Connected</h1>' })
    if (url.origin === PROVIDER) {
      const params = new URLSearchParams({ state: url.searchParams.get('state') })
      params.set(scenario === 'tenant-switch-cancel' ? 'error' : 'code',
        scenario === 'tenant-switch-cancel' ? 'access_denied' : 'fixture-code')
      return route.fulfill({ contentType: 'text/html', body:
        `<h1>Identity provider fixture</h1><a href="${APP}/login?${params}">Continue</a>` })
    }
    if ([APP, SOURCE_ORIGIN, TARGET_ORIGIN].includes(url.origin)) {
      try { return await proxy(route) } catch (error) {
        if (!closing) throw error
        return route.abort().catch(() => undefined)
      }
    }
    return route.abort()
  })
  return { counters, gates, programReads, decisions, sourceContentReads,
    waitForSourceTargetReply: page => page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === '/api/hosts/team' && response.request().headers().authorization === `Bearer ${SOURCE_TOKEN}`
        && response.request().headers().origin === APP
    }),
    adoptOtherAccount: page => page.evaluate(({ token, slot }) => {
      const oldValue = localStorage.getItem('nessie.admin.token')
      localStorage.setItem('nessie.admin.account-slot', JSON.stringify({ token, slot }))
      localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ token, mode: 'renewable' }))
      localStorage.setItem('nessie.admin.token', token)
      window.dispatchEvent(new StorageEvent('storage', { key: 'nessie.admin.token', oldValue,
        newValue: token, storageArea: localStorage }))
    }, { token: OTHER_TOKEN, slot: SLOT_B }),
    close: () => {
      closing = true
      for (const gate of Object.values(gates)) gate.finish.release()
    } }
}
