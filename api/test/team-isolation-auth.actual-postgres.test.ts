import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

import {
  createAuthControlAdmitter, createScopedPgPool, createTeamScopeAdmitter, disconnectControlPools,
  getAuthControl, withAdmittedTeamScope, withScopedPgTransaction, type AuthControlAdmission,
} from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; actual authentication PostgreSQL tests cannot skip.`)
  return value
}

test('fixed authentication protocol and original source authority on restricted PostgreSQL', async (t) => {
  const { migrationUrl } = requireIsolatedAuthFixture()
  const runtimeUrl = required('DATABASE_URL')
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  for (const url of [migrationUrl, runtimeUrl, required('AUTH_CONTROL_DATABASE_URL')]) {
    assert.ok(new URL(url).username.startsWith(prefix))
    assert.match(new URL(url).pathname, /^\/nessie_team_isolation_db_api_[a-z0-9_]+$/)
    assert.equal(new URL(url).pathname, new URL(migrationUrl).pathname)
  }
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const offline = new Client(migrationUrl)
  const control = new Client(required('AUTH_CONTROL_DATABASE_URL'))
  const otherBackend = new Client(required('AUTH_CONTROL_DATABASE_URL'))
  const runtime = new Client(runtimeUrl)
  const pool = createScopedPgPool(runtimeUrl, { max: 1 })
  await Promise.all([offline.connect(), control.connect(), otherBackend.connect(), runtime.connect()])
  const org = await fixture.organization.create({ data: { name: null, externalOrgId: `auth-${randomUUID()}` } })
  const user = await fixture.user.create({ data: { uoaSub: `subject-${randomUUID()}` } })
  const sibling = await fixture.user.create({ data: { uoaSub: `subject-${randomUUID()}` } })
  const [a, b] = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: `team-${name}-${randomUUID()}`,
  } })))
  assert.ok(a && b)
  const session = await fixture.authSession.create({ data: {
    id: randomUUID(), userId: user.id, selectedOrganizationId: org.id, selectedTeamId: a.id,
  } })
  const foreignSession = await fixture.authSession.create({ data: {
    id: randomUUID(), userId: sibling.id, selectedOrganizationId: org.id, selectedTeamId: a.id,
  } })
  const connections = await Promise.all([a, b].map((team) => fixture.commsConnection.create({ data: {
    organizationId: org.id, teamId: team.id, isolationState: 'active', ownerUserId: user.id,
    provider: 'google', externalTenantId: `tenant-${randomUUID()}`, externalUserId: `provider-${randomUUID()}`,
  } })))
  const [source, foreignSource] = connections
  assert.ok(source && foreignSource)
  await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
    subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture',$8,now()+interval '1 hour')`,
  [session.id, user.id, org.id, a.id, org.externalOrgId, a.externalTeamId, user.uoaSub, '3'.repeat(64)])
  const admission = (): AuthControlAdmission => ({
    kind: 'session_probe', issuerId: 'nessie.session.v1', principalId: user.id, subjectVersion: '0',
    organizationId: org.id, teamId: a.id, authorityRef: session.id, authorityFence: '0',
    externalOrganizationId: org.externalOrgId, externalTeamId: a.externalTeamId,
    uoaSubject: user.uoaSub, uoaTokenVersion: '7', evidenceDigest: '4'.repeat(64), expiresAt: Date.now() + 30_000,
  })
  const caps = createAuthControlAdmitter({ verify: async () => admission() })
  const scopes = createTeamScopeAdmitter({ verify: async () => ({
    organizationId: org.id, teamId: a.id, principalKind: 'user', principalId: user.id, subjectVersion: '0',
    authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
    externalOrganizationId: org.externalOrgId, externalTeamId: a.externalTeamId, expiresAt: Date.now() + 30_000,
  }) })
  // Test-only offline access to the protected key lets us exercise adversarial
  // frames on real restricted logins; production has no exported signer.
  const signingKey = Buffer.from((await readFile(required('NESSIE_SCOPE_SIGNING_KEY_FILE'), 'utf8')).trim(), 'hex')
  const signedInput = async (client: Client, input: Record<string, unknown>, changes: Record<number, string> = {}) => {
    const facts = (await client.query(`SELECT current_database() AS db,
      (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
      pg_backend_pid()::text AS pid,pg_current_xact_id()::text AS xid`)).rows[0]
    const digest = (await client.query("SELECT encode(public.digest($1::jsonb::text,'sha256'),'hex') AS digest",
      [JSON.stringify(input)])).rows[0].digest as string
    const now = Date.now()
    const fields = ['1', 'nessie.auth-control.transaction.v1', required('NESSIE_SCOPE_AUDIENCE'), facts.db, facts.oid,
      facts.pid, facts.xid, 'auth_inspect_session', digest, 'session_probe', user.id, '0', org.id, a.id,
      session.id, '0', org.externalOrgId!, a.externalTeamId!, user.uoaSub!, '7', '', 'nessie.session.v1',
      '4'.repeat(64), String(now), String(now + 30_000), randomUUID(), required('NESSIE_SCOPE_SIGNING_KEY_ID')]
    for (const [index, value] of Object.entries(changes)) fields[Number(index)] = value
    const bytes = Buffer.from(JSON.stringify(fields))
    const wire = `${bytes.toString('base64url')}.${createHmac('sha256', signingKey).update(bytes).digest('hex')}`
    return { ...input, _controlAssertion: wire }
  }
  const inspect = (input: Record<string, unknown>) => control.query('SELECT security.auth_inspect_session($1::jsonb) AS value',
    [JSON.stringify(input)])
  try {
    await t.test('all serving classes are restricted and the installed catalogue is closed', async () => {
      for (const role of ['AUTH', 'POLICY', 'DISPATCH', 'DESCRIPTOR']) {
        const client = new Client(required(`${role}_CONTROL_DATABASE_URL`))
        await client.connect()
        try {
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe',
            [`nessie_${role.toLowerCase()}_control`])).rows[0].safe, true)
          for (const sql of ['SELECT id FROM projects', 'SELECT * FROM security.source_authority_grants',
            'SELECT * FROM security.session_authority_bindings', 'SELECT * FROM security.credential_authority_bindings',
            'SELECT key_material FROM security.scope_signing_keys', 'SET ROLE nessie_auth_broker_owner']) {
            await assert.rejects(client.query(sql), { code: '42501' })
          }
        } finally { await client.end() }
      }
      assert.equal((await runtime.query('SELECT security.check_runtime_catalogue() AS safe')).rows[0].safe, true)
    })
    await t.test('genuine fixed RPC returns only the original real team and stable identity metadata', async () => {
      const result = await getAuthControl().inspectSession(await caps.admit('fixture verified issuer'), { sessionId: session.id })
      assert.equal((result as { teamId: string }).teamId, a.id)
      assert.equal((result as { organizationId: string }).organizationId, org.id)
      assert.equal((result as { uoaTokenVersion: number }).uoaTokenVersion, 7)
      for (const name of ['email', 'displayName', 'avatarUrl', 'projects', 'members', 'roles']) assert.equal(name in (result as object), false)
      assert.equal((result as { localOrganizationRole: null }).localOrganizationRole, null)
      await assert.rejects(getAuthControl().inspectSession(await caps.admit('fixture issuer'), {}), { code: '42501' })
      await assert.rejects(getAuthControl().inspectSession(await caps.admit('fixture issuer'), { sessionId: null }),
        { code: '42501' })
    })
    await t.test('one-use nonce cannot be executed twice even in the same transaction', async () => {
      await control.query('BEGIN')
      const input = await signedInput(control, { sessionId: session.id })
      assert.equal((await inspect(input)).rows[0].value.teamId, a.id)
      await assert.rejects(inspect(input), { code: '42501' })
      await control.query('ROLLBACK')
    })
    await t.test('input tampering, purpose substitution and expired attestations refuse', async () => {
      for (const changes of [{}, { 1: 'nessie.dispatch-control.transaction.v1' }, { 7: 'auth_revoke_own_session' },
        { 23: String(Date.now() - 60_000), 24: String(Date.now() - 30_000) }]) {
        await control.query('BEGIN')
        const input = await signedInput(control, { sessionId: session.id }, changes)
        if (Object.keys(changes).length === 0) input.sessionId = foreignSession.id
        await assert.rejects(inspect(input), { code: '42501' })
        await control.query('ROLLBACK')
      }
    })
    await t.test('backend and transaction binding defeats saved GUC or assertion replay', async () => {
      await control.query('BEGIN')
      const input = await signedInput(control, { sessionId: session.id })
      await otherBackend.query('BEGIN')
      await assert.rejects(otherBackend.query('SELECT security.auth_inspect_session($1::jsonb)', [JSON.stringify(input)]),
        { code: '42501' })
      await otherBackend.query('ROLLBACK')
      assert.equal((await inspect(input)).rows[0].value.teamId, a.id)
      await control.query('COMMIT')
      await control.query('BEGIN')
      await control.query("SELECT set_config('nessie.control_assertion',$1,false)", [input._controlAssertion])
      await assert.rejects(inspect(input), { code: '42501' })
      await control.query('ROLLBACK')
    })
    await t.test('control proof cannot become a product-data transaction proof', async () => {
      await control.query('BEGIN')
      const input = await signedInput(control, { sessionId: session.id })
      await runtime.query('BEGIN')
      await runtime.query("SELECT set_config('nessie.scope_assertion',$1,true)", [input._controlAssertion])
      assert.equal((await runtime.query('SELECT security.verified_scope() AS value')).rows[0].value, null)
      assert.equal((await runtime.query('SELECT id FROM projects')).rowCount, 0)
      await runtime.query('ROLLBACK')
      await control.query('ROLLBACK')
    })
    await t.test('original queue source captures atomically under a normal signed team transaction', async () => {
      const scope = await scopes.admit('fixture original session')
      const result = await withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, async (tx) =>
        (await tx.query('SELECT security.capture_queue_source_authority() AS value')).rows[0]?.value))
      assert.equal(result.kind, 'human_session')
      assert.equal(result.authorizerUserId, user.id)
      assert.match(result.fence, /^[0-9a-f]{64}$/)
      const grant = (await offline.query('SELECT * FROM security.source_authority_grants WHERE id=$1', [result.id])).rows[0]
      assert.equal(grant.team_id, a.id)
      assert.equal(grant.uoa_subject, user.uoaSub)
      assert.equal(grant.uoa_token_version, '7')
      assert.equal((await offline.query('SELECT security.source_authority_active($1,$2,$3,$4,$5,$6,$7) AS active',
        [result.id, result.fence, org.id, a.id, 'user', user.id, '0'])).rows[0].active, true)
      assert.equal((await offline.query('SELECT security.source_authority_active($1,$2,$3,$4,$5,$6,$7) AS active',
        [result.id, result.fence, org.id, b.id, 'user', user.id, '0'])).rows[0].active, false)
      await assert.rejects(runtime.query('SELECT security.source_authority_active($1,$2,$3,$4,$5,$6,$7)',
        [result.id, result.fence, org.id, a.id, 'user', user.id, '0']), { code: '42501' })
      await fixture.authSession.update({ where: { id: session.id },
        data: { selectedTeamId: b.id, scopeGeneration: 1n } })
      assert.equal(await getAuthControl().inspectSession(await caps.admit('fixture original'),
        { sessionId: session.id }), null)
      assert.equal((await offline.query('SELECT security.source_authority_active($1,$2,$3,$4,$5,$6,$7) AS active',
        [result.id, result.fence, org.id, a.id, 'user', user.id, '0'])).rows[0].active, false)
      await assert.rejects(withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope,
        (tx) => tx.query('SELECT security.capture_queue_source_authority()'))))
      await fixture.authSession.update({ where: { id: session.id },
        data: { selectedTeamId: a.id, scopeGeneration: 0n } })
    })
    await t.test('child creation and launch capture share one exact frozen source under concurrency', async () => {
      const scope = await scopes.admit('fixture original selected session')
      const parallelPool = createScopedPgPool(runtimeUrl, { max: 2 })
      const read = () => withAdmittedTeamScope(scope, () => withScopedPgTransaction(parallelPool, scope, async (tx) =>
        (await tx.query('SELECT security.capture_queue_source_authority() AS value')).rows[0]?.value))
      try {
        const [first, second] = await Promise.all([read(), read()])
        assert.deepEqual(first, second)
        const actor = { organizationId: org.id, teamId: a.id, isolationState: 'active',
          createdByActorType: 'user', createdByActorId: user.id }
        const template = await fixture.workflowTemplate.create({ data: { ...actor, name: 'Exact source fixture' } })
        const installation = await fixture.workflowInstallation.create({ data: {
          ...actor, workflowTemplateId: template.id, workflowTemplateVersion: 1,
        } })
        const environment = await fixture.executionEnvironmentTemplate.create({ data: {
          ...actor, name: 'Exact source fixture', provider: 'docker', mode: 'container',
        } })
        const workflowId = randomUUID()
        const instanceId = randomUUID()
        await withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, async (tx) => {
          const original = (await tx.query('SELECT security.capture_queue_source_authority() AS value')).rows[0]?.value
          await tx.query(`INSERT INTO workflow_runs(id,installation_id,organization_id,team_id,
            started_by_actor_type,started_by_actor_id,source_authority_ref,source_authority_fence,updated_at)
            VALUES($1,$2,$3,$4,'user',$5,$6,$7,now())`,
          [workflowId, installation.id, org.id, a.id, user.id, original.id, original.fence])
          const launch = (await tx.query('SELECT security.capture_queue_source_authority() AS value')).rows[0]?.value
          assert.deepEqual(launch, original)
          await tx.query(`INSERT INTO execution_environment_instances(id,template_id,organization_id,team_id,
            workflow_run_id,launched_by_actor_type,launched_by_actor_id,source_authority_ref,source_authority_fence,updated_at)
            VALUES($1,$2,$3,$4,$5,'user',$6,$7,$8,now())`,
          [instanceId, environment.id, org.id, a.id, workflowId, user.id, launch.id, launch.fence])
        }))
        const child = (await offline.query('SELECT source_authority_ref,source_authority_fence FROM workflow_runs WHERE id=$1',
          [workflowId])).rows[0]
        assert.equal(child.source_authority_ref, first.id)
        assert.equal(child.source_authority_fence, first.fence)
        await assert.rejects(withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, (tx) =>
          tx.query(`INSERT INTO workflow_runs(id,installation_id,organization_id,team_id,
            started_by_actor_type,started_by_actor_id,source_authority_ref,source_authority_fence,updated_at)
            VALUES($1,$2,$3,$4,'user',$5,$6,$7,now())`,
          [randomUUID(), installation.id, org.id, a.id, user.id, randomUUID(), 'a'.repeat(64)]))), { code: '23514' })
        await assert.rejects(runtime.query('SELECT security.source_snapshot_permitted($1,$2)',
          ['workflow_runs', '{}']), { code: '42501' })
      } finally { await parallelPool.end() }
    })
    const sourceCaps = createAuthControlAdmitter({ verify: async () => ({
      ...admission(), kind: 'interactive_session', uoaOrganizationRole: 'owner',
    }) })
    const capture = async (id: string, generation: string) => getAuthControl().captureSourceAuthority(
      await sourceCaps.admit('fixture fresh original subject'),
      { kind: 'comms_connection', sourceId: id, sourceGeneration: generation },
    ) as Promise<{ id: string; kind: string; fence: string; authorizerUserId: string } | null>
    const sourceActive = async (id: string, fence: string) => (await offline.query(
      'SELECT security.source_authority_active($1,$2,$3,$4,$5,$6,$7) AS active',
      [id, fence, org.id, a.id, 'user', user.id, '0'],
    )).rows[0].active as boolean
    let configured: NonNullable<Awaited<ReturnType<typeof capture>>>
    await t.test('fixed configured capture binds exact original source generation and retries idempotently', async () => {
      const result = await capture(source.id, '1')
      assert.ok(result)
      configured = result
      assert.equal(result.kind, 'comms_connection')
      assert.equal(result.authorizerUserId, user.id)
      assert.deepEqual(await capture(source.id, '1'), result)
      assert.deepEqual(await Promise.all([capture(source.id, '1'), capture(source.id, '1')]), [result, result])
      assert.equal(await sourceActive(result.id, result.fence), true)
      const row = (await offline.query('SELECT * FROM security.source_authority_grants WHERE id=$1', [result.id])).rows[0]
      assert.equal(row.source_ref, source.id)
      assert.equal(row.source_generation, '1')
      assert.equal(row.team_id, a.id)
      assert.equal(row.issuing_authority_ref, session.id)
      assert.equal(row.uoa_token_version, '7')
    })
    await t.test('same human and organization owner cannot capture sibling sources or inject scope metadata', async () => {
      assert.equal(await capture(foreignSource.id, '1'), null)
      assert.equal(await capture(randomUUID(), '1'), null)
      assert.equal(await capture(source.id, '2'), null)
      await assert.rejects(getAuthControl().captureSourceAuthority(await sourceCaps.admit('fixture original'), {
        kind: 'comms_connection', sourceId: source.id, sourceGeneration: '1', teamId: b.id,
      }), { code: '42501' })
      await assert.rejects(runtime.query('SELECT security.configured_source_metadata($1,$2)',
        ['comms_connection', source.id]), { code: '42501' })
      const scope = await scopes.admit('fixture original session')
      await assert.rejects(withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, (tx) =>
        tx.query('UPDATE comms_connections SET source_authority_ref=$1,source_authority_fence=$2 WHERE id=$3',
          [randomUUID(), '8'.repeat(64), source.id]))), { code: '23514' })
    })
    await t.test('configured work keeps its original team across selection change and source reconfiguration', async () => {
      await fixture.authSession.update({ where: { id: session.id },
        data: { selectedTeamId: b.id, scopeGeneration: 1n } })
      assert.equal(await sourceActive(configured.id, configured.fence), true)
      await assert.rejects(capture(source.id, '1'), { code: '42501' })
      await fixture.authSession.update({ where: { id: session.id },
        data: { selectedTeamId: a.id, scopeGeneration: 0n } })
      const scope = await scopes.admit('fixture original selected session')
      await withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, (tx) =>
        tx.query("UPDATE comms_connections SET status='disconnected' WHERE id=$1", [source.id])))
      assert.equal(await sourceActive(configured.id, configured.fence), false)
      assert.equal(await capture(source.id, '2'), null)
      await withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, (tx) =>
        tx.query("UPDATE comms_connections SET status='active' WHERE id=$1", [source.id])))
      assert.equal(await sourceActive(configured.id, configured.fence), false, 'resume cannot revive an old generation')
      const replacement = await capture(source.id, '3')
      assert.ok(replacement)
      assert.notEqual(replacement.id, configured.id)
      assert.equal(await sourceActive(replacement.id, replacement.fence), true)
      await fixture.authSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } })
      assert.equal(await sourceActive(replacement.id, replacement.fence), false)
      await fixture.authSession.update({ where: { id: session.id }, data: { revokedAt: null } })
    })
    await t.test('live directory subject mapping persists only stable references and no UOA profile mirror', async () => {
      const newSubject = `new-subject-${randomUUID()}`
      const cap = await sourceCaps.admit('fixture fresh live roster')
      const input = { purpose: 'live_team_roster', subjects: [user.uoaSub, newSubject] }
      const result = await getAuthControl().resolveDirectorySubjects(cap, input) as {
        subjects: Array<{ userId: string; uoaSubject: string }>
      }
      assert.equal(result.subjects.find((row) => row.uoaSubject === user.uoaSub)?.userId, user.id)
      const created = result.subjects.find((row) => row.uoaSubject === newSubject)
      assert.ok(created)
      assert.equal(created.userId, (await fixture.user.findUniqueOrThrow({ where: { uoaSub: newSubject } })).id)
      const stored = await fixture.user.findUniqueOrThrow({ where: { id: created.userId } })
      for (const key of ['email', 'displayName', 'passwordHash', 'avatarUrl', 'avatarAttachmentId',
        'localAvatarAssetId', 'pronouns', 'preferences'] as const) assert.equal(stored[key], null)
      assert.deepEqual(await getAuthControl().resolveDirectorySubjects(cap, input), result)
      await assert.rejects(control.query('SELECT display_name,email FROM users'), { code: '42501' })
    })
    await t.test('directory purposes cannot adopt a sibling team, a probe, or hosted local-profile fallback', async () => {
      const cap = await sourceCaps.admit('fixture original team')
      await assert.rejects(getAuthControl().resolveDirectorySubjects(cap, {
        purpose: 'live_team_roster', subjects: [user.uoaSub], teamId: b.id,
      }), { code: '42501' })
      await assert.rejects(getAuthControl().resolveDirectorySubjects(await caps.admit('fixture session probe'), {
        purpose: 'live_team_roster', subjects: [user.uoaSub],
      }), { code: '42501' })
      await assert.rejects(getAuthControl().getLocalDirectoryProfile(cap, { purpose: 'current_team_roster' }), { code: '42501' })
      const binding = await getAuthControl().getDirectoryBinding(cap, {}) as Record<string, unknown>
      assert.deepEqual(binding, { organizationId: org.id, teamId: a.id, principalId: user.id,
        externalOrganizationId: org.externalOrgId, externalTeamId: a.externalTeamId, uoaSubject: user.uoaSub })
      await fixture.authSession.update({ where: { id: session.id },
        data: { selectedTeamId: b.id, scopeGeneration: 1n } })
      assert.equal(await getAuthControl().getDirectoryBinding(cap, {}), null)
      await assert.rejects(getAuthControl().resolveDirectorySubjects(cap, {
        purpose: 'live_team_roster', subjects: [user.uoaSub],
      }), { code: '42501' })
      await fixture.authSession.update({ where: { id: session.id },
        data: { selectedTeamId: a.id, scopeGeneration: 0n } })
    })
    await t.test('deliberate local roster and labels remain exact-team even for a shared org owner', async () => {
      const localOrg = await fixture.organization.create({ data: { name: 'Local fixture' } })
      const localUser = await fixture.user.create({ data: { displayName: 'Owner', email: `${randomUUID()}@fixture.test` } })
      const localMember = await fixture.user.create({ data: { displayName: 'Current member' } })
      const otherMember = await fixture.user.create({ data: { displayName: 'Sibling member' } })
      const localTeams = await Promise.all(['Local A', 'Local B'].map((name) => fixture.team.create({
        data: { name, organizationId: localOrg.id },
      })))
      const [localA, localB] = localTeams
      assert.ok(localA && localB)
      await fixture.organizationMember.createMany({ data: [localUser, localMember, otherMember].map((member) => ({
        organizationId: localOrg.id, userId: member.id, role: member.id === localUser.id ? 'owner' : 'member',
      })) })
      await fixture.teamMember.createMany({ data: [
        { teamId: localA.id, userId: localUser.id, role: 'owner' },
        { teamId: localA.id, userId: localMember.id, role: 'viewer' },
        { teamId: localB.id, userId: localUser.id, role: 'owner' },
        { teamId: localB.id, userId: otherMember.id, role: 'member' },
      ] })
      const localSession = await fixture.authSession.create({ data: {
        id: randomUUID(), userId: localUser.id, selectedOrganizationId: localOrg.id, selectedTeamId: localA.id,
      } })
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
        VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`,
      [localSession.id, localUser.id, localOrg.id, localA.id, '9'.repeat(64)])
      await offline.query('SELECT security.install_authentication_mode(true)')
      try {
        const localCaps = createAuthControlAdmitter({ verify: async () => ({
          kind: 'interactive_session', issuerId: 'nessie.session.v1', principalId: localUser.id, subjectVersion: '0',
          organizationId: localOrg.id, teamId: localA.id, authorityRef: localSession.id, authorityFence: '0',
          evidenceDigest: '9'.repeat(64), expiresAt: Date.now() + 30_000,
        }) })
        const cap = await localCaps.admit('fixture deliberate local session')
        assert.deepEqual(await getAuthControl().getLocalDirectoryProfile(cap, { purpose: 'current_team_descriptor' }),
          { name: 'Local A' })
        const result = await getAuthControl().getLocalDirectoryProfile(cap, { purpose: 'current_team_roster' }) as {
          members: Array<{ userId: string; teamRole: string }>
        }
        assert.deepEqual(new Set(result.members.map((row) => row.userId)), new Set([localUser.id, localMember.id]))
        assert.equal(result.members.find((row) => row.userId === localMember.id)?.teamRole, 'viewer')
        await assert.rejects(getAuthControl().getLocalDirectoryProfile(cap, {
          purpose: 'current_team_roster', teamId: localB.id,
        }), { code: '42501' })
        await assert.rejects(getAuthControl().getLocalDirectoryProfile(cap, {}), { code: '42501' })
      } finally { await offline.query('SELECT security.install_authentication_mode(false)') }
    })
    await t.test('directory-first bootstrap creates separate real teams before any product root', async () => {
      const externalOrg = `new-org-${randomUUID()}`
      const subject = `new-user-${randomUUID()}`
      const establish = async (externalTeamId: string) => {
        const cap = await createAuthControlAdmitter({ verify: async () => ({
          kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.exchange.v1',
          authorityRef: randomUUID(), authorityFence: 'a'.repeat(64), externalOrganizationId: externalOrg,
          externalTeamId, uoaSubject: subject, uoaTokenVersion: '11', uoaOrganizationRole: 'owner',
          evidenceDigest: 'b'.repeat(64), expiresAt: Date.now() + 30_000,
        }) }).admit('fixture issuer-verified exchange and fresh UOA access')
        const bound = await getAuthControl().bindVerifiedTeam(cap, {
          providerId: 'fixture-uoa', issuerExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        }) as Record<string, string>
        assert.equal(await fixture.project.count({ where: { organizationId: bound.organizationId } }), 0)
        assert.equal(await fixture.channel.count({ where: { organizationId: bound.organizationId } }), 0)
        assert.equal(await fixture.organizationMember.count({ where: { organizationId: bound.organizationId } }), 0)
        const sessionRecord = await getAuthControl().issueScopedSession(cap, {
          intentId: bound.intentId, intentFence: bound.intentFence, userAgent: 'fixture',
        }) as Record<string, unknown>
        assert.equal(sessionRecord.teamId, bound.teamId)
        assert.equal(sessionRecord.authorityFence, '0')
        assert.equal(sessionRecord.principalId, bound.userId)
        assert.equal(typeof sessionRecord.expiresAt, 'number')
        await assert.rejects(getAuthControl().issueScopedSession(cap, {
          intentId: bound.intentId, intentFence: bound.intentFence, userAgent: 'fixture',
        }), { code: '42501' })
        const stored = await fixture.team.findUniqueOrThrow({ where: { id: bound.teamId } })
        assert.equal(stored.systemManaged, false)
        assert.equal(stored.name, null)
        return bound
      }
      const first = await establish(`new-team-a-${randomUUID()}`)
      const second = await establish(`new-team-b-${randomUUID()}`)
      assert.equal(first.organizationId, second.organizationId)
      assert.equal(first.userId, second.userId)
      assert.notEqual(first.teamId, second.teamId)
    })
    await t.test('bootstrap refuses session probes, tuple injection and a retargeted intent', async () => {
      const cap = await caps.admit('fixture existing session')
      await assert.rejects(getAuthControl().bindVerifiedTeam(cap, {
        providerId: 'fixture', issuerExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      }), { code: '42501' })
      await assert.rejects(getAuthControl().bindVerifiedTeam(cap, {
        providerId: 'fixture', issuerExpiresAt: new Date(Date.now() + 3_600_000).toISOString(), teamId: b.id,
      }), { code: '42501' })
      await assert.rejects(getAuthControl().issueScopedSession(cap, {
        intentId: randomUUID(), intentFence: 'a'.repeat(64), userAgent: '',
      }), { code: '42501' })
    })
    await t.test('normalised session miss and exact own-session revocation disclose no foreign session', async () => {
      const cap = await caps.admit('fixture original')
      await assert.rejects(getAuthControl().inspectSession(cap, { sessionId: foreignSession.id }), { code: '42501' })
      await assert.rejects(getAuthControl().revokeOwnSession(cap, { sessionId: foreignSession.id }), { code: '42501' })
      assert.equal((await fixture.authSession.findUniqueOrThrow({ where: { id: foreignSession.id } })).revokedAt, null)
      assert.deepEqual(await getAuthControl().revokeOwnSession(cap, { sessionId: session.id }), { revoked: true })
      assert.equal(await getAuthControl().inspectSession(await caps.admit('fixture original'),
        { sessionId: session.id }), null)
    })
    await t.test('job receipt probe denies extra owner tuples and absence of a current dispatch receipt', async () => {
      const nonce = '5'.repeat(64)
      const { createHash } = await import('node:crypto')
      const probe = await createAuthControlAdmitter({ verify: async () => ({
        kind: 'credential_bearer', issuerId: 'dispatch', evidenceDigest: createHash('sha256').update(nonce).digest('hex'),
        expiresAt: Date.now() + 30_000,
      }) }).admit('fixture current worker receipt')
      const proof = { kind: 'job', receiptId: randomUUID(), fence: '6'.repeat(64), nonce,
        workerBootId: randomUUID(), workerBootToken: '7'.repeat(64) }
      await assert.rejects(getAuthControl().resolveJobAuthority(probe, proof), { code: '42501' })
      await assert.rejects(getAuthControl().resolveJobAuthority(probe, { ...proof, teamId: a.id }), { code: '42501' })
    })
    await t.test('fixed mechanical predicates require a genuine original target and cannot be called by serving logins', async () => {
      const sql = 'SELECT security.api_mechanical_row_permitted($1,$2,$3,$4) AS allowed'
      const values = ['{}', 'agent_cards', 'update', '{}']
      assert.equal((await offline.query(sql, values)).rows[0].allowed, false)
      for (const client of [runtime, control]) await assert.rejects(client.query(sql, values), { code: '42501' })
    })
  } finally {
    await disconnectControlPools()
    await pool.end()
    await Promise.all([control.end(), otherBackend.end(), runtime.end(), offline.end(), fixture.$disconnect()])
  }
})
