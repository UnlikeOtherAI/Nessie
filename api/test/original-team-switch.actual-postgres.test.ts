import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { getAuthControl } from '@nessie/db'
import { encryptWithKeyRing, withTeamAuthority } from '@nessie/runtime'
import { Client } from 'pg'

import { verifySessionToken } from '../src/auth/session.js'
import { registerAccountSlotGuard } from '../src/lib/refresh-cookie.js'
import { registerAuthLoginRoute } from '../src/routes/auth-login.js'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { registerAuthUoaTeamRoute } from '../src/routes/auth-uoa-team.js'
import { establishOriginalUoaTeamSwitch } from '../src/services/original-uoa-team-switch.js'
import { createRefreshCookieTeamAdmission } from '../src/services/refresh-cookie-team-admission.js'
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { getAuthorizationToken } from '../src/services/request-admission.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { bindOriginalUoaExchange } from '../src/services/uoa-exchange-binding.js'
import { exchangeUoaSession } from '../src/services/uoa-session.js'
import { createOriginalApiBootFixture } from './original-api-boot-fixture.js'
import { createConfidentialUoaSessionFixture } from './uoa-confidential-session-fixture.js'

test('explicit issuer Team switch retains the original SID and closes its previous generation', async (t) => {
  const f = await createConfidentialUoaSessionFixture()
  const { fixture, offline, prisma, config, authSecret, encryption, deps, teams, org, subject, state } = f
  const admit = createSessionTeamAdmission(authSecret, deps)
  const admitCookie = createRefreshCookieTeamAdmission(authSecret, deps)
  const target = { organizationId: org, teamId: teams[1]! }
  const change = (session: Awaited<ReturnType<typeof f.login>>, rawCookie = session.cookie.rawToken) =>
    establishOriginalUoaTeamSwitch({ authSecret, config, encryption, prisma, bearer: session.token,
      rawCookie, target, deps, onBootstrapError: (error) => f.bootstrapErrors.push(error) })
  const boot = await createOriginalApiBootFixture()
  t.beforeEach(() => boot.heartbeat())
  const errors: unknown[] = []
  const rateLimiter = createRateLimiter(prisma, { error: (...args) => errors.push(args) }, boot.counter)
  const app = Fastify()
  await app.register(cookie)
  registerAccountSlotGuard(app)
  const routeDeps = { authSecret, config, prisma, encryptionKeyRing: encryption, authAdmissionDependencies: deps,
    getAuthorizationToken, rateLimiter, allowedCorsOrigins: new Set([`https://${f.domain}`]) }
  registerAuthUoaTeamRoute(app, routeDeps as never)
  registerAuthRefreshRoute(app, routeDeps as never)
  registerAuthLoginRoute(app, routeDeps as never, async () => { throw new Error('No legacy issuer is allowed.') })
  const slot = 'abcdef0123456789'
  const send = (session: Awaited<ReturnType<typeof f.login>>, payload: Record<string, unknown> = target,
    extra: Record<string, string> = {}, rawCookie = session.cookie.rawToken) => app.inject({
    method: 'POST', url: '/api/auth/uoa/team', payload,
    headers: { authorization: `Bearer ${session.token}`, cookie: `nessie_refresh_${slot}=${rawCookie}`,
      'x-nessie-account-slot': slot, origin: `https://${f.domain}`, ...extra }, remoteAddress: '203.0.113.239',
  })
  const decoded = (token: string) => {
    const result = verifySessionToken(token, authSecret)
    assert.equal(result.ok, true)
    if (!result.ok) throw new Error('The genuine switched session was refused.')
    return result.claims
  }
  const prepare = async () => {
    const session = await f.login(teams[0]!)
    const original = (await admit(session.token)).authority
    const intent = await getAuthControl().beginTeamSwitch((await original.refresh()).control,
      { tokenHash: hashRefreshToken(session.cookie.rawToken), target }) as {
        intentId: string; intentFence: string; expiresAt: number }
    const exchange = await exchangeUoaSession({ code: f.code(teams[1]!), codeVerifier: 'fixture-original-code-verifier',
      redirectUri: f.env.UOA_REDIRECT_URL }, deps)
    const verified = await bindOriginalUoaExchange({ provider: f.provider, exchange, deps,
      handoff: { original, target, expiresAt: intent.expiresAt } })
    const control = await verified.control()
    const encrypted = encryptWithKeyRing(encryption, 'uoa.refresh', exchange.refreshToken)
    const body = { switchIntentId: intent.intentId, switchIntentFence: intent.intentFence,
      bindingIntentId: verified.binding.intentId, bindingIntentFence: verified.binding.intentFence,
      successorHash: hashRefreshToken(randomBytes(32).toString('base64url')),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      uoaEncrypted: { hash: hashRefreshToken(exchange.refreshToken), ciphertext: encrypted.ciphertext,
        iv: encrypted.iv, authTag: encrypted.authTag, configUrl: exchange.configUrl,
        expiresAt: new Date(verified.lifetime.refreshExpiresAt).toISOString() } }
    return { session, original, intent, control, body }
  }
  try {
    await t.test('a same-person cookie from another original SID refuses before the issuer is contacted', async () => {
      const first = await f.login(teams[0]!), sibling = await f.login(teams[0]!)
      const before = state.switchExchanges
      assert.equal((await send(first, target, {}, sibling.cookie.rawToken)).statusCode, 401)
      assert.equal(state.switchExchanges, before)
      assert.equal(await fixture.authSession.count({ where: { id: first.claims.sid, scopeGeneration: 0 } }), 1)
      await admit(first.token); await admit(sibling.token)
    })
    await t.test('HTTP rejects foreign origins, malformed targets and account-slot confusion before SSO work', async () => {
      const session = await f.login(teams[0]!)
      const before = state.switchExchanges
      assert.equal((await send(session, target, { origin: 'https://foreign.example' })).statusCode, 403)
      assert.equal((await send(session, { ...target, sessionId: session.claims.sid })).statusCode, 400)
      assert.equal((await send(session, target, { 'x-nessie-account-slot': 'bad-slot' })).statusCode, 400)
      assert.equal((await send(session, target, { 'x-nessie-account-slot': '0123456789abcdef' })).statusCode, 401)
      assert.equal(state.switchExchanges, before)
    })
    await t.test('actual HTTP switch increments only its same SID, returns target-only homes and rotates its slot', async () => {
      const original = await f.login(teams[0]!), sibling = await f.login(teams[0]!)
      const response = await send(original)
      assert.equal(response.statusCode, 200, response.body)
      const data = response.json().data
      assert.deepEqual(Object.keys(data).sort(), ['me', 'token'])
      assert.equal(response.body.includes('fixture-uoa-refresh'), false)
      const claims = decoded(data.token)
      assert.equal(claims.sid, original.claims.sid)
      assert.equal(claims.sg, '1')
      assert.equal(claims.pv, '1')
      assert.equal(claims.sub, original.claims.sub)
      assert.notEqual(claims.team, original.claims.team)
      assert.notEqual(claims.proj, original.claims.proj)
      assert.equal(claims.uoaIdentity?.teamId, teams[1])
      assert.equal(data.me.context.teamId, claims.team)
      assert.equal(data.me.uoaTeams.find((row: { active: boolean }) => row.active).teamId, teams[1])
      const cookieHeader = String(response.headers['set-cookie']).split(';')[0]!
      assert.match(cookieHeader, /^nessie_refresh_abcdef0123456789=/)
      assert.notEqual(cookieHeader.split('=')[1], original.cookie.rawToken)
      await assert.rejects(admit(original.token))
      await assert.rejects(admitCookie(original.cookie.rawToken))
      await admit(sibling.token); await admitCookie(sibling.cookie.rawToken)
      await withTeamAuthority((await admit(data.token)).authority, async () => {
        const rows = await prisma.channel.findMany({ select: { teamId: true } })
        assert.ok(rows.length >= 3)
        assert.ok(rows.every((row) => row.teamId === claims.team))
        assert.equal(await prisma.project.findUnique({ where: { id: original.claims.proj } }), null)
      })
      const refreshed = await app.inject({ method: 'POST', url: '/api/auth/refresh', payload: {},
        headers: { cookie: cookieHeader, 'x-nessie-account-slot': slot, origin: `https://${f.domain}` },
        remoteAddress: '203.0.113.238' })
      assert.equal(refreshed.statusCode, 200, refreshed.body)
      const renewed = decoded(refreshed.json().data.token)
      assert.equal(renewed.sid, claims.sid)
      assert.equal(renewed.sg, claims.sg)
      assert.equal(renewed.pv, claims.pv)
      assert.equal(renewed.team, claims.team)
      assert.equal(await fixture.agent.count({ where: { teamId: claims.team, ownerUserId: claims.sub,
        agentKind: 'personal_assistant' } }), 1)
    })
    await t.test('a second switch and an ordinary family relay cannot spend a held original predecessor', async () => {
      const session = await f.login(teams[0]!)
      let begin!: () => void, release!: () => void
      const started = new Promise<void>((resolve) => { begin = resolve })
      const hold = new Promise<void>((resolve) => { release = resolve })
      state.afterRenewal = async () => { begin(); await hold }
      const pending = send(session)
      try {
        await Promise.race([started, new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('The actual switch must reach its held issuer call.')), 5000)
        })])
        const competing = await send(session)
        assert.equal(competing.statusCode, 503, competing.body)
        assert.equal(competing.headers['set-cookie'], undefined)
        await assert.rejects(withTeamAuthority((await admit(session.token)).authority, async () =>
          getAuthControl().beginPurposeCapability((await (await admit(session.token)).authority.refresh()).control,
            { purpose: 'own_uoa_personal_settings' })), { code: '40001' })
      } finally { state.afterRenewal = undefined; release() }
      const winner = await pending
      assert.equal(winner.statusCode, 200, winner.body)
      assert.equal((await send(session)).statusCode, 401)
    })
    await t.test('a changed issuer subject or wrong target cannot create a local identity or advance the original session', async () => {
      for (const changed of [{ subject: `foreign-${randomUUID()}`, teamId: teams[1]! },
        { subject, teamId: teams[0]! }]) {
        const session = await f.login(teams[0]!)
        state.tokenTransform = () => changed
        try { await assert.rejects(change(session)) } finally { state.tokenTransform = undefined }
        const row = await fixture.authSession.findUniqueOrThrow({ where: { id: session.claims.sid } })
        assert.equal(row.scopeGeneration, 0n)
        assert.equal(row.selectedTeamId, session.claims.team)
        await assert.rejects(admit(session.token))
        if (changed.subject !== subject) assert.equal(await fixture.user.count({
          where: { uoaSub: changed.subject } }), 0)
      }
    })
    await t.test('source retirement while the issuer awaits cannot borrow a later session of the same person', async () => {
      const original = await f.login(teams[0]!), later = await f.login(teams[0]!)
      state.afterRenewal = async () => { await fixture.authSession.update({ where: { id: original.claims.sid },
        data: { revokedAt: new Date() } }) }
      try { await assert.rejects(change(original)) } finally { state.afterRenewal = undefined }
      await admit(later.token)
      assert.equal((await fixture.authSession.findUniqueOrThrow({
        where: { id: original.claims.sid } })).scopeGeneration, 0n)
    })
    await t.test('billing revocation refuses before target binding and never changes the original selection', async () => {
      const session = await f.login(teams[0]!)
      state.afterBilling = async () => { state.excludedTeams.add(teams[1]!) }
      try { await assert.rejects(change(session)) }
      finally { state.afterBilling = undefined; state.excludedTeams.clear() }
      assert.equal((await fixture.authSession.findUniqueOrThrow({
        where: { id: session.claims.sid } })).scopeGeneration, 0n)
      await admit(session.token)
    })
    await t.test('target-session retirement during its first settings read prevents returning a switched result', async () => {
      const original = await f.login(teams[0]!), sibling = await f.login(teams[0]!)
      state.afterSettings = async () => { await fixture.authSession.update({ where: { id: original.claims.sid },
        data: { revokedAt: new Date() } }) }
      try { await assert.rejects(change(original)) } finally { state.afterSettings = undefined }
      await admit(sibling.token)
      await assert.rejects(admit(original.token))
    })
    await t.test('a safe interaction refusal retains only the original source for explicit code recovery', async () => {
      const session = await f.login(teams[0]!)
      state.switchFailure = 'INTERACTION_REQUIRED'
      try {
        const response = await send(session)
        assert.equal(response.statusCode, 403, response.body)
        assert.equal(response.json().error.code, 'INTERACTION_REQUIRED')
        assert.equal(response.headers['set-cookie'], undefined)
      } finally { state.switchFailure = undefined }
      await admit(session.token); await admitCookie(session.cookie.rawToken)
      assert.equal((await fixture.authSession.findUniqueOrThrow({
        where: { id: session.claims.sid } })).scopeGeneration, 0n)
    })
    await t.test('generation change during billing refuses the captured source even with another live SID', async () => {
      const session = await f.login(teams[0]!), sibling = await f.login(teams[0]!)
      state.afterBilling = async () => { await fixture.authSession.update({ where: { id: session.claims.sid },
        data: { scopeGeneration: { increment: 1 } } }) }
      try { await assert.rejects(change(session)) } finally { state.afterBilling = undefined }
      assert.equal((await fixture.authSession.findUniqueOrThrow({
        where: { id: session.claims.sid } })).selectedTeamId, session.claims.team)
      await assert.rejects(admit(session.token))
      await admit(sibling.token)
    })
    await t.test('expectedTeam code recovery requires the original bearer and cookie and retains its same SID', async () => {
      const original = await f.login(teams[0]!)
      const code = f.code(teams[1]!)
      const payload = { providerId: f.provider.providerId, code, codeVerifier: 'fixture-original-code-verifier',
        redirectUri: f.env.UOA_REDIRECT_URL, expectedTeam: target }
      const request = (extra: Record<string, string>) => app.inject({ method: 'POST', url: '/api/auth/session', payload,
        headers: { origin: `https://${f.domain}`, 'x-nessie-account-slot': slot, ...extra },
        remoteAddress: '203.0.113.237' })
      const before = state.codeExchanges
      assert.equal((await request({})).statusCode, 401)
      assert.equal(state.codeExchanges, before)
      const response = await request({ authorization: `Bearer ${original.token}`,
        cookie: `nessie_refresh_${slot}=${original.cookie.rawToken}` })
      assert.equal(response.statusCode, 200, response.body)
      const claims = decoded(response.json().data.token)
      assert.equal(claims.sid, original.claims.sid)
      assert.equal(claims.sg, '1')
      assert.equal(claims.uoaIdentity?.teamId, target.teamId)
      await assert.rejects(admit(original.token))
      assert.equal(f.codeTargets.has(code), false)
    })
    await t.test('one real target intent consumes once and a copied or changed fence cannot complete it', async () => {
      const prepared = await prepare()
      await assert.rejects(getAuthControl().consumeTeamSwitch(prepared.control,
        { ...prepared.body, switchIntentFence: 'f'.repeat(64) }), { code: '42501' })
      const result = await getAuthControl().consumeTeamSwitch(prepared.control, prepared.body) as {
        source: { authorityRef: string; authorityFence: string }; cookieExpiresAt: number }
      assert.equal(result.source.authorityRef, prepared.session.claims.sid)
      assert.equal(result.source.authorityFence, '1')
      await assert.rejects(getAuthControl().consumeTeamSwitch(prepared.control, prepared.body), { code: '42501' })
    })
    await t.test('a real held family lock cannot let an expired switch receipt complete after waiting', async () => {
      const prepared = await prepare()
      await offline.query(`UPDATE security.team_switch_use_intents SET expires_at=clock_timestamp()+interval '2 seconds'
        WHERE id=$1 AND fence=$2`, [prepared.intent.intentId, prepared.intent.intentFence])
      const lock = new Client(process.env.MIGRATION_DATABASE_URL!)
      await lock.connect()
      await lock.query('BEGIN')
      const family = (await offline.query('SELECT family_id FROM public.refresh_tokens WHERE token_hash=$1',
        [hashRefreshToken(prepared.session.cookie.rawToken)])).rows[0].family_id
      await lock.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||$1::text,0))", [family])
      const pending = assert.rejects(getAuthControl().consumeTeamSwitch(prepared.control, prepared.body), { code: '42501' })
      try {
        const deadline = Date.now() + 3000
        let waiting = false
        while (Date.now() < deadline && !waiting) {
          waiting = (await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
            WHERE NOT l.granted AND l.locktype='advisory' AND a.datname=current_database()
            AND a.query LIKE '%auth_consume_team_switch%') AS waiting`)).rows[0].waiting
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 25))
        }
        assert.equal(waiting, true, 'The fixed consumer must actually wait on its original family lock.')
        await offline.query(`SELECT pg_sleep(GREATEST(0,extract(epoch FROM expires_at-clock_timestamp()))+0.05)
          FROM security.team_switch_use_intents WHERE id=$1`, [prepared.intent.intentId])
      } finally { await lock.query('ROLLBACK'); await lock.end() }
      await pending
      assert.equal((await fixture.authSession.findUniqueOrThrow({
        where: { id: prepared.session.claims.sid } })).scopeGeneration, 0n)
    })
    await t.test('all five serving logins have closed catalogues and cannot read intents or invoke unsigned switch bodies', async () => {
      for (const [variable, roleClass] of [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']]) {
        const client = new Client(process.env[variable!]!)
        await client.connect()
        try {
          await assert.rejects(client.query('SELECT * FROM security.team_switch_use_intents'), { code: '42501' })
          await assert.rejects(client.query("SELECT security.auth_begin_team_switch('{}'::jsonb)"), { code: '42501' })
          await assert.rejects(client.query("SELECT security.auth_consume_team_switch('{}'::jsonb)"), { code: '42501' })
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', [roleClass])).rows[0].safe, true)
        } finally { await client.end() }
      }
      assert.equal(rateLimiter.snapshot().storeErrors, 0)
      assert.equal(errors.length, 0)
      const user = await fixture.user.findUniqueOrThrow({ where: { uoaSub: subject } })
      assert.deepEqual([user.email, user.displayName, user.passwordHash, user.preferences], [null, null, null, null])
      assert.equal(await fixture.teamMember.count({ where: { userId: user.id } }), 0)
      assert.equal(f.bootstrapErrors.length, 0)
    })
  } finally {
    await app.close()
    await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=$1', [boot.bootId])
    await f.close()
  }
})
