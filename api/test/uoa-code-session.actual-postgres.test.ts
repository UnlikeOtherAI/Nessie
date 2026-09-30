import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import { AuthProviderConfigSchema, loadConfig } from '@nessie/config'
import { disconnectControlPools, disconnectPrismaClient, getPrismaClient, rateLimitKeyHash } from '@nessie/db'
import { installPersonalSettingsRelay, loadUoaDelegatedIdentitySettings, withTeamAuthority } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { verifySessionToken } from '../src/auth/session.js'
import { registerAccountSlotGuard } from '../src/lib/refresh-cookie.js'
import { registerAuthLoginRoute } from '../src/routes/auth-login.js'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { loadPersonalAssistantState } from '../src/services/personal-assistant-state.js'
import { establishUoaCodeSession } from '../src/services/uoa-code-session.js'
import { exchangeUoaSession, verifiedUoaExchangeLifetime } from '../src/services/uoa-session.js'
import { createOriginalApiBootFixture } from './original-api-boot-fixture.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; actual code-exchange PostgreSQL proof cannot skip.`)
  return value
}
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const decode = (token: string): { sub: string; active: { teamId: string }; tv: number } =>
  JSON.parse(Buffer.from(token.replace(/^Bearer /, '').split('.')[1]!, 'base64url').toString())

