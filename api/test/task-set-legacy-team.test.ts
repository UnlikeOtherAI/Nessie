import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import pg from 'pg'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const migration = readFileSync(new URL('../prisma/historical-test-fixtures/20261121120000_task_set_legacy_team/migration.sql', import.meta.url), 'utf8')

dbTest('legacy job ownership requires agreeing recorded team evidence and preserves the launch snapshot', async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN')
    // Shadow every input to the backfill within this connection.
    await client.query(`
      CREATE TEMP TABLE task_sets (id uuid, organization_id uuid, owner_user_id uuid,
        launch_origin jsonb, execution_thread_id uuid, origin_thread_id uuid, created_at timestamptz DEFAULT now());
      CREATE TEMP TABLE organizations (id uuid, external_org_id text);
      CREATE TEMP TABLE teams (id uuid, project_id uuid, external_team_id text, system_managed boolean, created_at timestamptz DEFAULT now());
      CREATE TEMP TABLE projects (id uuid, organization_id uuid, team_id uuid, channel_root boolean);
      CREATE TEMP TABLE channels (id uuid, organization_id uuid, project_id uuid, dm_key text, team_id uuid, system_channel_type text);
      CREATE TEMP TABLE threads (id uuid, channel_id uuid, created_at timestamptz);
      CREATE TEMP TABLE _prisma_migrations (migration_name text, finished_at timestamptz, rolled_back_at timestamptz);
    `)
    await client.query("INSERT INTO _prisma_migrations VALUES ('20261002090000_project_team_backfill', now() - interval '1 day', null), ('20261003090000_channel_root_per_team', now() - interval '1 day', null)")
    const org = randomUUID(), owner = randomUUID(), a = randomUUID(), b = randomUUID()
    const pa = randomUUID(), pb = randomUUID(), thread = randomUUID(), channel = randomUUID()
    await client.query("INSERT INTO organizations VALUES ($1, 'org')", [org])
    await client.query('INSERT INTO projects VALUES ($1,$2,$3,false),($4,$2,$5,false)', [pa, org, a, pb, b])
    await client.query("INSERT INTO teams VALUES ($1,$2,'external-a',false),($3,$4,'external-b',false)", [a, pa, b, pb])
    await client.query('INSERT INTO channels VALUES ($1,$2,$3,null)', [channel, org, pa])
    await client.query('INSERT INTO threads VALUES ($1,$2,now())', [thread, channel])
    const cases = [
      { tenant: {}, execution: thread, expected: a },
      { tenant: { projectId: pb }, expected: b },
      { tenant: { channelId: channel }, expected: a },
      { tenant: {}, external: 'external-b', expected: b },
      { tenant: { projectId: pa }, external: 'unresolved', expected: null },
      { tenant: {}, origin: thread, expected: null },
      { tenant: { projectId: pb }, old: true, expected: null },
      { tenant: { projectId: pb }, execution: thread, expected: null },
      { tenant: {}, expected: null },
      { tenant: { teamId: b }, execution: thread, expected: null },
    ]
    const ids: string[] = []
    for (const entry of cases) {
      const id = randomUUID()
      ids.push(id)
      const origin = { tenant: { organizationId: org, ...entry.tenant }, actionContext: {
        uoaIdentity: entry.external ? { organizationId: 'org', teamId: entry.external } : undefined,
      } }
      await client.query("INSERT INTO task_sets VALUES ($1,$2,$3,$4,$5,$6,now() - $7::integer * interval '1 day')",
        [id, org, owner, origin, entry.execution ?? randomUUID(), entry.origin ?? null, entry.old ? 2 : 0])
    }
    const before = await client.query('SELECT id, launch_origin FROM task_sets ORDER BY id')
    await client.query(migration)
    assert.deepEqual((await client.query('SELECT id, launch_origin FROM task_sets ORDER BY id')).rows, before.rows)
    const rows = await client.query<{ id: string; legacy_team_id: string | null }>('SELECT id, legacy_team_id FROM task_sets')
    assert.deepEqual(ids.map((id) => rows.rows.find((row) => row.id === id)?.legacy_team_id),
      cases.map((entry) => entry.expected))
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})
