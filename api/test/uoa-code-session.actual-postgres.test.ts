import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { rateLimitKeyHash } from '@nessie/db'
import { withTeamAuthority } from '@nessie/runtime'

import { verifySessionToken } from '../src/auth/session.js'
import { registerAccountSlotGuard } from '../src/lib/refresh-cookie.js'
import { registerAuthLoginRoute } from '../src/routes/auth-login.js'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { getAuthorizationToken } from '../src/services/request-admission.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { loadPersonalAssistantState } from '../src/services/personal-assistant-state.js'
import { exchangeUoaSession, verifiedUoaExchangeLifetime } from '../src/services/uoa-session.js'
import { createOriginalApiBootFixture } from './original-api-boot-fixture.js'
import { createConfidentialUoaSessionFixture } from './uoa-confidential-session-fixture.js'

test('actual confidential UOA code login creates only original Team product homes', async (t) => {
  const f = await createConfidentialUoaSessionFixture()
  const { offline, fixture, prisma, org, teams, subject, codeTargets, state, deps, encryption,
    config, provider, authSecret, bootstrapErrors, login, domain, env } = f
  const sessions: Awaited<ReturnType<typeof login>>[] = []
  try {
    await t.test('wrong issuer client and lost Team membership refuse before any stable binding write', async () => {
      const before = state.billingReads
      state.wrongClient = true
      const clientPerson = `foreign-code-person-${randomUUID()}`
      await assert.rejects(login(teams[0]!, clientPerson))
      assert.equal(await fixture.user.count({ where: { uoaSub: clientPerson } }), 0)
      state.wrongClient = false
      state.excluded = true
      const revokedPerson = `revoked-code-person-${randomUUID()}`
      await assert.rejects(login(teams[0]!, revokedPerson))
      assert.equal(await fixture.user.count({ where: { uoaSub: revokedPerson } }), 0)
      assert.equal(state.billingReads, before)
      state.excluded = false
    })
    await t.test('billing await cannot retain a removed original Team or persist an SSO identity mirror', async () => {
      const person = `billing-revoked-${randomUUID()}`
      state.afterBilling = async () => { state.excluded = true }
      await assert.rejects(login(teams[0]!, person))
      assert.equal(await fixture.user.count({ where: { uoaSub: person } }), 0)
      state.afterBilling = undefined
      state.excluded = false
    })
    await t.test('an unmodeled live role refuses before identity binding or billing', async () => {
      const person = `invalid-role-${randomUUID()}`
      const before = state.billingReads
      state.role = 'unmodeled-role'
      await assert.rejects(login(teams[0]!, person))
      assert.equal(await fixture.user.count({ where: { uoaSub: person } }), 0)
      assert.equal(state.billingReads, before)
      state.role = 'admin'
    })
    await t.test('an ordinary member can sign in first without creating organization policy or borrowing an admin', async () => {
      state.role = 'member'
      const member = await login(teams[0]!)
      sessions.push(member)
      assert.equal(member.me.memberships?.[0]?.role, 'member')
      assert.deepEqual(member.claims.roles, ['member'])
      assert.equal(await fixture.policyRule.count({ where: { organizationId: member.claims.org } }), 0)
      assert.equal(await fixture.agent.count({ where: { teamId: member.claims.team,
        ownerUserId: member.claims.sub, agentKind: 'personal_assistant' } }), 1)
      assert.equal(bootstrapErrors.length, 0)
      state.role = 'admin'
    })
    await t.test('actual code login issues exact original SID/generation and creates one same-Team PA', async () => {
      const result = await login(teams[0]!)
      sessions.push(result)
      const verified = verifySessionToken(result.token, authSecret)
      assert.equal(verified.ok, true)
      assert.equal(result.claims.sg, '0')
      assert.equal(result.claims.pv, '0')
      assert.equal(result.claims.uoaIdentity?.teamId, teams[0])
      assert.equal(result.me.context.teamId, result.claims.team)
      assert.equal(result.me.user.displayName, `Live ${subject}`)
      assert.equal(result.me.user.preferences?.language, 'en-GB')
      assert.equal(result.me.memberships?.[0]?.role, 'admin')
      assert.equal(result.me.uoaTeams?.filter((row) => row.active).length, 1)
      assert.equal(result.me.uoaTeams?.find((row) => row.active)?.teamId, teams[0])
      const team = await fixture.team.findUniqueOrThrow({ where: { id: result.claims.team } })
      assert.equal(team.externalTeamId, teams[0])
      assert.equal(team.name, null)
      const user = await fixture.user.findUniqueOrThrow({ where: { id: result.claims.sub } })
      assert.deepEqual([user.email, user.displayName, user.avatarUrl, user.preferences, user.passwordHash],
        [null, null, null, null, null])
      assert.equal(await fixture.organizationMember.count({ where: { userId: user.id } }), 0)
      assert.equal(await fixture.teamMember.count({ where: { userId: user.id } }), 0)
      assert.equal(await fixture.productAccountLink.count({ where: { userId: user.id } }), 0)
      assert.equal(await fixture.agent.count({ where: { teamId: team.id, ownerUserId: user.id,
        agentKind: 'personal_assistant' } }), 1)
      assert.ok(state.settingsReads > 0)
      const admitted = await createSessionTeamAdmission(authSecret, deps)(result.token)
      await withTeamAuthority(admitted.authority, async () => {
        const state = await loadPersonalAssistantState(prisma, { actor: { actorId: result.claims.sub,
          actorType: 'user', roles: ['admin'] }, tenant: { organizationId: result.claims.org,
          teamId: result.claims.team, projectId: result.claims.proj }, actionContext: {} } as never, deps)
        assert.equal(state?.channel?.teamId, result.claims.team)
        assert.equal(state?.channel?.projectId, result.claims.proj)
        assert.equal(state?.channel?.teamName, 'Team 1')
        assert.equal(state?.agent?.agentKind, 'personal_assistant')
        assert.equal(typeof state?.agent?.todosEnabled, 'boolean')
        assert.equal(await loadPersonalAssistantState(prisma, { actor: { actorId: randomUUID(),
          actorType: 'user', roles: ['owner'] }, tenant: { organizationId: result.claims.org },
        actionContext: {} } as never), null)
      })
    })
    await t.test('another Team for the same person receives independent product roots and no sibling content', async () => {
      const first = sessions[0]!
      const second = await login(teams[1]!)
      sessions.push(second)
      assert.equal(second.claims.sub, first.claims.sub)
      assert.equal(second.claims.org, first.claims.org)
      assert.notEqual(second.claims.team, first.claims.team)
      assert.notEqual(second.claims.proj, first.claims.proj)
      assert.notEqual(second.claims.sid, first.claims.sid)
      const admit = createSessionTeamAdmission(authSecret, deps)
      for (const session of sessions) await withTeamAuthority((await admit(session.token)).authority, async () => {
        const rows = await prisma.channel.findMany({ select: { teamId: true } })
        assert.ok(rows.length >= 3)
        assert.ok(rows.every((row) => row.teamId === session.claims.team))
        const sibling = sessions.find((row) => row.claims.team !== session.claims.team)!
        assert.equal(await prisma.project.findUnique({ where: { id: sibling.claims.proj } }), null)
      })
      assert.equal(await fixture.organization.count({ where: { externalOrgId: org } }), 1)
      assert.equal(await fixture.team.count({ where: { externalOrgId: org } }), 2)
      assert.equal(await fixture.user.count({ where: { uoaSub: subject } }), 1)
      assert.equal(bootstrapErrors.length, 0)
    })
    await t.test('repeated code login is idempotent for product roots and creates a new independent SID', async () => {
      const first = sessions[0]!
      const retry = await login(teams[0]!)
      sessions.push(retry)
      assert.equal(retry.claims.proj, first.claims.proj)
      assert.notEqual(retry.claims.sid, first.claims.sid)
      assert.equal(await fixture.agent.count({ where: { teamId: first.claims.team, ownerUserId: first.claims.sub,
        agentKind: 'personal_assistant' } }), 1)
    })
    await t.test('slow product bootstrap renews the same original exchange and native SID', async () => {
      let held = false
      state.afterSettings = async () => {
        if (held) return
        held = true
        await new Promise((resolve) => setTimeout(resolve, 31_000))
      }
      try {
        const startedAt = Date.now()
        const result = await login(teams[0]!)
        sessions.push(result)
        assert.ok(held)
        assert.ok(Date.now() - startedAt >= 31_000)
        assert.equal(result.claims.uoaIdentity?.teamId, teams[0])
        assert.equal(result.me.context.teamId, result.claims.team)
        const admitted = await createSessionTeamAdmission(authSecret, deps)(result.token)
        assert.equal(admitted.authority.scope.authorityRef, result.claims.sid)
        assert.equal(admitted.authority.scope.authorityFence, result.claims.sg)
        assert.equal(bootstrapErrors.length, 0)
      } finally { state.afterSettings = undefined }
    })
    await t.test('actual HTTP sign-in preserves the account slot and refuses before spending a rejected code', async () => {
      const boot = await createOriginalApiBootFixture()
      const app = Fastify()
      await app.register(cookie)
      registerAccountSlotGuard(app)
      const errors: unknown[] = []
      const rateLimiter = createRateLimiter(prisma, { error: (...args) => errors.push(args) }, boot.counter)
      registerAuthLoginRoute(app, { authSecret, config, prisma, encryptionKeyRing: encryption,
        authAdmissionDependencies: deps, getAuthorizationToken, rateLimiter, allowedCorsOrigins: new Set([`https://${domain}`]),
      } as never, async () => { throw new Error('The legacy refresh issuer must not run for UOA.') })
      registerAuthRefreshRoute(app, { authSecret, config, prisma, encryptionKeyRing: encryption,
        authAdmissionDependencies: deps, getAuthorizationToken, rateLimiter, allowedCorsOrigins: new Set([`https://${domain}`]),
      } as never)
      const rawCode = `http-code-${randomUUID()}`
      codeTargets.set(rawCode, { subject, teamId: teams[0]!, organizationId: org })
      const body = { providerId: provider.providerId, code: rawCode, codeVerifier: 'fixture-original-code-verifier',
        redirectUri: env.UOA_REDIRECT_URL, locale: 'en-GB' }
      const before = state.codeExchanges
      const send = (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => app.inject({
        method: 'POST', url: '/api/auth/session', payload: { ...body, ...extra },
        headers: { origin: `https://${domain}`, ...headers }, remoteAddress: '203.0.113.240',
      })
      try {
        assert.equal((await send({}, { origin: 'https://foreign-origin.example' })).statusCode, 403)
        assert.equal((await send({}, { 'x-nessie-account-slot': 'bad-slot' })).statusCode, 400)
        assert.equal((await send({ providerId: 'missing-provider' })).statusCode, 404)
        assert.equal((await send({ expectedTeam: { organizationId: org, teamId: teams[1] } })).statusCode, 401)
        const password = await send({ providerId: 'local', email: 'local@example.com', password: 'legacy-password' })
        assert.equal(password.statusCode, 403)
        assert.equal(password.json().error.code, 'PASSWORD_AUTH_DISABLED')
        assert.equal(state.codeExchanges, before)
        const response = await send({ teamId: teams[1], organizationId: 'caller-org' },
          { 'x-nessie-account-slot': '0123456789abcdef' })
        assert.equal(response.statusCode, 200, response.body)
        const data = response.json().data
        assert.deepEqual(Object.keys(data).sort(), ['me', 'token'])
        const verified = verifySessionToken(data.token, authSecret)
        assert.equal(verified.ok, true)
        if (!verified.ok) throw new Error('The actual HTTP session token was refused.')
        assert.equal(verified.claims.uoaIdentity?.teamId, teams[0])
        assert.equal(data.me.context.teamId, sessions[0]!.claims.team)
        const setCookie = String(response.headers['set-cookie'])
        assert.match(setCookie, /^nessie_refresh_0123456789abcdef=/)
        assert.match(setCookie, /HttpOnly/)
        assert.match(setCookie, /Path=\/api\/auth/)
        assert.match(setCookie, /SameSite=Lax/)
        assert.equal(response.body.includes('fixture-uoa-refresh'), false)
        assert.equal(state.codeExchanges, before + 1)
        const firstCookie = setCookie.split(';')[0]!
        const refresh = (value: string, payload: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
          app.inject({ method: 'POST', url: '/api/auth/refresh', payload,
            headers: { cookie: value, origin: `https://${domain}`, 'x-nessie-account-slot': '0123456789abcdef',
              ...extra }, remoteAddress: '203.0.113.241' })
        const readsBeforeRefusals = state.settingsReads
        assert.equal((await refresh(firstCookie, { teamId: sessions[1]!.claims.team })).statusCode, 400)
        assert.equal((await refresh(firstCookie, {}, { origin: 'https://foreign-origin.example' })).statusCode, 403)
        assert.equal((await refresh(firstCookie, {}, { 'x-nessie-account-slot': 'bad-slot' })).statusCode, 400)
        assert.equal((await refresh(firstCookie, {}, { 'x-nessie-account-slot': 'fedcba9876543210' })).statusCode, 401)
        assert.equal(state.settingsReads, readsBeforeRefusals)
        const renewed = await refresh(firstCookie)
        assert.equal(renewed.statusCode, 200, renewed.body)
        const renewedData = renewed.json().data
        const renewedJwt = verifySessionToken(renewedData.token, authSecret)
        assert.equal(renewedJwt.ok, true)
        if (!renewedJwt.ok) throw new Error('The actual original refresh token was refused.')
        assert.equal(renewedJwt.claims.sid, verified.claims.sid)
        assert.equal(renewedJwt.claims.sg, verified.claims.sg)
        assert.equal(renewedJwt.claims.pv, verified.claims.pv)
        assert.equal(renewedJwt.claims.team, verified.claims.team)
        assert.equal(renewedJwt.claims.providerId, provider.providerId)
        assert.equal(renewedData.me.context.teamId, verified.claims.team)
        assert.equal(renewed.body.includes('fixture-uoa-refresh'), false)
        const secondCookie = String(renewed.headers['set-cookie']).split(';')[0]!
        assert.notEqual(secondCookie, firstCookie)
        const unknown = await refresh(`nessie_refresh_0123456789abcdef=${'x'.repeat(43)}`)
        assert.equal(unknown.statusCode, 401)
        assert.equal(unknown.headers['set-cookie'], undefined)
        let began!: () => void
        let release!: () => void
        const started = new Promise<void>((resolve) => { began = resolve })
        const held = new Promise<void>((resolve) => { release = resolve })
        state.afterRenewal = async () => { began(); await held }
        const racing = refresh(secondCookie)
        try {
          await Promise.race([started, new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('The original refresh must reach its held issuer boundary.')), 5000)
          })])
          const simultaneous = await refresh(secondCookie)
          assert.equal(simultaneous.statusCode, 503, simultaneous.body)
          assert.equal(simultaneous.headers['set-cookie'], undefined)
        } finally { state.afterRenewal = undefined; release() }
        const winning = await racing
        assert.equal(winning.statusCode, 200, winning.body)
        const thirdCookie = String(winning.headers['set-cookie']).split(';')[0]!
        const retry = await refresh(secondCookie)
        assert.equal(retry.statusCode, 200, retry.body)
        assert.equal(String(retry.headers['set-cookie']).split(';')[0], thirdCookie)
        state.afterSettings = async () => { await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1',
          [verified.claims.sid]) }
        const retired = await refresh(thirdCookie)
        state.afterSettings = undefined
        assert.equal(retired.statusCode, 401, retired.body)
        assert.equal(retired.headers['set-cookie'], undefined)
        await assert.rejects(createSessionTeamAdmission(authSecret, deps)(renewedData.token))
        assert.equal(rateLimiter.snapshot().storeErrors, 0)
        assert.equal(errors.length, 0)
        assert.equal(await fixture.user.count({ where: { uoaSub: subject } }), 1)
      } finally {
        await app.close()
        await offline.query('DELETE FROM public.rate_limit_buckets WHERE bucket=$1 AND key_hash=$2',
          ['auth.login.ip', rateLimitKeyHash('auth.login.ip', 'ip:203.0.113.240')])
        await offline.query('DELETE FROM public.rate_limit_buckets WHERE bucket=$1 AND key_hash=$2',
          ['auth.login.account', rateLimitKeyHash('auth.login.account', 'account:local@example.com')])
        await offline.query('DELETE FROM public.rate_limit_buckets WHERE bucket=$1 AND key_hash=$2',
          ['auth.refresh.ip', rateLimitKeyHash('auth.refresh.ip', 'ip:203.0.113.241')])
        await offline.query('DELETE FROM public.rate_limit_buckets WHERE bucket=$1 AND key_hash=$2',
          ['auth.refresh.account', rateLimitKeyHash('auth.refresh.account', `account:${sessions[0]!.claims.sub}`)])
        await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=$1', [boot.bootId])
      }
    })
    await t.test('original SID retirement during a settings await prevents returning a signed-in result', async () => {
      state.afterSettings = async () => {
        await offline.query(`UPDATE public.auth_sessions SET revoked_at=now()
          WHERE user_id=$1 AND selected_team_id=$2 AND id<>ALL($3::uuid[])`,
        [sessions[0]!.claims.sub, sessions[0]!.claims.team, sessions.map((row) => row.claims.sid)])
      }
      await assert.rejects(login(teams[0]!))
      state.afterSettings = undefined
    })
    await t.test('only an actual confidential exchange carries the private issuer lifetime', async () => {
      const code = `lifetime-${randomUUID()}`
      codeTargets.set(code, { subject, teamId: teams[0]!, organizationId: org })
      const exchange = await exchangeUoaSession({ code, codeVerifier: 'fixture-original-code-verifier',
        redirectUri: env.UOA_REDIRECT_URL }, deps)
      assert.ok(verifiedUoaExchangeLifetime(exchange).accessExpiresAt > Date.now())
      assert.throws(() => verifiedUoaExchangeLifetime({ ...exchange }))
    })
  } finally { await f.close() }
})
