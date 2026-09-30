import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { createAuthControlAdmitter, disconnectControlPools, getAuthControl } from '@nessie/db'
import { withTeamAuthority, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createRefreshCookieTeamAdmission, issueAdmittedRefreshCookie } from '../src/services/refresh-cookie-team-admission.js'
import { deriveRefreshTokenSuccessor, hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; refresh-cookie proof cannot skip.`)
  return value
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

test('refresh cookies retain the original real Team, SID and consumed receipt on PostgreSQL', async (t) => {
  const url = required('MIGRATION_DATABASE_URL')
  assert.ok(['/nessie_team_isolation_db_api_0930_3971ad18', '/nessie_team_isolation_db_api_0930_5e4dfd6d',
    '/nessie_team_isolation_db_0930_6d1580b1', '/nessie_team_isolation_db_api_0930_5d2d4476'].includes(new URL(url).pathname),
  'Use an explicitly reserved isolated original-cookie fixture.')
  assert.equal(new URL(required('DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const org = await fixture.organization.create({ data: { externalOrgId: `cookie-${randomUUID()}` } })
  const teams = await Promise.all([0, 1].map(() => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID(),
  } })))
  const user = await fixture.user.create({ data: { uoaSub: randomUUID() } })
  const secret = 'fixture-original-cookie-auth-secret'
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://uoa-cookie-fixture.example', sourceDomain: 'nessie-cookie-fixture.example',
    configUrl: 'https://nessie-cookie-fixture.example/uoa.json', clientSecret: 'fixture-domain-secret', kid: 'fixture-kid',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  let duringLiveRead: (() => Promise<void>) | undefined
  let liveTeams = teams.map((row) => row.externalTeamId)
  const deps = { settings, uoaConfigured: true, resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => {
      const effect = duringLiveRead
      duringLiveRead = undefined
      await effect?.()
      return Response.json({ org: { org_id: org.externalOrgId, org_role: 'admin',
        teams: liveTeams } })
    },
  }
  const admitSession = createSessionTeamAdmission(secret, deps)
  const admitCookie = createRefreshCookieTeamAdmission(secret, deps)
  const issue = async (team = teams[0]!) => {
    const sid = randomUUID()
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
    const token = issueSessionToken({ org: org.id, proj: randomUUID(), team: team.id, sub: user.id, sg: '0', tv: 0,
      providerId: 'fixture-uoa', providerType: 'uoa', roles: ['member'], uoaIdentity: {
        subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7,
      } }, secret, 300, sid).token
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
      provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
    [sid, user.id, org.id, team.id, org.externalOrgId, team.externalTeamId, user.uoaSub, hash(token)])
    const { authority } = await admitSession(token)
    const issued = await withTeamAuthority(authority, () => issueAdmittedRefreshCookie({ ttlSeconds: 1800,
      encryption: { activeVersion: 'fixture-v1', keys: { 'fixture-v1': 'fixture-cookie-at-rest-key' } },
      uoa: { configUrl: settings.configUrl, refreshToken: `upstream-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 3600_000) },
    }))
    return { ...issued, sid, authority, team }
  }
  try {
    await t.test('initial issuance persists only hash and encrypted handle under the original admission', async () => {
      const cookie = await issue()
      const bound = await admitCookie(cookie.rawToken)
      assert.equal(bound.authority.scope.authorityRef, cookie.sid)
      assert.equal(bound.authority.scope.teamId, cookie.team.id)
      assert.equal(bound.authority.organizationRole, 'admin')
      const row = await fixture.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(cookie.rawToken) },
      })
      const credential = await fixture.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: row.familyId } })
      assert.notEqual(credential.refreshTokenCiphertext, cookie.rawToken)
      assert.equal(credential.lastLocalTokenId, row.id)
      assert.equal(await fixture.teamMember.count({ where: { userId: user.id, teamId: cookie.team.id } }), 0)
      assert.equal((await fixture.user.findUniqueOrThrow({ where: { id: user.id } })).email, null)
      await assert.rejects(issueAdmittedRefreshCookie({ ttlSeconds: 60 }))
    })
    await t.test('concurrent original cookie CAS converges on one deterministic successor', async () => {
      const cookie = await issue()
      const first = await admitCookie(cookie.rawToken)
      const second = await admitCookie(cookie.rawToken)
      await Promise.all([first.prepare(), second.prepare()])
      const results = await Promise.all([first.consume(), second.consume()])
      const successor = deriveRefreshTokenSuccessor(cookie.rawToken, secret)
      assert.ok(results.every((row) => row.rawToken === successor))
      assert.deepEqual(results.map((row) => row.replayed).sort(), [false, true])
      assert.equal((await first.authority.refresh()).scope.authorityRef, cookie.sid)
      assert.equal((await second.authority.refresh()).scope.teamId, cookie.team.id)
      assert.equal((await admitCookie(successor)).authority.scope.authorityRef, cookie.sid)
      assert.equal((await first.consume()).rawToken, successor)
    })
    await t.test('a lost response retry follows only the original family to its current deterministic head', async () => {
      const cookie = await issue()
      const original = await admitCookie(cookie.rawToken)
      await original.prepare()
      const first = await original.consume()
      const next = await admitCookie(first.rawToken)
      await next.prepare()
      const second = await next.consume()
      assert.equal(second.rawToken, deriveRefreshTokenSuccessor(first.rawToken, secret))
      assert.equal((await original.consume()).rawToken, second.rawToken)
      const lost = await admitCookie(cookie.rawToken)
      await lost.prepare()
      const recovered = await lost.consume()
      assert.equal(recovered.rawToken, second.rawToken)
      assert.equal(recovered.replayed, true)
      assert.equal((await admitCookie(recovered.rawToken)).authority.scope.authorityRef, cookie.sid)
    })
    await t.test('a generation change while CAS waits for the original family lock refuses all writes', async () => {
      const cookie = await issue()
      const admitted = await admitCookie(cookie.rawToken)
      await admitted.prepare()
      const row = await fixture.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(cookie.rawToken) },
      })
      const blocker = new Client(url)
      await blocker.connect()
      await blocker.query('BEGIN')
      await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||$1::text,0))", [row.familyId])
      const pending = admitted.consume()
      const refused = assert.rejects(pending)
      try {
        let waiting = false
        for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
          waiting = (await offline.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
            AND wait_event='advisory' AND query LIKE '%auth_rotate_refresh_family%'`)).rowCount! > 0
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20))
        }
        assert.ok(waiting, 'The original CAS must actually wait for the held PostgreSQL family lock.')
        await offline.query('UPDATE public.auth_sessions SET scope_generation=1 WHERE id=$1', [cookie.sid])
        await blocker.query('COMMIT')
        await refused
        assert.equal((await fixture.refreshToken.findUniqueOrThrow({ where: { id: row.id } })).replacedById, null)
      } finally { await blocker.query('ROLLBACK'); await blocker.end() }
    })
    await t.test('a private receipt that expires during a family-lock wait cannot rotate afterward', async () => {
      const cookie = await issue()
      const admitted = await admitCookie(cookie.rawToken)
      await admitted.prepare()
      const row = await fixture.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(cookie.rawToken) },
      })
      const blocker = new Client(url)
      await blocker.connect()
      await blocker.query('BEGIN')
      await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||$1::text,0))", [row.familyId])
      const refused = assert.rejects(admitted.consume())
      try {
        let waiting = false
        for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
          waiting = (await offline.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
            AND wait_event='advisory' AND query LIKE '%auth_rotate_refresh_family%'`)).rowCount! > 0
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20))
        }
        assert.ok(waiting)
        await offline.query(`UPDATE security.refresh_cookie_use_receipts SET created_at=now()-interval '1 minute',
          expires_at=clock_timestamp()-interval '1 millisecond' WHERE token_id=$1`, [row.id])
        await blocker.query('COMMIT')
        await refused
        assert.equal((await fixture.refreshToken.findUniqueOrThrow({ where: { id: row.id } })).replacedById, null)
        assert.equal((await admitCookie(cookie.rawToken)).authority.scope.authorityRef, cookie.sid)
      } finally { await blocker.query('ROLLBACK'); await blocker.end() }
    })
    await t.test('membership/SID changes during the independent read retire the original cookie proof', async () => {
      const cookie = await issue()
      duringLiveRead = async () => {
        await offline.query('UPDATE public.auth_sessions SET scope_generation=1 WHERE id=$1', [cookie.sid])
      }
      await assert.rejects(admitCookie(cookie.rawToken))
    })
    await t.test('lost live UOA membership cannot retarget a prepared cookie into a remaining sibling Team', async () => {
      const cookie = await issue()
      const admitted = await admitCookie(cookie.rawToken)
      await admitted.prepare()
      liveTeams = [teams[1]!.externalTeamId]
      try {
        await assert.rejects(admitted.consume())
        assert.equal((await fixture.refreshToken.findUniqueOrThrow({
          where: { tokenHash: hashRefreshToken(cookie.rawToken) },
        })).replacedById, null)
      } finally { liveTeams = teams.map((row) => row.externalTeamId) }
    })
    await t.test('deliberate no-IdP cookies preserve their original local memberships without an upstream mirror', async () => {
      const mode = (await offline.query('SELECT security.local_identity_enabled() AS enabled')).rows[0].enabled
      await offline.query('SELECT security.install_authentication_mode(true)')
      try {
      const localOrg = await fixture.organization.create({ data: { name: `local-${randomUUID()}` } })
      const localTeam = await fixture.team.create({ data: { organizationId: localOrg.id, name: 'Local Team' } })
      const localUser = await fixture.user.create({ data: { email: `${randomUUID()}@fixture.invalid`, displayName: 'Local' } })
      await fixture.organizationMember.create({ data: { organizationId: localOrg.id, userId: localUser.id, role: 'admin' } })
      await fixture.teamMember.create({ data: { teamId: localTeam.id, userId: localUser.id, role: 'admin' } })
      const sid = randomUUID()
      await fixture.authSession.create({ data: { id: sid, userId: localUser.id,
        selectedOrganizationId: localOrg.id, selectedTeamId: localTeam.id } })
      const token = issueSessionToken({ org: localOrg.id, proj: randomUUID(), team: localTeam.id, sub: localUser.id,
        sg: '0', tv: 0, providerId: 'local', providerType: 'local-bootstrap', roles: ['admin'] }, secret, 300, sid).token
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`,
      [sid, localUser.id, localOrg.id, localTeam.id, hash(token)])
      const localAdmission = await createSessionTeamAdmission(secret, { uoaConfigured: false })(token)
      const cookie = await withTeamAuthority(localAdmission.authority, () =>
        issueAdmittedRefreshCookie({ ttlSeconds: 1200 }))
      const local = await createRefreshCookieTeamAdmission(secret, { uoaConfigured: false })(cookie.rawToken)
      assert.equal(local.authority.scope.authorityRef, sid)
      assert.equal(local.authority.scope.teamId, localTeam.id)
      assert.equal(local.authority.organizationRole, 'admin')
      await local.prepare()
      const successor = await local.consume()
      assert.equal(successor.rawToken, deriveRefreshTokenSuccessor(cookie.rawToken, secret))
      const row = await fixture.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(cookie.rawToken) },
      })
      assert.equal(await fixture.uoaSessionCredential.findUnique({ where: { familyId: row.familyId } }), null)
      await fixture.teamMember.deleteMany({ where: { teamId: localTeam.id, userId: localUser.id } })
      await assert.rejects(createRefreshCookieTeamAdmission(secret, { uoaConfigured: false })(successor.rawToken))
      } finally { await offline.query('SELECT security.install_authentication_mode($1)', [mode]) }
    })
    await t.test('revocation after preparation refuses CAS instead of adopting a same-person sibling login', async () => {
      const original = await issue()
      const sibling = await issue(teams[1]!)
      const admitted = await admitCookie(original.rawToken)
      await admitted.prepare()
      await offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [original.sid])
      await assert.rejects(admitted.consume())
      assert.equal((await admitCookie(sibling.rawToken)).authority.scope.authorityRef, sibling.sid)
      assert.equal((await fixture.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(original.rawToken) },
      })).replacedById, null)
    })
    await t.test('expired private leases and predecessor reuse after grace cannot renew a session', async () => {
      const cookie = await issue()
      const admitted = await admitCookie(cookie.rawToken)
      await admitted.prepare()
      await admitted.consume()
      await offline.query(`UPDATE security.refresh_cookie_use_receipts SET created_at=now()-interval '2 minutes',
        expires_at=now()-interval '1 second' WHERE token_hash=$1`, [hashRefreshToken(cookie.rawToken)])
      await assert.rejects(admitted.authority.refresh())
      await offline.query(`UPDATE public.refresh_tokens SET replay_protected_until=now()-interval '1 second'
        WHERE token_hash=$1`, [hashRefreshToken(cookie.rawToken)])
      await assert.rejects(admitCookie(cookie.rawToken))
      assert.ok((await fixture.authSession.findUniqueOrThrow({ where: { id: cookie.sid } })).revokedAt)
      await assert.rejects(admitCookie(deriveRefreshTokenSuccessor(cookie.rawToken, secret)))
    })
    await t.test('caller Team/session substitutions and all raw private/login paths are refused', async () => {
      const cookie = await issue()
      const probe = await createAuthControlAdmitter({ verify: async () => ({ kind: 'credential_bearer',
        issuerId: 'nessie.refresh.bearer.v1', evidenceDigest: hashRefreshToken(cookie.rawToken),
        expiresAt: Date.now() + 30_000 }) }).admit(null)
      await assert.rejects(getAuthControl().inspectCredential(probe, { purpose: 'admit_refresh_cookie',
        tokenHash: probe.evidenceDigest, teamId: teams[1]!.id }), { code: '42501' })
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client(required(variable))
        await client.connect()
        try {
          const role = variable === 'DATABASE_URL' ? 'nessie_runtime' : `nessie_${variable.split('_')[0]!.toLowerCase()}_control`
          const check = variable === 'DATABASE_URL'
            ? await client.query('SELECT security.check_runtime_catalogue() AS safe')
            : await client.query('SELECT security.check_closed_catalogue($1) AS safe', [role])
          assert.equal(check.rows[0].safe, true)
          await assert.rejects(client.query('SELECT * FROM security.refresh_cookie_bindings'), { code: '42501' })
          await assert.rejects(client.query('SELECT * FROM security.refresh_cookie_use_receipts'), { code: '42501' })
          await assert.rejects(client.query('SELECT security.original_refresh_cookie_source($1)',
            [probe.evidenceDigest]), { code: '42501' })
        } finally { await client.end() }
      }
    })
  } finally { await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools()]) }
})
