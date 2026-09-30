import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import { tenantModels } from '../src/tenant-models.js'

import {
  createScopedPgPool, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  TeamScopeError, withAdmittedTeamScope, withScopedPgTransaction, withoutAdmittedTeamScope,
  currentAdmittedTeamScope, refreshAdmittedTeamScope, withRefreshedTeamScope,
  createAuthControlAdmitter, getAuthControl, getOrgPolicy, getDescriptors,
  type AdmittedAuthControl,
  type AdmittedTeamScope, type TeamScopeAdmission,
  verifyAuditChain, writeAuditEntry,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} is required; this actual PostgreSQL suite cannot skip.`)
  return value
}

test('actual restricted PostgreSQL transaction proof and serving boundaries', async (t) => {
  const runtimeUrl = required('DATABASE_URL')
  const migrationUrl = required('MIGRATION_DATABASE_URL')
  const rolePrefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(new URL(runtimeUrl).username.startsWith(rolePrefix))
  assert.ok(new URL(migrationUrl).username.startsWith(rolePrefix))
  assert.match(new URL(runtimeUrl).pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(new URL(runtimeUrl).pathname, new URL(migrationUrl).pathname)
  // Privileged fixture writes are confined to the dedicated, explicitly provisioned database.
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Isolation fixture ${randomUUID()}` } })
  const human = await fixture.user.create({ data: { email: `${randomUUID()}@isolation.invalid`, displayName: 'Local fixture' } })
  const [a, b] = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  assert.ok(a && b)
  await fixture.$executeRaw`INSERT INTO security.audit_v2_anchors(organization_id,team_id,chain_version,anchor_digest)
    VALUES(${org.id}::uuid,${a.id}::uuid,2,encode(public.digest(${randomUUID()},'sha256'),'hex')),
      (${org.id}::uuid,${b.id}::uuid,2,encode(public.digest(${randomUUID()},'sha256'),'hex'))`
  const [sa, sb] = await Promise.all([a, b].map((team) => fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })))
  assert.ok(sa && sb)
  for (const [session, team] of [[sa, a], [sb, b]]) {
    await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
      (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
      VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
    session!.id, human.id, org.id, team!.id, 'a'.repeat(64))
  }
  const [pa, pb] = await Promise.all([a, b].map((team) => fixture.project.create({ data: {
    name: `Own project ${team.name}`, organizationId: org.id, teamId: team.id, isolationState: 'active',
  } })))
  assert.ok(pa && pb)
  const sealed = await fixture.project.create({ data: { name: 'Ambiguous historical row', organizationId: org.id, teamId: a.id } })
  const admitter = createTeamScopeAdmitter({
    verify: async (proof): Promise<TeamScopeAdmission> => {
      assert.ok(proof === 'A' || proof === 'B')
      const team = proof === 'A' ? a : b
      const session = proof === 'A' ? sa : sb
      return { organizationId: org.id, teamId: team.id, principalKind: 'user', principalId: human.id,
        subjectVersion: '0', authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
        externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
    },
  })
  const db = getPrismaClient({ connectionLimit: 1, log: [] })
  const native = createScopedPgPool(runtimeUrl, { max: 1 })
  const direct = new Client(runtimeUrl)
  await direct.connect()
  try {
    await db.$connect()
    await t.test('role flags, FORCE coverage and catalogue are real', async () => {
      const roles = await direct.query('SELECT rolsuper,rolbypassrls,rolcreaterole FROM pg_roles WHERE rolname=current_user')
      assert.deepEqual(roles.rows[0], { rolsuper: false, rolbypassrls: false, rolcreaterole: false })
      const tables = await direct.query(`SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind='r' AND c.relname<>'_prisma_migrations' AND c.relrowsecurity AND c.relforcerowsecurity`)
      assert.equal(tables.rows[0].count, Object.keys(tenantModels).length)
      assert.equal((await direct.query('SELECT security.check_runtime_catalogue() AS safe')).rows[0].safe, true)
      assert.equal((await direct.query('SELECT id FROM public.projects')).rowCount, 0)
      await assert.rejects(direct.query('SELECT key_material FROM security.scope_signing_keys'), { code: '42501' })
      await assert.rejects(direct.query('SET ROLE nessie_data_owner'), { code: '42501' })
      await assert.rejects(direct.query('SELECT security.scope_authority_active($1::jsonb)', ['[]']), { code: '42501' })
      await assert.rejects(direct.query('SELECT security.verified_team_frame()'), { code: '42501' })
      await assert.rejects(direct.query('SELECT * FROM public.users'), { code: '42501' })
    })
    await t.test('control classes pass the same catalogue and cannot directly read team tables', async () => {
      for (const role of ['AUTH', 'POLICY', 'DISPATCH', 'DESCRIPTOR']) {
        const control = new Client(required(`${role}_CONTROL_DATABASE_URL`))
        await control.connect()
        try {
          assert.equal((await control.query('SELECT security.check_closed_catalogue($1) AS safe',
            [`nessie_${role.toLowerCase()}_control`])).rows[0].safe, true)
          await assert.rejects(control.query('SELECT id FROM projects'), { code: '42501' })
          await assert.rejects(control.query('SELECT key_material FROM security.scope_signing_keys'), { code: '42501' })
        } finally { await control.end() }
      }
      for (const handle of [getAuthControl(), getOrgPolicy(), getDescriptors()]) {
        assert.equal(Object.isFrozen(handle), true)
        assert.equal('query' in handle || 'connect' in handle || 'sign' in handle, false)
      }
      await assert.rejects(getAuthControl().inspectSession({} as AdmittedAuthControl, {}), TeamScopeError)
      const cap = await createAuthControlAdmitter({ verify: async () => ({
        kind: 'local_install', issuerId: 'local', evidenceDigest: '0'.repeat(64), expiresAt: Date.now() + 30_000,
      }) }).admit('trusted fixture')
      assert.equal(Object.isFrozen(cap), true)
      await assert.rejects(getAuthControl().bootstrapLocalInstall(cap, { _controlAssertion: 'caller assertion' }))
      const policy = { kind: 'policy_source' as const, principalId: human.id, subjectVersion: '0', organizationId: org.id,
        authorityRef: randomUUID(), authorityFence: 'f'.repeat(64), issuerId: 'nessie.org-policy.relay.v1',
        evidenceDigest: 'f'.repeat(64), uoaOrganizationRole: 'owner', expiresAt: Date.now() + 30_000 }
      assert.equal((await createAuthControlAdmitter({ verify: async () => policy }).admit('fixed local policy relay')).teamId, null)
      for (const change of [{ teamId: a.id }, { externalTeamId: 'foreign' }, { uoaOrganizationRole: 'member' },
        { externalOrganizationId: 'external-org' }]) {
        await assert.rejects(createAuthControlAdmitter({ verify: async () => ({ ...policy, ...change }) }).admit('wrong policy relay'), TeamScopeError)
      }
    })
    await t.test('an unregistered callable function in another schema refuses fresh serving startup', async () => {
      const schema = `nti_probe_${randomUUID().replaceAll('-', '')}`
      const fresh = createScopedPgPool(runtimeUrl, { max: 1 })
      try {
        await fixture.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`)
        await fixture.$executeRawUnsafe(`CREATE FUNCTION "${schema}".probe() RETURNS int LANGUAGE sql AS 'SELECT 1'`)
        assert.equal((await direct.query('SELECT security.check_runtime_catalogue() AS safe')).rows[0].safe, false)
        const scope = await admitter.admit('A')
        await assert.rejects(withAdmittedTeamScope(scope, () => fresh.query('SELECT 1')))
      } finally {
        await fixture.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`)
        await fresh.end()
      }
      assert.equal((await direct.query('SELECT security.check_runtime_catalogue() AS safe')).rows[0].safe, true)
    })
    await t.test('index, default and column-only privilege drift refuse the closed catalogue', async () => {
      const index = `nti_index_${randomUUID().replaceAll('-', '')}`
      const probes = [
        [`CREATE INDEX "${index}" ON projects(name)`, `DROP INDEX "${index}"`],
        ["ALTER TABLE projects ALTER COLUMN name SET DEFAULT 'unexpected'", 'ALTER TABLE projects ALTER COLUMN name DROP DEFAULT'],
        ['GRANT SELECT(email) ON users TO nessie_runtime', 'REVOKE SELECT(email) ON users FROM nessie_runtime'],
      ]
      for (const [change, restore] of probes) {
        try {
          await fixture.$executeRawUnsafe(change!)
          assert.equal((await direct.query('SELECT security.check_runtime_catalogue() AS safe')).rows[0].safe, false)
        } finally { await fixture.$executeRawUnsafe(restore!) }
        assert.equal((await direct.query('SELECT security.check_runtime_catalogue() AS safe')).rows[0].safe, true)
      }
    })
    await t.test('missing or forged JavaScript/SQL context cannot authorize content', async () => {
      assert.throws(() => db.project.findMany(), TeamScopeError)
      await assert.rejects(native.query('SELECT id FROM projects'), TeamScopeError)
      assert.throws(() => withAdmittedTeamScope({} as AdmittedTeamScope, () => undefined), TeamScopeError)
      await direct.query("SELECT set_config('nessie.team_id',$1,false),set_config('nessie.organization_id',$2,false)", [a.id, org.id])
      assert.equal((await direct.query('SELECT id FROM projects')).rowCount, 0)
      await direct.query("SET row_security=off")
      await assert.rejects(direct.query('SELECT id FROM projects'), { code: '42501' })
      await direct.query('RESET row_security')
    })
    await t.test('job and sweep assertions cannot use a missing fixed source authority helper', async () => {
      const ordinary = await admitter.admit('A')
      for (const authorityKind of ['job_claim', 'sweep_claim'] as const) {
        const claimed = await createTeamScopeAdmitter({ verify: async () => ({ ...ordinary,
          authorityKind, authorityRef: randomUUID(), authorityFence: 'a'.repeat(64), expiresAt: Date.now() + 30_000,
        }) }).admit('unproven receipt')
        await assert.rejects(withAdmittedTeamScope(claimed, () => native.query('SELECT id FROM projects')))
      }
    })
    await t.test('positive own-team lazy delegates and raw results; siblings and sealed rows are absent', async () => {
      const scope = await admitter.admit('A')
      await withAdmittedTeamScope(scope, async () => {
        const lazy = db.project.findMany({ where: { organizationId: org.id }, select: { id: true } })
        assert.deepEqual(await lazy, [{ id: pa.id }])
        assert.equal(await db.project.findUnique({ where: { id: pb.id } }), null)
        assert.equal(await db.project.findUnique({ where: { id: sealed.id } }), null)
        const raw = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.projects WHERE organization_id=${org.id}::uuid`
        assert.deepEqual(raw, [{ id: pa.id }])
        const created = await db.project.create({ data: { name: 'Derived canonical owner', organizationId: org.id } })
        assert.equal(created.teamId, a.id)
        assert.equal(created.isolationState, 'active')
        assert.throws(() => db.project.create({ data: { name: 'Wrong explicit owner', organizationId: org.id, teamId: b.id } }), TeamScopeError)
        await assert.rejects(db.$executeRawUnsafe('UPDATE projects SET team_id=$1::uuid WHERE id=$2::uuid', b.id, pa.id))
      })
    })
    await t.test('same-scope nested callbacks use one pinned transaction; stronger isolation and batch are refused', async () => {
      const scope = await admitter.admit('A')
      await withAdmittedTeamScope(scope, async () => {
        await db.$transaction(async (tx) => {
          const first = await tx.$queryRaw<Array<{ xid: string }>>`SELECT pg_current_xact_id()::text AS xid`
          await db.$transaction(async (nested) => {
            const second = await nested.$queryRaw<Array<{ xid: string }>>`SELECT pg_current_xact_id()::text AS xid`
            assert.equal(first[0]?.xid, second[0]?.xid)
            assert.equal((await nested.project.findUnique({ where: { id: pa.id } }))?.id, pa.id)
          })
          const other = await admitter.admit('B')
          assert.throws(() => withAdmittedTeamScope(other, () => tx.project.findMany()), TeamScopeError)
        })
        await assert.rejects(db.$transaction(async () => undefined, {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }), TeamScopeError)
        await assert.rejects(db.$transaction([db.project.findMany()]), TeamScopeError)
        assert.throws(() => db.$extends({}), TeamScopeError)
      })
    })
    await t.test('pool1 native positive results preserve values/config/array/callback overloads', async () => {
      const scope = await admitter.admit('A')
      await withAdmittedTeamScope(scope, async () => {
        const result = await native.query('SELECT id FROM projects WHERE id=$1::uuid', [pa.id])
        assert.deepEqual(result.rows, [{ id: pa.id }])
        const array = await native.query({ text: 'SELECT id FROM projects WHERE id=$1::uuid', values: [pa.id], rowMode: 'array' })
        assert.deepEqual(array.rows, [[pa.id]])
        const callback = await new Promise((resolve, reject) => {
          native.query('SELECT id FROM projects WHERE id=$1::uuid', [pa.id], (error, value) => error ? reject(error) : resolve(value.rows))
        })
        assert.deepEqual(callback, [{ id: pa.id }])
        assert.throws(() => native.connect(), TeamScopeError)
        await withScopedPgTransaction(native, scope, async (tx) => {
          const first = (await tx.query('SELECT pg_current_xact_id()::text AS xid')).rows[0].xid
          await withScopedPgTransaction(native, scope, async (nested) => {
            assert.equal((await nested.query('SELECT pg_current_xact_id()::text AS xid')).rows[0].xid, first)
          })
        })
      })
    })
    await t.test('saved A proof cannot replay via session-level GUC in later B or another backend', async () => {
      const scopeA = await admitter.admit('A')
      const saved = await withAdmittedTeamScope(scopeA, () => withScopedPgTransaction(native, scopeA, async (tx) => {
        const proof = (await tx.query("SELECT current_setting('nessie.scope_assertion') AS assertion")).rows[0].assertion as string
        await tx.query("SELECT set_config('nessie.scope_assertion',$1,false)", [proof])
        return proof
      }))
      const scopeB = await admitter.admit('B')
      await assert.rejects(withAdmittedTeamScope(scopeB, () => withScopedPgTransaction(native, scopeB, async (tx) => {
        assert.equal((await tx.query('SELECT id FROM projects WHERE id=$1::uuid', [pb.id])).rowCount, 1)
        await tx.query("SELECT set_config('nessie.scope_assertion',$1,true)", [saved])
        assert.equal((await tx.query('SELECT id FROM projects')).rowCount, 0)
        assert.equal((await tx.query('UPDATE projects SET name=$1 WHERE id=$2::uuid', ['replay', pa.id])).rowCount, 0)
      })), { code: '42501' })
      await direct.query("SELECT set_config('nessie.scope_assertion',$1,false)", [saved])
      assert.equal((await direct.query('SELECT id FROM projects')).rowCount, 0)
    })
    await t.test('committed session switch is seen by the next statement in the original READ COMMITTED transaction', async () => {
      const scope = await admitter.admit('A')
      try {
        await assert.rejects(withAdmittedTeamScope(scope, () => withScopedPgTransaction(native, scope, async (tx) => {
          assert.equal((await tx.query('SELECT id FROM projects WHERE id=$1::uuid', [pa.id])).rowCount, 1)
          await fixture.authSession.update({ where: { id: sa.id }, data: {
            selectedTeamId: b.id, scopeGeneration: { increment: 1 } } })
          assert.equal((await tx.query('SELECT id FROM projects')).rowCount, 0)
        })), { code: '42501' })
      } finally {
        await fixture.authSession.update({ where: { id: sa.id }, data: { selectedTeamId: a.id, scopeGeneration: 0 } })
      }
    })
    await t.test('native pinned callbacks cannot use a different, missing or ended admission', async () => {
      const scopeA = await admitter.admit('A')
      const scopeB = await admitter.admit('B')
      await withAdmittedTeamScope(scopeB, async () => {
        await assert.rejects(withScopedPgTransaction(native, scopeA, async () => undefined), TeamScopeError)
      })
      let escaped: (() => unknown) | undefined
      await withAdmittedTeamScope(scopeA, () => withScopedPgTransaction(native, scopeA, async (tx) => {
        assert.equal((await tx.query('SELECT id FROM projects WHERE id=$1::uuid', [pa.id])).rowCount, 1)
        assert.throws(() => withoutAdmittedTeamScope(() => tx.query('SELECT 1')), TeamScopeError)
        assert.throws(() => withoutAdmittedTeamScope(() => withAdmittedTeamScope(scopeB, () => tx.query('SELECT 1'))), TeamScopeError)
        escaped = () => tx.query('SELECT 1')
      }))
      await withAdmittedTeamScope(scopeA, async () => assert.throws(() => escaped?.(), TeamScopeError))
    })
    await t.test('expired admissions roll back outer Prisma and native callbacks before commit', async () => {
      for (const kind of ['prisma', 'native']) {
        const ordinary = await admitter.admit('A')
        const short = await createTeamScopeAdmitter({ verify: async () => ({ ...ordinary, expiresAt: Date.now() + 800 }) }).admit('short')
        const id = randomUUID()
        await assert.rejects(withAdmittedTeamScope(short, async () => {
          if (kind === 'prisma') {
            await db.$transaction(async (tx) => {
              await tx.project.create({ data: { id, name: 'Must roll back', organizationId: org.id } })
              await tx.$queryRawUnsafe('SELECT pg_sleep(1)')
            })
          } else {
            await withScopedPgTransaction(native, short, async (tx) => {
              await tx.query('INSERT INTO projects(id,name,organization_id,updated_at) VALUES($1::uuid,$2,$3::uuid,now())', [id, 'Must roll back', org.id])
              await tx.query('SELECT pg_sleep(1)')
            })
          }
        }), (error) => error instanceof TeamScopeError
          || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2010'))
        assert.equal(await fixture.project.findUnique({ where: { id } }), null)
      }
    })
    await t.test('refresh verifies the original capability outside ALS and preserves every fixed field', async () => {
      const ordinary = await admitter.admit('A')
      let calls = 0
      let altered: Partial<TeamScopeAdmission> = {}
      const proof = Object.freeze({ original: randomUUID() })
      const renewal = createTeamScopeAdmitter({ verify: async (received) => {
        assert.equal(received, proof)
        assert.equal(currentAdmittedTeamScope(), undefined)
        calls += 1
        return { ...ordinary, ...altered, expiresAt: Date.now() + 30_000 }
      } })
      const original = await renewal.admit(proof)
      await withAdmittedTeamScope(original, () => withRefreshedTeamScope(original, async (fresh) => {
        assert.notEqual(fresh, original)
        assert.equal(currentAdmittedTeamScope(), fresh)
        assert.equal((await db.project.findUnique({ where: { id: pa.id } }))?.id, pa.id)
        await db.$transaction(async () => {
          await assert.rejects(refreshAdmittedTeamScope(fresh), TeamScopeError)
        })
        await withScopedPgTransaction(native, fresh, async () => {
          await assert.rejects(refreshAdmittedTeamScope(fresh), TeamScopeError)
        })
      }))
      assert.equal(calls, 2)
      for (const change of [{ teamId: b.id }, { authorityFence: '1' }, { principalId: randomUUID() }, { subjectVersion: '1' }]) {
        altered = change
        await assert.rejects(refreshAdmittedTeamScope(original), TeamScopeError)
      }
      let shortCalls = 0
      const short = await createTeamScopeAdmitter({ verify: async () => ({ ...ordinary,
        expiresAt: Date.now() + (++shortCalls === 1 ? 2 : 30_000) }) }).admit(proof)
      await new Promise((resolve) => setTimeout(resolve, 5))
      const renewed = await refreshAdmittedTeamScope(short)
      assert.ok(renewed.expiresAt > Date.now())
    })
    await t.test('concurrent A/B requests on pool1 never share tuple or callback state', async () => {
      await Promise.all(Array.from({ length: 12 }, async (_, i) => {
        const target = i % 2 === 0 ? 'A' : 'B'
        const scope = await admitter.admit(target)
        const own = target === 'A' ? pa : pb
        const sibling = target === 'A' ? pb : pa
        await withAdmittedTeamScope(scope, async () => {
          assert.equal((await db.project.findUnique({ where: { id: own.id } }))?.id, own.id)
          assert.equal(await db.project.findUnique({ where: { id: sibling.id } }), null)
          const nativeRows = await native.query('SELECT id FROM projects WHERE id=ANY($1::uuid[])', [[own.id, sibling.id]])
          assert.deepEqual(nativeRows.rows, [{ id: own.id }])
        })
      }))
    })
    await t.test('the same idempotency key independently inserts A and B events and jobs', async () => {
      const key = randomUUID()
      for (const name of ['A', 'B'] as const) {
        const scope = await admitter.admit(name)
        await withAdmittedTeamScope(scope, async () => {
          const channel = await db.channel.create({ data: { label: `Idempotency ${name}`, slug: `proof-${randomUUID()}`,
            organizationId: org.id,
            teamId: scope.teamId, projectId: name === 'A' ? pa.id : pb.id } })
          const thread = await db.thread.create({ data: { channelId: channel.id } })
          const call = await db.call.create({ data: { channelId: channel.id, startedById: human.id } })
          await db.callInvite.create({ data: { callId: call.id, userId: human.id } })
          await withScopedPgTransaction(native, scope, async (tx) => {
            const source = (await tx.query('SELECT security.capture_queue_source_authority() AS source')).rows[0].source
            const sql = `INSERT INTO queue_jobs(organization_id,team_id,idempotency_key,topic,payload,
              source_authority_kind,source_authority_ref,source_authority_fence,authorizer_user_id)
              VALUES($1::uuid,$2::uuid,$3,'call.ring-cancel',$4::jsonb,$5,$6::uuid,$7,$8::uuid)
              ON CONFLICT(organization_id,team_id,topic,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id`
            const values = [org.id, scope.teamId, key, JSON.stringify({ callId: call.id, userId: human.id }),
              source.kind, source.id, source.fence, source.authorizerUserId]
            assert.equal((await tx.query(sql, values)).rowCount, 1)
            assert.equal((await tx.query(sql, values)).rowCount, 0)
          })
          for (const [table, insert, tuple, conflict] of [
            ['realtime_events', 'event_type,payload', "'proof','{}'::jsonb", 'organization_id,team_id,idempotency_key'],
            ['thread_stream_events', 'thread_id,event_name,data', '$4::uuid,\'proof\',\'{}\'::jsonb',
              'organization_id,team_id,idempotency_key'],
          ] as const) {
            const values = table === 'thread_stream_events' ? [org.id, scope.teamId, key, thread.id] : [org.id, scope.teamId, key]
            const sql = `INSERT INTO ${table}(organization_id,team_id,idempotency_key,${insert})
              VALUES($1::uuid,$2::uuid,$3,${tuple}) ON CONFLICT(${conflict})
              WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id`
            assert.equal((await native.query(sql, values)).rowCount, 1)
            assert.equal((await native.query(sql, values)).rowCount, 0)
          }
        })
      }
    })
    await t.test('configured source generations track configuration rather than scheduler bookkeeping', async () => {
      const scope = await admitter.admit('A')
      await withAdmittedTeamScope(scope, async () => {
        const agent = await db.agent.create({ data: { name: 'Source authority fixture', organizationId: org.id,
          teamId: a.id, projectId: pa.id } })
        const trigger = await db.agentTrigger.create({ data: { agentId: agent.id, type: 'scheduled', config: {} } })
        assert.equal(trigger.sourceAuthorityGeneration, 1n)
        const bookkeeping = await db.agentTrigger.update({ where: { id: trigger.id }, data: {
          lastFiredAt: new Date(), nextRunAt: new Date(Date.now() + 60_000),
        } })
        assert.equal(bookkeeping.sourceAuthorityGeneration, 1n)
        const configured = await db.agentTrigger.update({ where: { id: trigger.id }, data: { config: { version: 2 } } })
        assert.equal(configured.sourceAuthorityGeneration, 2n)
        const paused = await db.agentTrigger.update({ where: { id: trigger.id }, data: { status: 'paused' } })
        assert.equal(paused.sourceAuthorityGeneration, 3n)
        await assert.rejects(db.agentTrigger.update({ where: { id: trigger.id }, data: {
          sourceAuthorityGeneration: 99n } }))
        const forgedRef = randomUUID()
        const forgedFence = 'a'.repeat(64)
        await assert.rejects(db.agentTrigger.update({ where: { id: trigger.id }, data: {
          sourceAuthorityRef: forgedRef, sourceAuthorityFence: forgedFence,
        } }))
        await assert.rejects(native.query(`UPDATE agent_triggers SET source_authority_ref=$1::uuid,
          source_authority_fence=$2 WHERE id=$3::uuid`, [forgedRef, forgedFence, trigger.id]), { code: '23514' })
        await assert.rejects(db.agentTrigger.create({ data: { agentId: agent.id, type: 'scheduled', config: {},
          sourceAuthorityRef: forgedRef, sourceAuthorityFence: forgedFence } }))
        const unchanged = await db.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
        assert.equal(unchanged.sourceAuthorityRef, null)
        assert.equal(unchanged.sourceAuthorityFence, null)
        assert.equal(unchanged.sourceAuthorityGeneration, 3n)
      })
    })
    await t.test('identical push endpoints and notification keys stay independent across teams', async () => {
      const notification = randomUUID()
      const endpoint = randomUUID()
      for (const name of ['A', 'B'] as const) {
        const scope = await admitter.admit(name)
        await withAdmittedTeamScope(scope, async () => {
          const sql = `INSERT INTO push_send_claims(id,organization_id,team_id,notification_key,endpoint_key,provider)
            VALUES(gen_random_uuid(),$1::uuid,$2::uuid,$3,$4,'fcm')
            ON CONFLICT(organization_id,team_id,notification_key,endpoint_key) DO NOTHING RETURNING id`
          assert.equal((await native.query(sql, [org.id, scope.teamId, notification, endpoint])).rowCount, 1)
          assert.equal((await native.query(sql, [org.id, scope.teamId, notification, endpoint])).rowCount, 0)
        })
      }
    })
    await t.test('mixed references fail and own cascades preserve sealed historical dependents', async () => {
      const scope = await admitter.admit('A')
      await withAdmittedTeamScope(scope, async () => {
        await assert.rejects(db.channel.create({ data: { label: 'Mixed project', slug: randomUUID(),
          organizationId: org.id, teamId: a.id, projectId: pb.id } }), { code: 'P2004' })
        const channel = await db.channel.create({ data: { label: 'Protected history', slug: randomUUID(),
          organizationId: org.id, teamId: a.id, projectId: pa.id } })
        const active = await db.thread.create({ data: { channelId: channel.id } })
        const historical = await fixture.thread.create({ data: { channelId: channel.id } })
        await assert.rejects(db.channel.delete({ where: { id: channel.id } }), {
          message: 'The scoped database operation was refused.',
        })
        assert.equal((await db.thread.findUnique({ where: { id: active.id } }))?.id, active.id)
        assert.equal((await fixture.thread.findUnique({ where: { id: historical.id } }))?.id, historical.id)
        await fixture.thread.delete({ where: { id: historical.id } })
        await db.channel.delete({ where: { id: channel.id } })
        assert.equal(await db.thread.findUnique({ where: { id: active.id } }), null)
      })
    })
    await t.test('undeclared scalar and closed union references reject sibling and forged raw writes', async () => {
      const siblingAgent = await fixture.agent.create({ data: { name: 'Sibling scalar target', organizationId: org.id,
        teamId: b.id, projectId: pb.id, isolationState: 'active' } })
      const scope = await admitter.admit('A')
      await withAdmittedTeamScope(scope, async () => {
        const thought = await db.thought.create({ data: { content: 'Exact team memory', contentHash: randomUUID(),
          organizationId: org.id, ownerType: 'user', ownerId: human.id, audienceType: 'team', audienceId: a.id,
          projectId: pa.id, visibility: 'team' } })
        assert.equal(thought.teamId, a.id)
        await assert.rejects(db.thought.update({ where: { id: thought.id }, data: {
          privateToAgentId: siblingAgent.id } }))
        await assert.rejects(native.query('UPDATE thoughts SET project_id=$1::uuid WHERE id=$2::uuid', [pb.id, thought.id]), { code: '42501' })
        await assert.rejects(native.query('UPDATE thoughts SET audience_id=$1::uuid WHERE id=$2::uuid', [b.id, thought.id]), { code: '23514' })
        await assert.rejects(native.query('UPDATE thoughts SET owner_id=$1 WHERE id=$2::uuid', [randomUUID(), thought.id]), { code: '23514' })
        assert.equal((await db.thought.findUnique({ where: { id: thought.id } }))?.projectId, pa.id)
        await assert.rejects(direct.query('SELECT security.valid_thoughts_references($1::jsonb)', ['{}']), { code: '42501' })
        await assert.rejects(direct.query('SET ROLE nessie_reference_guard_owner'), { code: '42501' })
      })
    })
    await t.test('v2 A/B audit appends and verification use independent anchored chains', async () => {
      await Promise.all(Array.from({ length: 4 }, async (_, i) => {
        const scope = await admitter.admit(i % 2 === 0 ? 'A' : 'B')
        await withAdmittedTeamScope(scope, () => writeAuditEntry(db, {
          organizationId: org.id, actorType: 'user', actorId: human.id, action: 'isolation.proof',
          resourceType: 'project', resourceId: i % 2 === 0 ? pa.id : pb.id, outcome: 'success', requestId: randomUUID(),
        }))
      }))
      for (const name of ['A', 'B'] as const) {
        const scope = await admitter.admit(name)
        await withAdmittedTeamScope(scope, async () => {
          const verification = await verifyAuditChain(db, org.id)
          assert.equal(verification.valid, true)
          assert.equal(verification.checkedCount, 2)
          assert.equal(verification.teamId, name === 'A' ? a.id : b.id)
          assert.equal(verification.legacyIndividualHashes?.checkedCount, 0)
          assert.equal(verification.unchainedCount, 0)
          const rows = await db.auditLog.findMany({ where: { organizationId: org.id } })
          assert.equal(rows.length, 2)
          assert.ok(rows.every((row) => row.chainVersion === 2 && row.teamId === scope.teamId))
          await assert.rejects(db.$executeRawUnsafe('DELETE FROM audit_logs WHERE organization_id=$1::uuid', org.id))
        })
      }
    })
  } finally {
    await direct.end()
    await native.end()
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