test('actual confidential UOA code login creates only original Team product homes', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.equal(new URL(required('DATABASE_URL')).pathname, new URL(url).pathname)
  const offline = new Client(url)
  await offline.connect()
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const prisma = getPrismaClient({ connectionLimit: 4 })
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const domain = 'nessie-code-fixture.example'
  const env = {
    UOA_BASE_URL: 'https://uoa-code-fixture.example', UOA_DOMAIN: domain,
    UOA_CONFIG_URL: `https://${domain}/uoa.json`, UOA_JWKS_URL: `https://${domain}/jwks.json`,
    UOA_REDIRECT_URL: `https://${domain}/login`, UOA_CLIENT_SECRET: 'fixture-code-domain-secret',
    UOA_CONFIG_JWT_KID: 'fixture-code-kid', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(pem).toString('base64'),
    UOA_BILLING_APP_KEY_NESSIE: `uoa_app_${'a'.repeat(32)}`,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({ ...keys.privateKey.export({ format: 'jwk' }),
      kid: 'fixture-billing-kid', alg: 'RS256', use: 'sig' }),
  }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  const settings = loadUoaDelegatedIdentitySettings()
  assert.ok(settings)
  const org = `code-org-${randomUUID()}`
  const teams = [`code-team-a-${randomUUID()}`, `code-team-b-${randomUUID()}`]
  const subject = `code-person-${randomUUID()}`
  const codeTargets = new Map<string, { subject: string; teamId: string }>()
  const refreshTargets = new Map<string, { subject: string; teamId: string }>()
  const clientHash = createHash('sha256').update(domain + env.UOA_CLIENT_SECRET).digest('hex')
  let role = 'admin'
  let excluded = false
  let wrongClient = false
  let settingsReads = 0
  let billingReads = 0
  let codeExchanges = 0
  let afterBilling: (() => Promise<void>) | undefined
  let afterSettings: (() => Promise<void>) | undefined
  let afterRenewal: (() => Promise<void>) | undefined
  let locale = 'cs'
  const profile = (person: string) => ({ email: `${person}@fixture.example`, name: `Live ${person}` })
  const access = (person: string, teamId: string) => `${encode({ alg: 'HS256' })}.${encode({
    ...profile(person), sub: person, tv: 7, domain, client_id: wrongClient ? 'foreign-client' : clientHash,
    active: { orgId: org, teamId }, exp: Math.floor(Date.now() / 1000) + 300,
    org: { org_id: org, org_role: role, teams, team_roles: Object.fromEntries(teams.map((id) => [id, 'member'])) },
  })}.fixtureIssuerSignature`
  const live = () => ({ org: { org_id: org, org_role: role, teams: excluded ? [] : teams,
    team_roles: Object.fromEntries(teams.map((id) => [id, 'member'])), pending_invites: [],
    team_directory: teams.map((id, index) => ({ orgId: org, teamId: id, name: `Team ${index + 1}`, orgName: 'Live Org' })),
  } })
  const deps = { settings, uoaConfigured: true, resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (request: unknown, init?: RequestInit) => {
      const path = new URL(String(request)).pathname
      const headers = new Headers(init?.headers)
      if (path === '/auth/token') {
        assert.equal(headers.get('authorization'), `Bearer ${clientHash}`)
        const body = JSON.parse(String(init?.body)) as { code?: string; code_verifier?: string;
          grant_type?: string; refresh_token?: string }
        const target = body.grant_type === 'refresh_token'
          ? refreshTargets.get(body.refresh_token!) : codeTargets.get(body.code!)
        assert.ok(target)
        if (!body.grant_type) {
          codeExchanges += 1
          assert.equal(body.code_verifier, 'fixture-original-code-verifier')
          codeTargets.delete(body.code!)
        } else {
          await afterRenewal?.()
          refreshTargets.delete(body.refresh_token!)
        }
        const refresh = `fixture-uoa-refresh-${randomUUID()}`
        refreshTargets.set(refresh, target)
        return Response.json({ token_type: 'Bearer', access_token: access(target.subject, target.teamId),
          refresh_token: refresh, expires_in: 300, refresh_token_expires_in: 3600 })
      }
      if (path === '/org/me') return Response.json(live())
      const descriptorTeam = teams.find((id) => path === `/org/organisations/${encodeURIComponent(org)}`
        + `/teams/${encodeURIComponent(id)}`)
      if (descriptorTeam) {
        assert.equal(headers.get('authorization'), `Bearer ${clientHash}`)
        assert.ok(headers.get('x-uoa-subject-assertion'))
        return Response.json({ id: descriptorTeam, orgId: org, name: `Team ${teams.indexOf(descriptorTeam) + 1}` })
      }
      if (path === '/billing/v1/service-access/confirm') {
        const body = JSON.parse(String(init?.body)) as { organisation_id: string; team_id: string; user_id: string }
        assert.equal(body.organisation_id, org)
        assert.ok(teams.includes(body.team_id))
        assert.ok(body.user_id)
        billingReads += 1
        await afterBilling?.()
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
      }
      assert.equal(path, '/settings/me/global')
      const claims = decode(headers.get('x-uoa-access-token')!)
      assert.equal(claims.sub, subject)
      assert.ok(teams.includes(claims.active.teamId))
      if (init?.method === 'PATCH') locale = (JSON.parse(String(init.body)) as { settings: { locale: string } }).settings.locale
      settingsReads += 1
      await afterSettings?.()
      return Response.json({ ok: true, namespace: 'global', settings: { locale, pushEnabled: true } })
    },
  }
  const encryption = { activeVersion: 'fixture-code-v1', keys: { 'fixture-code-v1': 'fixture-code-encryption-root' } }
  installPersonalSettingsRelay({ keyRing: encryption, settings, deps })
  const base = loadConfig({ cwd: process.cwd(), env: { DATABASE_URL: required('DATABASE_URL'), NESSIE_MODE: 'local' },
    argv: [] })
  const provider = AuthProviderConfigSchema.parse({ providerId: 'fixture-uoa-code', type: 'uoa', label: 'UOA' })
  const config = { ...base, auth: { ...base.auth, providers: [provider], tokenTtlSeconds: 300,
    refreshTokenTtlSeconds: 3600 } }
  const authSecret = 'fixture-code-login-session-secret'
  const bootstrapErrors: unknown[] = []
  const login = (teamId: string, person = subject) => {
    const code = `fixture-code-${randomUUID()}`
    codeTargets.set(code, { subject: person, teamId })
    return establishUoaCodeSession({ authSecret, config, encryption, prisma, provider, code,
      codeVerifier: 'fixture-original-code-verifier', redirectUri: env.UOA_REDIRECT_URL,
      locale: 'en-GB', deps, onBootstrapError: (error) => bootstrapErrors.push(error) })
  }
  const sessions: Awaited<ReturnType<typeof login>>[] = []
  try {
    await t.test('wrong issuer client and lost Team membership refuse before any stable binding write', async () => {
      const before = billingReads
      wrongClient = true
      const clientPerson = `foreign-code-person-${randomUUID()}`
      await assert.rejects(login(teams[0]!, clientPerson))
      assert.equal(await fixture.user.count({ where: { uoaSub: clientPerson } }), 0)
      wrongClient = false
      excluded = true
      const revokedPerson = `revoked-code-person-${randomUUID()}`
      await assert.rejects(login(teams[0]!, revokedPerson))
      assert.equal(await fixture.user.count({ where: { uoaSub: revokedPerson } }), 0)
      assert.equal(billingReads, before)
      excluded = false
    })
    await t.test('billing await cannot retain a removed original Team or persist an SSO identity mirror', async () => {
      const person = `billing-revoked-${randomUUID()}`
      afterBilling = async () => { excluded = true }
      await assert.rejects(login(teams[0]!, person))
      assert.equal(await fixture.user.count({ where: { uoaSub: person } }), 0)
      afterBilling = undefined
      excluded = false
    })
    await t.test('an unmodeled live role refuses before identity binding or billing', async () => {
      const person = `invalid-role-${randomUUID()}`
      const before = billingReads
      role = 'unmodeled-role'
      await assert.rejects(login(teams[0]!, person))
      assert.equal(await fixture.user.count({ where: { uoaSub: person } }), 0)
      assert.equal(billingReads, before)
      role = 'admin'
    })
    await t.test('an ordinary member can sign in first without creating organization policy or borrowing an admin', async () => {
      role = 'member'
      const member = await login(teams[0]!)
      sessions.push(member)
      assert.equal(member.me.memberships?.[0]?.role, 'member')
      assert.deepEqual(member.claims.roles, ['member'])
      assert.equal(await fixture.policyRule.count({ where: { organizationId: member.claims.org } }), 0)
      assert.equal(await fixture.agent.count({ where: { teamId: member.claims.team,
        ownerUserId: member.claims.sub, agentKind: 'personal_assistant' } }), 1)
      assert.equal(bootstrapErrors.length, 0)
      role = 'admin'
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
      assert.ok(settingsReads > 0)
      const admitted = await createSessionTeamAdmission(authSecret, deps)(result.token)
      await withTeamAuthority(admitted.authority, async () => {
        const state = await loadPersonalAssistantState(prisma, { actor: { actorId: result.claims.sub,
          actorType: 'user', roles: ['admin'] }, tenant: { organizationId: result.claims.org,
          teamId: result.claims.team, projectId: result.claims.proj }, actionContext: {} } as never, deps)
        assert.equal(state?.channel.teamId, result.claims.team)
        assert.equal(state?.channel.projectId, result.claims.proj)
        assert.equal(state?.channel.teamName, 'Team 1')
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
    await t.test('actual HTTP sign-in preserves the account slot and refuses before spending a rejected code', async () => {
      const boot = await createOriginalApiBootFixture()
      const app = Fastify()
      await app.register(cookie)
      registerAccountSlotGuard(app)
      const errors: unknown[] = []
      const rateLimiter = createRateLimiter(prisma, { error: (...args) => errors.push(args) }, boot.counter)
      registerAuthLoginRoute(app, { authSecret, config, prisma, encryptionKeyRing: encryption,
        authAdmissionDependencies: deps, rateLimiter, allowedCorsOrigins: new Set([`https://${domain}`]),
      } as never, async () => { throw new Error('The legacy refresh issuer must not run for UOA.') })
      registerAuthRefreshRoute(app, { authSecret, config, prisma, encryptionKeyRing: encryption,
        authAdmissionDependencies: deps, rateLimiter, allowedCorsOrigins: new Set([`https://${domain}`]),
      } as never)
      const rawCode = `http-code-${randomUUID()}`
      codeTargets.set(rawCode, { subject, teamId: teams[0]! })
      const body = { providerId: provider.providerId, code: rawCode, codeVerifier: 'fixture-original-code-verifier',
        redirectUri: env.UOA_REDIRECT_URL, locale: 'en-GB' }
      const before = codeExchanges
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
        assert.equal(codeExchanges, before)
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
        assert.equal(codeExchanges, before + 1)
        const firstCookie = setCookie.split(';')[0]!
        const refresh = (value: string, payload: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
          app.inject({ method: 'POST', url: '/api/auth/refresh', payload,
            headers: { cookie: value, origin: `https://${domain}`, 'x-nessie-account-slot': '0123456789abcdef',
              ...extra }, remoteAddress: '203.0.113.241' })
        const readsBeforeRefusals = settingsReads
        assert.equal((await refresh(firstCookie, { teamId: sessions[1]!.claims.team })).statusCode, 400)
        assert.equal((await refresh(firstCookie, {}, { origin: 'https://foreign-origin.example' })).statusCode, 403)
        assert.equal((await refresh(firstCookie, {}, { 'x-nessie-account-slot': 'bad-slot' })).statusCode, 400)
        assert.equal((await refresh(firstCookie, {}, { 'x-nessie-account-slot': 'fedcba9876543210' })).statusCode, 401)
        assert.equal(settingsReads, readsBeforeRefusals)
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
        afterRenewal = async () => { began(); await held }
        const racing = refresh(secondCookie)
        try {
          await Promise.race([started, new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('The original refresh must reach its held issuer boundary.')), 5000)
          })])
          const simultaneous = await refresh(secondCookie)
          assert.equal(simultaneous.statusCode, 503, simultaneous.body)
          assert.equal(simultaneous.headers['set-cookie'], undefined)
        } finally { afterRenewal = undefined; release() }
        const winning = await racing
        assert.equal(winning.statusCode, 200, winning.body)
        const thirdCookie = String(winning.headers['set-cookie']).split(';')[0]!
        const retry = await refresh(secondCookie)
        assert.equal(retry.statusCode, 200, retry.body)
        assert.equal(String(retry.headers['set-cookie']).split(';')[0], thirdCookie)
        afterSettings = async () => { await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1',
          [verified.claims.sid]) }
        const retired = await refresh(thirdCookie)
        afterSettings = undefined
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
      afterSettings = async () => {
        await offline.query(`UPDATE public.auth_sessions SET revoked_at=now()
          WHERE user_id=$1 AND selected_team_id=$2 AND id<>ALL($3::uuid[])`,
        [sessions[0]!.claims.sub, sessions[0]!.claims.team, sessions.map((row) => row.claims.sid)])
      }
      await assert.rejects(login(teams[0]!))
      afterSettings = undefined
    })
    await t.test('only an actual confidential exchange carries the private issuer lifetime', async () => {
      const code = `lifetime-${randomUUID()}`
      codeTargets.set(code, { subject, teamId: teams[0]! })
      const exchange = await exchangeUoaSession({ code, codeVerifier: 'fixture-original-code-verifier',
        redirectUri: env.UOA_REDIRECT_URL }, deps)
      assert.ok(verifiedUoaExchangeLifetime(exchange).accessExpiresAt > Date.now())
      assert.throws(() => verifiedUoaExchangeLifetime({ ...exchange }))
    })
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools(), disconnectPrismaClient()])
  }
})
