import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { createAuthControlAdmitter, disconnectControlPools, getAuthControl, TeamScopeError,
  type AdmittedAuthControl } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

test('original confidential exchange completion expires on the database clock after real lock waits', async (t) => {
  const { migrationUrl } = requireIsolatedAuthFixture()
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const offline = new Client(migrationUrl)
  const locker = new Client(migrationUrl)
  await Promise.all([offline.connect(), locker.connect()])
  const exchange = () => Object.freeze({ id: randomUUID(), fence: 'a'.repeat(64),
    organization: `clock-org-${randomUUID()}`, team: `clock-team-${randomUUID()}`,
    subject: `clock-person-${randomUUID()}` })
  type Exchange = ReturnType<typeof exchange>
  const admit = (original: Exchange, expiresAt = Date.now() + 30_000) => createAuthControlAdmitter({
    verify: async (proof) => {
      assert.equal(proof, original, 'The actual fixture issuer retains its original private proof.')
      return { kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.exchange.v1', authorityRef: original.id,
        authorityFence: original.fence, externalOrganizationId: original.organization, externalTeamId: original.team,
        uoaSubject: original.subject, uoaTokenVersion: '7', uoaOrganizationRole: 'admin',
        evidenceDigest: 'b'.repeat(64), expiresAt }
    },
  }).admit(original)
  const bind = (cap: AdmittedAuthControl, issuerExpiry = Date.now() + 3_600_000) =>
    getAuthControl().bindVerifiedTeam(cap, {
      providerId: 'fixture-uoa-clock', issuerExpiresAt: new Date(issuerExpiry).toISOString(),
    }) as Promise<{ userId: string; organizationId: string; teamId: string; intentId: string; intentFence: string }>
  const issue = (original: Exchange, cap: AdmittedAuthControl) => getAuthControl().issueScopedSession(cap, {
    intentId: original.id, intentFence: original.fence, userAgent: 'fixture-original-clock',
  })
  const waitForBlocked = async (operation: string) => {
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      const found = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
        WHERE NOT l.granted AND a.datname=current_database() AND a.query LIKE $1) AS waiting`, [`%security.${operation}(%`])
      if (found.rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('The fixed original exchange RPC must overlap the actual held lock.')
  }
  const waitUntil = async (milliseconds: number) => {
    const deadline = Date.now() + 6000
    while (Date.now() < deadline) {
      const clock = await offline.query('SELECT extract(epoch FROM clock_timestamp())*1000 AS now_ms')
      if (Date.now() > milliseconds && Number(clock.rows[0].now_ms) > milliseconds + 100) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.fail('Both the original issuer and actual database clock must expire before releasing the lock.')
  }
  const refused = (operation: Promise<unknown>) => operation.then(() => ({ ok: true, code: '' }),
    (error: unknown) => ({ ok: false, code: String((error as { code?: unknown }).code) }))
  const noBindings = async (original: Exchange) => {
    assert.equal(await fixture.user.count({ where: { uoaSub: original.subject } }), 0)
    assert.equal(await fixture.organization.count({ where: { externalOrgId: original.organization } }), 0)
    assert.equal(await fixture.team.count({ where: { externalTeamId: original.team } }), 0)
    assert.equal((await offline.query('SELECT count(*)::int AS n FROM security.uoa_binding_intents WHERE id=$1',
      [original.id])).rows[0].n, 0)
  }
  const noSession = async (original: Exchange, userId: string) => {
    assert.equal((await offline.query('SELECT session_id FROM security.uoa_binding_intents WHERE id=$1',
      [original.id])).rows[0].session_id, null)
    assert.equal(await fixture.authSession.count({ where: { userId } }), 0)
    assert.equal((await offline.query('SELECT count(*)::int AS n FROM security.session_authority_bindings WHERE principal_id=$1',
      [userId])).rows[0].n, 0)
  }
  try {
    await t.test('fresh original binding and one-use SID remain reachable without identity or membership copies', async () => {
      const original = exchange()
      const bound = await bind(await admit(original))
      const issued = await issue(original, await admit(original)) as { authorityRef: string; teamId: string }
      assert.equal(issued.teamId, bound.teamId)
      assert.equal((await fixture.authSession.findUniqueOrThrow({ where: { id: issued.authorityRef } })).userId,
        bound.userId)
      assert.deepEqual(await fixture.user.findUniqueOrThrow({ where: { id: bound.userId }, select: {
        uoaSub: true, email: true, displayName: true, avatarUrl: true, passwordHash: true, preferences: true,
      } }), { uoaSub: original.subject, email: null, displayName: null, avatarUrl: null,
        passwordHash: null, preferences: null })
      assert.equal(await fixture.organizationMember.count({ where: { userId: bound.userId } }), 0)
      assert.equal(await fixture.teamMember.count({ where: { userId: bound.userId } }), 0)
      await assert.rejects(issue(original, await admit(original)), { code: '42501' })
    })
    for (const expiry of ['signed control', 'issuer'] as const) {
      await t.test(`${expiry} expiry while binding waits rolls back every stable reference and intent`, async () => {
        const original = exchange()
        const expiresAt = Date.now() + 2200
        const cap = await admit(original, expiry === 'signed control' ? expiresAt : Date.now() + 30_000)
        await locker.query('BEGIN')
        try {
          await locker.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie.uoa.org:'||$1,0))",
            [original.organization])
          const outcome = refused(bind(cap, expiry === 'issuer' ? expiresAt : Date.now() + 3_600_000))
          await waitForBlocked('auth_bind_verified_team')
          await waitUntil(expiresAt)
          await locker.query('COMMIT')
          assert.deepEqual(await outcome, { ok: false, code: '42501' })
          await noBindings(original)
        } finally { await locker.query('ROLLBACK').catch(() => {}) }
      })
    }
    for (const expiry of ['signed control', 'stored intent', 'issuer'] as const) {
      await t.test(`${expiry} expiry while SID issuance waits leaves its original intent unconsumed`, async () => {
        const original = exchange()
        const expiresAt = Date.now() + 2400
        const bound = await bind(await admit(original, expiry === 'stored intent' ? expiresAt : Date.now() + 30_000),
          expiry === 'issuer' ? expiresAt : Date.now() + 3_600_000)
        const cap = await admit(original, expiry === 'signed control' ? expiresAt : Date.now() + 30_000)
        await locker.query('BEGIN')
        try {
          await locker.query('SELECT id FROM security.uoa_binding_intents WHERE id=$1 FOR UPDATE', [original.id])
          const outcome = refused(issue(original, cap))
          await waitForBlocked('auth_issue_scoped_session')
          await waitUntil(expiresAt)
          await locker.query('COMMIT')
          assert.deepEqual(await outcome, { ok: false, code: '42501' })
          await noSession(original, bound.userId)
        } finally { await locker.query('ROLLBACK').catch(() => {}) }
      })
    }
    await t.test('a copied control or retargeted intent cannot enter a versioned issuance body', async () => {
      const original = exchange()
      const cap = await admit(original)
      await bind(cap)
      await assert.rejects(issue(original, { ...cap } as AdmittedAuthControl), TeamScopeError)
      await assert.rejects(issue(exchange(), cap), { code: '42501' })
      await assert.rejects(getAuthControl().bindVerifiedTeam(cap, { providerId: 'fixture-uoa-clock',
        issuerExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), teamId: randomUUID() }), { code: '42501' })
    })
    await t.test('all five restricted logins refuse the private pre-correction bodies and unsigned RPC calls', async () => {
      const roles = [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const
      for (const [variable, role] of roles) {
        const client = new Client(process.env[variable]!)
        await client.connect()
        try {
          for (const statement of ["SELECT security.auth_bind_verified_team_v1('{}'::jsonb)",
            "SELECT security.auth_issue_scoped_session_v1('{}'::jsonb)",
            "SELECT security.auth_bind_verified_team('{}'::jsonb)",
            "SELECT security.auth_issue_scoped_session('{}'::jsonb)"]) {
            await assert.rejects(client.query(statement), { code: '42501' })
          }
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok', [role])).rows[0].ok, true)
        } finally { await client.end() }
      }
    })
  } finally {
    await Promise.all([fixture.$disconnect(), offline.end(), locker.end(), disconnectControlPools()])
  }
})
