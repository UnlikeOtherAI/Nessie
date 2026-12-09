import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('source team migration derives references and quarantines ambiguity without copying secrets or bytes', async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN')
    // Temporary tables shadow the real schema for this connection only. The
    // checked-in migration runs unchanged; no shared fixture is mutated.
    await client.query(`
      CREATE TEMP TABLE projects (id uuid PRIMARY KEY, organization_id uuid, team_id uuid, channel_root boolean);
      CREATE TEMP TABLE teams (id uuid PRIMARY KEY, project_id uuid, system_managed boolean);
      CREATE TEMP TABLE dashboards (id uuid, project_id uuid, presentation jsonb);
      CREATE TEMP TABLE channels (id uuid, organization_id uuid, project_id uuid);
      CREATE TEMP TABLE dashboard_data_sources (id uuid PRIMARY KEY, organization_id uuid, name text,
        credential_ref text, latest_dataset_id uuid, refresh_mode text, interval_minutes int,
        next_run_at timestamp, claimed_at timestamp, last_error_code text);
      CREATE UNIQUE INDEX dashboard_data_sources_organization_id_name_key ON dashboard_data_sources(organization_id,name);
      CREATE TEMP TABLE dashboard_widgets (source_id uuid, dashboard_id uuid);
      CREATE TEMP TABLE dashboard_datasets (id uuid, source_id uuid);
      CREATE TEMP TABLE dashboard_widget_snapshots (dataset_id uuid, dashboard_id uuid);
      CREATE TEMP TABLE dashboard_source_materials (source_id uuid, access_basis jsonb);
      CREATE TEMP TABLE dashboard_versions (dashboard_id uuid, widgets jsonb, presentation jsonb);
    `)
    const org = randomUUID()
    const teamA = randomUUID()
    const teamB = randomUUID()
    const projectA = randomUUID()
    const projectB = randomUUID()
    const dashboardA = randomUUID()
    const dashboardB = randomUUID()
    const sourceIds = Array.from({ length: 9 }, () => randomUUID())
    const datasetId = randomUUID()
    await client.query('INSERT INTO projects VALUES ($1,$3,$4,false),($2,$3,$5,false)',
      [projectA, projectB, org, teamA, teamB])
    await client.query('INSERT INTO teams VALUES ($1,$3,false),($2,$4,false)', [teamA, teamB, projectA, projectB])
    await client.query('INSERT INTO dashboards VALUES ($1,$3,\'{}\'),($2,$4,\'{}\')',
      [dashboardA, dashboardB, projectA, projectB])
    for (const [index, id] of sourceIds.entries()) {
      await client.query(`INSERT INTO dashboard_data_sources VALUES ($1,$2,$3,'secret_dashboard_retained',
        $4,'interval',60,now(),now(),NULL)`, [id, org, `source-${index}`, datasetId])
    }
    await client.query('INSERT INTO dashboard_widgets VALUES ($1,$4),($2,$4),($2,$5),($3,$4)',
      [sourceIds[0], sourceIds[1], sourceIds[4], dashboardA, dashboardB])
    await client.query('INSERT INTO dashboard_source_materials VALUES ($1,$3),($2,$4)', [
      sourceIds[3], sourceIds[4], JSON.stringify([{ scopeType: 'project', scopeId: projectA }]),
      JSON.stringify([{ scopeType: 'project', scopeId: projectB }]),
    ])
    await client.query('INSERT INTO dashboard_datasets VALUES ($1,$2)', [datasetId, sourceIds[5]])
    await client.query('INSERT INTO dashboard_widget_snapshots VALUES ($1,$2)', [datasetId, dashboardA])
    await client.query('INSERT INTO dashboard_versions VALUES ($1,$2,$3)', [
      dashboardA, JSON.stringify([{ spec: { sourceId: sourceIds[6] } }]),
      JSON.stringify({ attributions: [{ sourceId: sourceIds[7] }] }),
    ])
    await client.query('INSERT INTO dashboard_source_materials VALUES ($1,$2)', [
      sourceIds[8], JSON.stringify([{ scopeType: 'project', scopeId: randomUUID() }]),
    ])
    const migration = await readFile(new URL(
      '../prisma/historical-test-fixtures/20261002160000_dashboard_source_teams/migration.sql', import.meta.url,
    ), 'utf8')
    await client.query(migration)
    const { rows } = await client.query<{
      id: string; team_id: string | null; credential_ref: string; latest_dataset_id: string;
      refresh_mode: string; next_run_at: Date | null; last_error_code: string | null;
    }>('SELECT * FROM dashboard_data_sources')
    const byId = new Map(rows.map((row) => [row.id, row]))
    for (const index of [0, 3, 5, 6, 7]) assert.equal(byId.get(sourceIds[index]!)?.team_id, teamA)
    for (const index of [1, 2, 4, 8]) {
      const row = byId.get(sourceIds[index]!)!
      assert.equal(row.team_id, null)
      assert.equal(row.refresh_mode, 'manual')
      assert.equal(row.next_run_at, null)
      assert.equal(row.last_error_code, 'SOURCE_TEAM_UNRESOLVED')
    }
    for (const row of rows) {
      assert.equal(row.credential_ref, 'secret_dashboard_retained')
      assert.equal(row.latest_dataset_id, datasetId)
    }
    assert.equal(rows.length, sourceIds.length, 'no source config or encrypted secret reference is cloned')
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})
