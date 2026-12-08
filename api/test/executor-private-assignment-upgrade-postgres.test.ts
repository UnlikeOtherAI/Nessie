import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import pg from 'pg'

if (!process.env.DATABASE_URL) throw new Error('PRIVATE_ASSIGNMENT_UPGRADE_REQUIRES_ISOLATED_DATABASE')

test('the immutable-trigger upgrade preserves original grant UUIDs, binds exact subjects, and needs no bound membership copies', async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const schema = `t03b_upgrade_${randomUUID().replaceAll('-', '')}`
  await client.connect()
  try {
    await client.query(`CREATE SCHEMA "${schema}"`)
    await client.query(`SET search_path TO "${schema}", public`)
    await client.query(`
      CREATE TABLE organizations (id uuid PRIMARY KEY, external_org_id text);
      CREATE TABLE users (id uuid PRIMARY KEY, uoa_sub text);
      CREATE TABLE projects (id uuid PRIMARY KEY, organization_id uuid);
      CREATE TABLE teams (id uuid PRIMARY KEY, project_id uuid, external_org_id text, external_team_id text,
        system_managed boolean DEFAULT false);
      CREATE TABLE agents (id uuid PRIMARY KEY, organization_id uuid);
      CREATE TABLE organization_members (id uuid, organization_id uuid, user_id uuid, deactivated_at timestamp);
      CREATE TABLE executors (id uuid PRIMARY KEY, organization_id uuid, scope_kind "ExecutorScopeKind",
        pairing_team_id text, pairing_owner_user_id uuid);
      CREATE TABLE executor_team_access (executor_id uuid PRIMARY KEY, team_id uuid);
      CREATE TABLE executor_private_assignments (id uuid PRIMARY KEY, executor_id uuid, user_id uuid, agent_id uuid,
        principal_kind text, role text);
    `)
    const original = await readFile(new URL('../prisma/historical-test-fixtures/20260812110000_executor_persistence/migration.sql',
      import.meta.url), 'utf8')
    const start = original.indexOf('CREATE FUNCTION assert_executor_private_assignment()')
    const endMarker = 'FOR EACH ROW EXECUTE FUNCTION assert_executor_private_assignment();'
    const end = original.indexOf(endMarker, start) + endMarker.length
    assert.ok(start > 0 && end > start)
    await client.query(original.slice(start, end))
    const bound = randomUUID(), local = randomUUID(), invalid = randomUUID()
    const teamId = randomUUID(), projectId = randomUUID(), machine = randomUUID(), localMachine = randomUUID()
    const invalidMachine = randomUUID(), owner = randomUUID(), unresolved = randomUUID(), padded = randomUUID()
    const duplicate = randomUUID(), localUser = randomUUID(), agent = randomUUID(), foreignAgent = randomUUID()
    const grants = [owner, unresolved, padded, duplicate].map(userId => ({ id: randomUUID(), userId }))
    await client.query('INSERT INTO organizations VALUES ($1,$4),($2,NULL),($3,\'   \')',
      [bound, local, invalid, 'exact:org'])
    await client.query('INSERT INTO users VALUES ($1,$5),($2,NULL),($3,\' padded \'),($4,$5),($6,NULL)',
      [owner, unresolved, padded, duplicate, 'exact:subject', localUser])
    await client.query('INSERT INTO projects VALUES ($1,$2)', [projectId, bound])
    await client.query('INSERT INTO teams VALUES ($1,$2,\'exact:org\',\'exact:team\',false)', [teamId, projectId])
    await client.query('INSERT INTO agents VALUES ($1,$3),($2,$4)', [agent, foreignAgent, bound, local])
    await client.query(`INSERT INTO executors VALUES ($1,$4,'private','exact:team',$7),
      ($2,$5,'private',NULL,$8),($3,$6,'private',NULL,$8)`,
    [machine, localMachine, invalidMachine, bound, local, invalid, owner, localUser])
    for (const grant of grants) {
      await client.query('INSERT INTO organization_members VALUES ($1,$2,$3,NULL)', [randomUUID(), bound, grant.userId])
      await client.query(`INSERT INTO executor_private_assignments VALUES ($1,$2,$3,NULL,'user','admin')`,
        [grant.id, machine, grant.userId])
    }
    await client.query('DELETE FROM organization_members WHERE organization_id=$1', [bound])
    // Reproduce the original production writer failure before the upgrade.
    await assert.rejects(client.query(`INSERT INTO executor_private_assignments VALUES ($1,$2,$3,NULL,'user','use')`,
      [randomUUID(), machine, owner]), /private executor user must belong to its organization/u)
    const sql = await readFile(new URL('../prisma/historical-test-fixtures/20261108003000_executor_private_assignment_subject_authority/migration.sql',
      import.meta.url), 'utf8')
    await client.query(sql)
    const rows = (await client.query<{ id: string; user_id: string; user_uoa_subject: string | null;
      invalidated_at: Date | null }>('SELECT * FROM executor_private_assignments')).rows
    assert.equal(rows.length, grants.length)
    for (const grant of grants) assert.equal(rows.find(row => row.id === grant.id)?.user_id, grant.userId)
    for (const userId of [owner, duplicate]) {
      assert.equal(rows.find(row => row.user_id === userId)?.user_uoa_subject, 'exact:subject')
      assert.equal(rows.find(row => row.user_id === userId)?.invalidated_at, null)
    }
    for (const userId of [unresolved, padded]) {
      assert.equal(rows.find(row => row.user_id === userId)?.user_uoa_subject, null)
      assert.ok(rows.find(row => row.user_id === userId)?.invalidated_at)
    }
    const insert = (userId: string, executorId: string, subject: string | null) => client.query(`
      INSERT INTO executor_private_assignments (id,executor_id,user_id,principal_kind,role,user_uoa_subject)
      VALUES ($1,$2,$3,'user','use',$4)`, [randomUUID(), executorId, userId, subject])
    await insert(owner, machine, 'exact:subject')
    await assert.rejects(insert(owner, machine, null), /exact UOA subject/u)
    await assert.rejects(insert(owner, machine, 'other'), /exact UOA subject/u)
    await assert.rejects(insert(localUser, invalidMachine, null), /exact UOA subject/u)
    await assert.rejects(insert(localUser, localMachine, null), /must belong/u)
    await client.query('INSERT INTO organization_members VALUES ($1,$2,$3,NULL)', [randomUUID(), local, localUser])
    await insert(localUser, localMachine, null)
    await client.query(`INSERT INTO executor_private_assignments (id,executor_id,agent_id,principal_kind,role)
      VALUES ($1,$2,$3,'agent','use')`, [randomUUID(), machine, agent])
    await assert.rejects(client.query(`INSERT INTO executor_private_assignments (id,executor_id,agent_id,principal_kind,role)
      VALUES ($1,$2,$3,'agent','use')`, [randomUUID(), machine, foreignAgent]), /agent must belong/u)
    await client.query('UPDATE users SET uoa_sub=$1 WHERE id=$2', ['changed:subject', owner])
    await client.query('UPDATE users SET uoa_sub=$1 WHERE id=$2', ['exact:subject', owner])
    const changed = (await client.query('SELECT * FROM executor_private_assignments WHERE user_id=$1', [owner])).rows
    assert.ok(changed.every(row => row.invalidated_at !== null))
    await client.query('UPDATE executors SET pairing_owner_user_id=$1 WHERE id=$2', [duplicate, machine])
    assert.ok((await client.query(`SELECT * FROM executor_private_assignments
      WHERE executor_id=$1 AND principal_kind='user'`, [machine])).rows.every(row => row.invalidated_at !== null))
    assert.equal((await client.query('SELECT count(*)::int AS n FROM organization_members WHERE organization_id=$1',
      [bound])).rows[0].n, 0)
  } finally {
    await client.query('ROLLBACK')
    await client.query('SET search_path TO public')
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    await client.end()
  }
})
