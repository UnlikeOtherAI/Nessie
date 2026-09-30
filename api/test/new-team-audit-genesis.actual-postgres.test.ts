import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import { createAuthControlAdmitter, createTeamScopeAdmitter, disconnectControlPools, disconnectPrismaClient,
  getAuthControl, getPrismaClient, withAdmittedTeamScope, writeAuditEntry, type AdmittedAuthControl,
  type AuthControlAdmission } from '@nessie/db'
import { TeamAuthorityRecordSchema, type TeamAuthorityRecord } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

type Binding = { userId: string; organizationId: string; teamId: string; intentId: string; intentFence: string }
type Intent = { intentId: string; intentFence: string; expiresAt: number }
const hash = (value: string): string => createHash('sha256').update(value).digest('hex')

test('original new-Team audit genesis comes only from an actual fixed AUTH insert', async (t) => {
  const { migrationUrl } = requireIsolatedAuthFixture()
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const offline = new Client(migrationUrl)
  const locker = new Client(migrationUrl)
  await Promise.all([offline.connect(), locker.connect()])
  const prisma = getPrismaClient({ connectionLimit: 3 })
  const exchange = (changes: Partial<AuthControlAdmission> = {}): AuthControlAdmission => ({
    kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.exchange.v1', authorityRef: randomUUID(),
    authorityFence: hash(randomUUID()), externalOrganizationId: `genesis-org-${randomUUID()}`,
    externalTeamId: `genesis-team-${randomUUID()}`, uoaSubject: `genesis-person-${randomUUID()}`,
    uoaTokenVersion: '7', uoaOrganizationRole: 'admin', evidenceDigest: hash(randomUUID()),
    expiresAt: Date.now() + 30_000, ...changes,
  })
  const admit = (original: AuthControlAdmission) => createAuthControlAdmitter({
    verify: async (proof) => { assert.equal(proof, original); return original },
  }).admit(original)
  const bind = async (original: AuthControlAdmission): Promise<Binding> => getAuthControl().bindVerifiedTeam(
    await admit(original), { providerId: 'fixture-genesis-uoa', issuerExpiresAt: new Date(Date.now() + 3600_000).toISOString() },
  ) as Promise<Binding>
  const issue = async (original: AuthControlAdmission): Promise<TeamAuthorityRecord> =>
    TeamAuthorityRecordSchema.parse(await getAuthControl().issueScopedSession(await admit(original), {
      intentId: original.authorityRef, intentFence: original.authorityFence, userAgent: 'original-genesis-fixture',
    }))
  const originalAdmin = (source: TeamAuthorityRecord): AuthControlAdmission => ({
    kind: 'interactive_session', issuerId: 'nessie.session.v1', principalId: source.principalId,
    subjectVersion: source.subjectVersion, organizationId: source.organizationId, teamId: source.teamId,
    authorityRef: source.authorityRef, authorityFence: source.authorityFence,
    externalOrganizationId: source.externalOrganizationId, externalTeamId: source.externalTeamId,
    uoaSubject: source.uoaSubject,
    uoaTokenVersion: source.uoaTokenVersion === null ? null : String(source.uoaTokenVersion),
    uoaOrganizationRole: 'admin',
    evidenceDigest: hash(randomUUID()), expiresAt: Date.now() + 30_000,
  })
  const createIntent = async (source: TeamAuthorityRecord): Promise<Intent> =>
    getAuthControl().beginPurposeCapability(await admit(originalAdmin(source)), {
      purpose: 'prepare_team_creation',
    }) as Promise<Intent>
  const create = async (source: TeamAuthorityRecord, intent: Intent, externalTeamId: string,
    expiresAt = Date.now() + 30_000): Promise<{ id: string }> =>
    getAuthControl().beginPurposeCapability(await admit({ ...originalAdmin(source),
      kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.team-create.v1', externalTeamId, expiresAt,
    }), { purpose: 'bind_created_uoa_team', intentId: intent.intentId, intentFence: intent.intentFence }) as Promise<{ id: string }>
  const receipt = async (teamId: string) => (await offline.query(`SELECT r.*,a.anchor_digest
    FROM security.new_team_audit_receipts r JOIN security.audit_v2_anchors a
      ON a.organization_id=r.organization_id AND a.team_id=r.team_id AND a.chain_version=2 WHERE r.team_id=$1`, [teamId])).rows
  const noGenesis = async (teamId: string) => {
    assert.equal((await offline.query('SELECT count(*)::int AS n FROM security.new_team_audit_receipts WHERE team_id=$1',
      [teamId])).rows[0].n, 0)
    assert.equal((await offline.query('SELECT count(*)::int AS n FROM security.audit_v2_anchors WHERE team_id=$1',
      [teamId])).rows[0].n, 0)
  }
  const run = async <T>(source: TeamAuthorityRecord, body: () => Promise<T>): Promise<T> => {
    const scope = await createTeamScopeAdmitter({
      verify: async (proof) => { assert.equal(proof, source); return source },
    }).admit(source)
    return withAdmittedTeamScope(scope, body)
  }
  const waitForBlocked = async () => {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const row = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
        WHERE NOT l.granted AND a.datname=current_database()
         AND a.query LIKE '%security.auth_begin_purpose_capability(%') AS waiting`)
      if (row.rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('The original creation RPC must overlap the actual held human SID lock.')
  }
  const waitUntil = async (expiry: number) => {
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const clock = await offline.query('SELECT extract(epoch FROM clock_timestamp())*1000 AS now_ms')
      if (Number(clock.rows[0].now_ms) > expiry + 100) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.fail('The original receipt must expire on the actual database clock.')
  }
  let source: TeamAuthorityRecord
  let original: AuthControlAdmission
  let bound: Binding
  try {
    await t.test('a genuine exchange installs one private receipt and domain-bound empty-Team anchor', async () => {
      original = exchange()
      bound = await bind(original)
      source = await issue(original)
      const [row] = await receipt(bound.teamId)
      assert.ok(row && row.consumed_at)
      assert.equal(row.source_mode, 'uoa_exchange')
      assert.equal(row.captured_control.authorityRef, original.authorityRef)
      assert.equal(row.captured_control.authorityFence, original.authorityFence)
      assert.equal(row.organization_id, bound.organizationId)
      assert.equal(row.external_team_id, original.externalTeamId)
      assert.equal((await offline.query(`SELECT $1::text=encode(public.digest(jsonb_build_array(
        'nessie.audit.new-team-genesis.v1',$2::text,$3::uuid,$4::uuid)::text,'sha256'),'hex') AS same`,
      [row.anchor_digest, row.receipt_digest, bound.organizationId, bound.teamId])).rows[0].same, true)
      assert.equal(await fixture.auditLog.count({ where: { owningTeamId: bound.teamId } }), 0)
      assert.equal(await fixture.organizationMember.count({ where: { userId: bound.userId } }), 0)
      assert.equal(await fixture.teamMember.count({ where: { userId: bound.userId } }), 0)
    })
    await t.test('the person can append the first real restricted v2 audit without offline seeding', async () => {
      await run(source, async () => {
        for (const action of ['first', 'second']) await writeAuditEntry(prisma, {
          organizationId: source.organizationId, actorType: 'user', actorId: source.principalId,
          action: `genesis.${action}`, resourceType: 'agent', outcome: 'success', requestId: randomUUID(),
        })
      })
      const rows = await fixture.auditLog.findMany({ where: { owningTeamId: source.teamId }, orderBy: { createdAt: 'asc' } })
      assert.equal(rows.length, 2)
      assert.equal(rows[0]!.prevHash, null)
      assert.equal(rows[1]!.prevHash, rows[0]!.entryHash)
      const [anchor] = await receipt(source.teamId)
      assert.ok(rows.every((row) => row.chainVersion === 2 && row.chainAnchorDigest === anchor.anchor_digest))
    })
    await t.test('parallel repeated exchange binding reuses the Team without another anchor or receipt', async () => {
      const before = (await receipt(bound.teamId))[0]
      const results = await Promise.all([1, 2].map(() => bind({ ...original,
        authorityRef: randomUUID(), authorityFence: hash(randomUUID()), expiresAt: Date.now() + 30_000 })))
      assert.ok(results.every((result) => result.teamId === bound.teamId))
      const rows = await receipt(bound.teamId)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].id, before.id)
      assert.equal(rows[0].anchor_digest, before.anchor_digest)
    })
    await t.test('original admin Team creation installs its new sibling anchor without retargeting the author', async () => {
      const intent = await createIntent(source)
      const target = `genesis-created-${randomUUID()}`
      const created = await create(source, intent, target)
      const [row] = await receipt(created.id)
      assert.equal(row.source_mode, 'uoa_creation')
      assert.equal(row.creation_intent_id, intent.intentId)
      assert.equal(row.creation_intent_fence, intent.intentFence)
      assert.equal(row.captured_control.authorityRef, source.authorityRef)
      assert.equal((await fixture.authSession.findUniqueOrThrow({ where: { id: source.authorityRef } })).selectedTeamId,
        source.teamId)
      assert.equal(await fixture.project.count({ where: { teamId: created.id } }), 0)
      assert.equal(await fixture.auditLog.count({ where: { owningTeamId: created.id } }), 0)
      await assert.rejects(create(source, intent, target), { code: '42501' })
    })
    await t.test('another admitted Team has an independent chain and cannot read the first Team audit', async () => {
      const siblingProof = exchange({ externalOrganizationId: original.externalOrganizationId,
        uoaSubject: original.uoaSubject })
      const sibling = await bind(siblingProof)
      const siblingSource = await issue(siblingProof)
      await run(siblingSource, async () => {
        assert.equal(await prisma.auditLog.count({ where: { owningTeamId: source.teamId } }), 0)
        await writeAuditEntry(prisma, { organizationId: sibling.organizationId, actorType: 'user',
          actorId: sibling.userId, action: 'genesis.sibling', resourceType: 'agent', outcome: 'success', requestId: randomUUID() })
      })
      const row = await fixture.auditLog.findFirstOrThrow({ where: { owningTeamId: sibling.teamId } })
      assert.equal(row.prevHash, null)
      assert.notEqual(row.chainAnchorDigest, (await receipt(source.teamId))[0].anchor_digest)
    })
    await t.test('offline, imported and historical Team conflicts never manufacture empty genesis', async () => {
      const legacyOrg = await fixture.organization.create({ data: { externalOrgId: `genesis-legacy-${randomUUID()}` } })
      const legacy = await fixture.team.create({ data: { organizationId: legacyOrg.id,
        externalOrgId: legacyOrg.externalOrgId,
        externalTeamId: `genesis-legacy-team-${randomUUID()}` } })
      await noGenesis(legacy.id)
      const imported = exchange({ externalOrganizationId: legacyOrg.externalOrgId,
        externalTeamId: legacy.externalTeamId })
      assert.equal((await bind(imported)).teamId, legacy.id)
      await noGenesis(legacy.id)
      const importedSource = await issue(imported)
      await assert.rejects(run(importedSource, () => writeAuditEntry(prisma, {
        organizationId: legacyOrg.id, actorType: 'user', actorId: importedSource.principalId,
        action: 'genesis.legacy', resourceType: 'agent', outcome: 'success', requestId: randomUUID(),
      })))
      await noGenesis(legacy.id)
    })
    await t.test('no-IdP Team creation records only an actual local original administrator intent', async () => {
      await offline.query('SELECT security.install_authentication_mode(true)')
      const org = await fixture.organization.create({ data: { name: 'genesis local' } })
      const user = await fixture.user.create({ data: { email: `genesis-${randomUUID()}@local.invalid` } })
      const team = await fixture.team.create({ data: { organizationId: org.id, name: 'original local' } })
      const sid = randomUUID()
      await fixture.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
      await fixture.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
      await fixture.authSession.create({ data: { id: sid, userId: user.id,
        selectedOrganizationId: org.id, selectedTeamId: team.id } })
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`, [sid, user.id, org.id, team.id, hash(randomUUID())])
      const created = await getAuthControl().beginPurposeCapability(await admit({
        kind: 'interactive_session', issuerId: 'nessie.session.v1', authorityRef: sid, authorityFence: '0',
        principalId: user.id, subjectVersion: '0', organizationId: org.id, teamId: team.id,
        evidenceDigest: hash(randomUUID()), expiresAt: Date.now() + 30_000,
      }), { purpose: 'create_local_team', name: 'new local' }) as { id: string }
      assert.equal((await receipt(created.id))[0].source_mode, 'local_creation')
      await noGenesis(team.id)
    })
    for (const condition of ['receipt expiry', 'original source retirement'] as const) {
      await t.test(`${condition} during a held original SID lock leaves no Team, anchor or receipt`, async () => {
        const proof = exchange()
        await bind(proof)
        const heldSource = await issue(proof)
        const intent = await createIntent(heldSource)
        const target = `genesis-held-${randomUUID()}`
        const expiry = Date.now() + 1900
        await locker.query('BEGIN')
        try {
          await locker.query('SELECT id FROM public.auth_sessions WHERE id=$1 FOR UPDATE', [heldSource.authorityRef])
          const outcome = create(heldSource, intent, target, condition === 'receipt expiry' ? expiry : Date.now() + 30_000)
            .then(() => ({ ok: true, code: '' }), (error: { code?: string }) => ({ ok: false, code: error.code }))
          await waitForBlocked()
          if (condition === 'receipt expiry') await waitUntil(expiry)
          else await locker.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1',
            [heldSource.authorityRef])
          await locker.query('COMMIT')
          assert.deepEqual(await outcome, { ok: false, code: '42501' })
          assert.equal(await fixture.team.count({ where: { externalTeamId: target } }), 0)
          assert.equal((await offline.query(`SELECT count(*)::int AS n FROM security.new_team_audit_receipts
            WHERE external_team_id=$1`, [target])).rows[0].n, 0)
        } finally { await locker.query('ROLLBACK').catch(() => {}) }
      })
    }
    await t.test('an issuer proof expiring after its SQL body cannot commit a Team or anchor', async () => {
      const proof = exchange({ expiresAt: Date.now() + 1700 })
      const query = Client.prototype.query
      let waited = false
      const patched = t.mock.method(Client.prototype, 'query', function (this: Client, ...args: unknown[]) {
        const user = (this as Client & { connectionParameters?: { user?: string } }).connectionParameters?.user
        if (args[0] === 'COMMIT' && user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_auth` && !waited) {
          waited = true
          return waitUntil(proof.expiresAt).then(() => query.apply(this, args as Parameters<typeof query>))
        }
        return query.apply(this, args as Parameters<typeof query>)
      })
      try { await assert.rejects(bind(proof), { code: '42501' }) } finally { patched.mock.restore() }
      assert.equal(waited, true, 'The genuine fixed broker reached its actual COMMIT boundary.')
      assert.equal(await fixture.team.count({ where: { externalTeamId: proof.externalTeamId } }), 0)
      assert.equal((await offline.query(`SELECT count(*)::int AS n FROM security.new_team_audit_receipts
        WHERE external_team_id=$1`, [proof.externalTeamId])).rows[0].n, 0)
    })
    await t.test('receipts remain immutable and no serving/control login can mint, read or replace genesis', async () => {
      const [row] = await receipt(source.teamId)
      await assert.rejects(offline.query('UPDATE security.new_team_audit_receipts SET team_id=$1 WHERE id=$2',
        [randomUUID(), row.id]), { code: '42501' })
      for (const [variable, role] of [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const) {
        const client = new Client(process.env[variable]!)
        await client.connect()
        try {
          for (const sql of ['SELECT * FROM security.new_team_audit_receipts', 'SELECT * FROM security.audit_v2_anchors',
            `SELECT security.auth_install_new_team_audit_anchor('${row.id}'::uuid)`,
            `SELECT security.auth_new_team_audit_source_active('${row.id}'::uuid)`,
            `INSERT INTO security.audit_v2_anchors VALUES('${source.organizationId}','${source.teamId}',2,'${'a'.repeat(64)}')`]) {
            await assert.rejects(client.query(sql), { code: '42501' })
          }
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok', [role])).rows[0].ok, true)
        } finally { await client.end() }
      }
      await assert.rejects(getAuthControl().bindVerifiedTeam({ ...await admit(exchange()) } as AdmittedAuthControl,
        { providerId: 'fixture-genesis-uoa', issuerExpiresAt: new Date(Date.now() + 3600_000).toISOString() }))
    })
  } finally { await Promise.all([fixture.$disconnect(), offline.end(), locker.end(),
    disconnectPrismaClient(), disconnectControlPools()]) }
})
