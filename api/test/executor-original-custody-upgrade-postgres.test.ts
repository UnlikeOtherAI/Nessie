import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('ORIGINAL_CUSTODY_UPGRADE_REQUIRES_ISOLATED_DATABASE')

// Deliberately isolated old-schema fixture. Normal Prisma migration qualification
// is separately required on this test's dedicated public schema before it runs.
test('actual old DELETE trigger defect reproduces; additive custody correction preserves unknown history and permanently fences restoration', async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const schema = `t03c_old_${randomUUID().replaceAll('-', '')}`
  await client.connect()
  try {
    const expected = (await readdir(new URL('../prisma/migrations/', import.meta.url), { withFileTypes: true }))
      .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    const migrated = await client.query<{ migration_name: string }>(`SELECT migration_name FROM public._prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)
    assert.deepEqual(migrated.rows.map(row => row.migration_name).sort(), expected,
      'this SQL reproduction does not substitute for normal full migration')
    await client.query(`CREATE SCHEMA "${schema}"`)
    await client.query(`SET search_path TO "${schema}", public`)
    await client.query(`
      CREATE TABLE organizations (id uuid PRIMARY KEY, external_org_id text);
      CREATE TABLE users (id uuid PRIMARY KEY, uoa_sub text);
      CREATE TABLE projects (id uuid PRIMARY KEY, organization_id uuid, team_id uuid);
      CREATE TABLE teams (id uuid PRIMARY KEY, project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
        external_org_id text, external_team_id text, system_managed boolean DEFAULT false);
      CREATE TABLE agents (id uuid PRIMARY KEY, organization_id uuid);
      CREATE TABLE organization_members (id uuid, organization_id uuid, user_id uuid, deactivated_at timestamp);
      CREATE TABLE executors (id uuid PRIMARY KEY, organization_id uuid, scope_kind "ExecutorScopeKind",
        pairing_team_id text, pairing_owner_user_id uuid, project_id uuid, pairing_uoa_identity jsonb,
        machine_public_key text, local_mcp jsonb, authorization_revision int DEFAULT 1,
        active_connection_epoch bigint DEFAULT 0);
      CREATE TABLE executor_team_access (executor_id uuid PRIMARY KEY REFERENCES executors(id) ON DELETE CASCADE,
        team_id uuid REFERENCES teams(id) ON DELETE CASCADE);
      CREATE TABLE executor_private_assignments (id uuid PRIMARY KEY, executor_id uuid REFERENCES executors(id),
        user_id uuid, agent_id uuid, principal_kind text, role text);
      CREATE TABLE executor_bindings (id uuid PRIMARY KEY, executor_id uuid, human_authority jsonb,
        coding_session_owner_key text, operation_key text);
      CREATE TABLE executor_commands (id uuid PRIMARY KEY, binding_id uuid, state text, cancel_requested_at timestamp,
        result_digest text, created_at timestamp DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE executor_conversation_leases (id uuid PRIMARY KEY, executor_id uuid, ended_at timestamp, ended_reason text);
      CREATE TABLE executor_sessions (id uuid PRIMARY KEY, executor_id uuid, status text);
      CREATE TABLE executor_host_sessions (executor_id uuid, session_id uuid, owner_key text, root text, title text,
        reported_at timestamp, requested_until timestamp, screen_ciphertext text, conversation_ciphertext text,
        PRIMARY KEY(executor_id,session_id));
      CREATE TABLE executor_host_session_shares (executor_id uuid, session_id uuid, user_id uuid,
        granted_by_user_id uuid, team_id uuid, created_at timestamp DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(executor_id,session_id,user_id));
      CREATE TABLE executor_session_actions (id uuid PRIMARY KEY, executor_id uuid, state text, code text,
        payload_ciphertext text, sealed_secret bytea, secret_key_version text);
      CREATE TABLE executor_coding_session_sources (id uuid PRIMARY KEY, executor_id uuid, owner_key text,
        human_authority jsonb, withdrawn_at timestamp);
      CREATE TABLE executor_coding_session_close_requests (id uuid PRIMARY KEY, executor_id uuid, owner_key text,
        session_id uuid, reason text, requested_by_user_id uuid, created_at timestamp, resolved_at timestamp);
      CREATE UNIQUE INDEX fixture_owner_close ON executor_coding_session_close_requests(executor_id,owner_key)
        WHERE session_id IS NULL AND resolved_at IS NULL;
      CREATE TABLE uoa_assurance_credentials (id uuid PRIMARY KEY, subject text, organization_id text, team_id text,
        token_version int, family_id uuid, connection_id text, client_domain text, assurance_id text,
        expires_at timestamp, revoked_at timestamp);
    `)
    const original = await readFile(new URL('../prisma/historical-test-fixtures/20260812110000_executor_persistence/migration.sql',
      import.meta.url), 'utf8')
    const continuations = original.match(/CREATE TABLE "executor_continuations" \([\s\S]*?\);/)
    assert.ok(continuations, 'the isolated fixture uses the original continuation table definition')
    await client.query(continuations[0])
    const start = original.indexOf('CREATE FUNCTION assert_executor_private_assignment()')
    const marker = 'FOR EACH ROW EXECUTE FUNCTION assert_executor_private_assignment();'
    const end = original.indexOf(marker, start) + marker.length
    assert.ok(start > 0 && end > start)
    await client.query(original.slice(start, end))
    const assignment = await readFile(new URL(
      '../prisma/historical-test-fixtures/20261108003000_executor_private_assignment_subject_authority/migration.sql', import.meta.url), 'utf8')
    await client.query(assignment)
    const org = randomUUID(), project = randomUUID(), firstTeam = randomUUID(), owner = randomUUID()
    const executor = randomUUID(), grant = randomUUID(), session = randomUUID(), recipient = randomUUID()
    const ownerKey = `sha256:${'a'.repeat(64)}`
    await client.query(`INSERT INTO organizations VALUES ($1,'original:org')`, [org])
    await client.query(`INSERT INTO users VALUES ($1,'original:human'),($2,'original:recipient')`, [owner, recipient])
    await client.query('INSERT INTO projects VALUES ($1,$2,NULL)', [project, org])
    await client.query(`INSERT INTO teams VALUES ($1,$2,'original:org','original:team',false)`, [firstTeam, project])
    await client.query(`INSERT INTO executors(id,organization_id,scope_kind,pairing_team_id,pairing_owner_user_id,
      pairing_uoa_identity) VALUES ($1,$2,'private','original:team',$3,'{"subject":"original:human"}')`, [executor, org, owner])
    await client.query(`INSERT INTO executor_private_assignments(id,executor_id,user_id,principal_kind,role,user_uoa_subject)
      VALUES ($1,$2,$3,'user','admin','original:human')`, [grant, executor, owner])
    await client.query(`INSERT INTO executor_host_sessions(executor_id,session_id,owner_key,root,title,reported_at)
      VALUES ($1,$2,$3,$4,$5,CURRENT_TIMESTAMP)`,
      [executor, session, ownerKey, 'original/retained/path', 'Original retained history'])
    await client.query(`INSERT INTO executor_host_session_shares(executor_id,session_id,user_id,granted_by_user_id,team_id)
      VALUES ($1,$2,$3,$4,$5)`, [executor, session, recipient, owner, firstTeam])
    await client.query('DELETE FROM teams WHERE id=$1', [firstTeam])
    assert.equal((await client.query('SELECT invalidated_at FROM executor_private_assignments WHERE id=$1', [grant]))
      .rows[0].invalidated_at, null, 'the exact committed 03000 trigger reproduces the reviewed DELETE defect')
    const secondTeam = randomUUID()
    await client.query(`INSERT INTO teams VALUES ($1,$2,'original:org','original:team',false)`, [secondTeam, project])
    assert.equal((await client.query('SELECT invalidated_at FROM executor_private_assignments WHERE id=$1', [grant]))
      .rows[0].invalidated_at, null, 'same external ID on a new UUID restores the old live grant before correction')
    const correction = await readFile(new URL(
      '../prisma/historical-test-fixtures/20261108011000_executor_original_session_authority/migration.sql', import.meta.url), 'utf8')
    await client.query(correction)
    const referenceCorrection = await readFile(new URL(
      '../prisma/historical-test-fixtures/20261108011004_executor_reference_invalidation/migration.sql', import.meta.url), 'utf8')
    await client.query(referenceCorrection)
    const retained = (await client.query('SELECT * FROM executor_host_sessions WHERE executor_id=$1', [executor])).rows[0]
    assert.equal(retained.session_id, session)
    assert.equal(retained.owner_key, ownerKey)
    assert.equal(retained.root, 'original/retained/path')
    assert.equal(retained.first_observed_at, null)
    assert.equal((await client.query('SELECT count(*)::int AS n FROM executor_private_session_owners')).rows[0].n, 0)
    assert.equal((await client.query('SELECT count(*)::int AS n FROM executor_private_session_admissions')).rows[0].n, 0)
    const oldShare = (await client.query('SELECT * FROM executor_host_session_shares')).rows[0]
    assert.equal(oldShare.user_id, recipient)
    assert.equal(oldShare.user_uoa_subject, null)
    assert.equal(oldShare.original_owner_generation, null, 'unknown legacy read grants are retained without invented subjects')
    // A separately enrolled owner exercises fencing without adopting legacy inventory.
    const controlledExecutor = randomUUID(), credential = randomUUID(), generation = randomUUID()
    await client.query(`INSERT INTO uoa_assurance_credentials(id,subject,organization_id,team_id,expires_at)
      VALUES ($1,'original:human','original:org','original:team',CURRENT_TIMESTAMP + INTERVAL '5 minutes')`, [credential])
    await client.query(`INSERT INTO executors(id,organization_id,scope_kind,pairing_team_id,pairing_owner_user_id,
      pairing_uoa_identity) VALUES ($1,$2,'private','original:team',$3,
        jsonb_build_object('subject','original:human','organizationId','original:org',
          'teamId','original:team','assuranceCredentialId',$4::text))`, [controlledExecutor, org, owner, credential])
    await client.query(`INSERT INTO executor_private_session_owners(executor_id,generation_id,owner_user_id,
      owner_uoa_subject,organization_id,external_org_id,team_id,external_team_id,original_assurance_credential_id,
      original_custody_digest) VALUES ($1,$2,$3,'original:human',$4,'original:org',$5,'original:team',$6,$7)`,
    [controlledExecutor, generation, owner, org, secondTeam, credential, 'a'.repeat(64)])
    await client.query(`INSERT INTO executor_coding_session_sources(id,executor_id,owner_key,original_owner_generation)
      VALUES ($1,$2,$3,$4)`, [randomUUID(), controlledExecutor, ownerKey, generation])
    await client.query('DELETE FROM teams WHERE id=$1', [secondTeam])
    const invalidated = (await client.query('SELECT * FROM executor_private_assignments WHERE id=$1', [grant])).rows[0]
    assert.ok(invalidated.invalidated_at)
    await client.query(`INSERT INTO teams VALUES ($1,$2,'original:org','original:team',false)`, [randomUUID(), project])
    const restored = (await client.query('SELECT * FROM executor_private_assignments WHERE id=$1', [grant])).rows[0]
    assert.equal(restored.id, grant)
    assert.equal(restored.user_id, owner)
    assert.equal(restored.user_uoa_subject, 'original:human')
    assert.equal(restored.invalidated_at.getTime(), invalidated.invalidated_at.getTime())
    const fenced = (await client.query('SELECT * FROM executors WHERE id=$1', [controlledExecutor])).rows[0]
    assert.ok(fenced.authorization_revision > 1)
    assert.ok(BigInt(fenced.active_connection_epoch) > 0n)
    assert.equal((await client.query('SELECT count(*)::int AS n FROM executor_coding_session_close_requests')).rows[0].n, 1)
  } finally {
    await client.query('ROLLBACK')
    await client.query('SET search_path TO public')
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    await client.end()
  }
})
