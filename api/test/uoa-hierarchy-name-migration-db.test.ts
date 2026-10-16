import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import pg from 'pg'

const DATABASE_URL = process.env.NESSIE_TEST_EMPTY_DATABASE_URL
const emptyDbTest = DATABASE_URL ? test : test.skip
const migrationSql = readFileSync(resolve(
  import.meta.dirname,
  '../prisma/migrations/20261016120000_remove_uoa_hierarchy_name_copies/migration.sql',
), 'utf8')

emptyDbTest('clears UOA-owned hierarchy labels and preserves local project names', async (t) => {
  const schema = `uoa_labels_${randomUUID().replaceAll('-', '')}`
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  await client.query(`SET search_path TO "${schema}"`)
  t.after(async () => {
    await client.query('ROLLBACK').catch(() => undefined)
    try {
      await client.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      await client.end()
    }
  })

  await client.query(`
    CREATE TABLE organizations (id uuid PRIMARY KEY, external_org_id text, name text NOT NULL);
    CREATE TABLE projects (id uuid PRIMARY KEY, team_id uuid, name text NOT NULL);
    CREATE TABLE teams (id uuid PRIMARY KEY, project_id uuid NOT NULL, external_team_id text, name text NOT NULL);
  `)
  const boundOrg = randomUUID()
  const localOrg = randomUUID()
  const boundProject = randomUUID()
  const boundRealProject = randomUUID()
  const legacyBoundProject = randomUUID()
  const localProject = randomUUID()
  const boundTeam = randomUUID()
  const legacyBoundTeam = randomUUID()
  const localTeam = randomUUID()
  const externalOrgId = 'uoa-company-123456'
  const externalTeamId = 'uoa-workspace-abcdef'
  await client.query(`INSERT INTO organizations VALUES ($1, $2, 'UOA Company Name')`, [
    boundOrg, externalOrgId,
  ])
  await client.query(`INSERT INTO organizations VALUES ($1, NULL, 'Local Company Name')`, [localOrg])
  await client.query(`INSERT INTO projects VALUES ($1, NULL, 'UOA Team Name')`, [boundProject])
  await client.query(`INSERT INTO projects VALUES ($1, $2, 'Real Nessie Project')`, [boundRealProject, boundTeam])
  await client.query(`INSERT INTO projects VALUES ($1, NULL, 'Legacy UOA Team Name')`, [legacyBoundProject])
  await client.query(`INSERT INTO projects VALUES ($1, NULL, 'Nessie Project Name')`, [localProject])
  await client.query(`INSERT INTO teams VALUES ($1, $2, $3, 'UOA Team Name')`, [
    boundTeam, boundProject, externalTeamId,
  ])
  await client.query(`INSERT INTO teams VALUES ($1, $2, $3, 'UOA Team Name')`, [
    legacyBoundTeam, legacyBoundProject, 'uoa-workspace-legacy-reference',
  ])
  await client.query(`INSERT INTO teams VALUES ($1, $2, NULL, 'Local Team Name')`, [
    localTeam, localProject,
  ])
  await client.query('UPDATE projects SET team_id = $2 WHERE id = $1', [boundProject, boundTeam])
  await client.query('UPDATE projects SET team_id = $2 WHERE id = $1', [boundRealProject, boundTeam])

  await client.query(migrationSql)

  assert.deepEqual((await client.query(
    'SELECT name FROM organizations ORDER BY external_org_id NULLS LAST',
  )).rows.map((row) => row.name), [
    null,
    'Local Company Name',
  ])
  assert.deepEqual((await client.query(
    'SELECT name FROM teams ORDER BY external_team_id NULLS LAST',
  )).rows.map((row) => row.name), [
    null,
    null,
    'Local Team Name',
  ])
  assert.equal((await client.query('SELECT name FROM projects WHERE id = $1', [boundProject])).rows[0].name, null,
    'the bound team anchor project does not store a copied UOA label')
  assert.equal((await client.query('SELECT name FROM projects WHERE id = $1', [boundRealProject])).rows[0].name,
    'Real Nessie Project', 'a genuine Nessie project name survives beside the anchor in the same team')
  assert.equal((await client.query('SELECT name FROM projects WHERE id = $1', [legacyBoundProject])).rows[0].name,
    null, 'a legacy anchor without the team_id back-reference is still removed by its direct Team.project_id owner')
  assert.equal((await client.query('SELECT name FROM projects WHERE id = $1', [localProject])).rows[0].name,
    'Nessie Project Name', 'unbound local project names survive')
  const nullableNames = await client.query(`
    SELECT table_name, is_nullable
    FROM information_schema.columns
    WHERE table_schema = $1
      AND column_name = 'name'
      AND table_name = ANY($2::text[])
    ORDER BY table_name`, [schema, ['organizations', 'projects', 'teams']])
  assert.deepEqual(nullableNames.rows, [
    { table_name: 'organizations', is_nullable: 'YES' },
    { table_name: 'projects', is_nullable: 'YES' },
    { table_name: 'teams', is_nullable: 'YES' },
  ], 'old NOT NULL name columns become nullable before copied labels are cleared')
  await assert.rejects(
    client.query('UPDATE organizations SET name = $1 WHERE id = $2', ['copied again', boundOrg]),
    (error: { code?: string }) => error.code === '23514',
    'bound organization labels cannot be written back',
  )
  await assert.rejects(
    client.query('INSERT INTO organizations (id, external_org_id, name) VALUES ($1, $2, $3)', [
      randomUUID(), 'uoa-bound-org-with-name', 'copied label',
    ]),
    (error: { code?: string }) => error.code === '23514',
    'a bound organization cannot be created with a copied label',
  )
  await assert.rejects(
    client.query('UPDATE teams SET name = $1 WHERE id = $2', ['copied again', boundTeam]),
    (error: { code?: string }) => error.code === '23514',
    'bound team labels cannot be written back',
  )
  await assert.rejects(
    client.query('UPDATE projects SET name = $1 WHERE id = $2', ['copied again', boundProject]),
    (error: { code?: string }) => error.code === '23514',
    'the bound team anchor cannot acquire a copied label',
  )
  await client.query('UPDATE projects SET name = $1 WHERE id = $2', ['Genuine product rename', boundRealProject])
  await client.query('UPDATE projects SET name = $1 WHERE id = $2', ['Renamed product project', boundRealProject])
  assert.equal((await client.query('SELECT name FROM projects WHERE id = $1', [boundRealProject])).rows[0].name,
    'Renamed product project', 'genuine product project names remain writable')
  const namedProject = randomUUID()
  await client.query('INSERT INTO projects VALUES ($1, NULL, $2)', [namedProject, 'Local project before binding'])
  await assert.rejects(
    client.query('INSERT INTO teams (id, project_id, external_team_id, name) VALUES ($1, $2, $3, NULL)', [
      randomUUID(), namedProject, 'uoa-team-cannot-bind-named-anchor',
    ]),
    (error: { code?: string }) => error.code === '23514',
    'a local named project cannot become a bound team anchor without an explicit rename/migration',
  )
  await client.query('UPDATE organizations SET name = $1 WHERE id = $2', ['Renamed local org', localOrg])
  await client.query('UPDATE teams SET name = $1 WHERE id = $2', ['Renamed local team', localTeam])
  assert.equal((await client.query('SELECT name FROM organizations WHERE id = $1', [localOrg])).rows[0].name,
    'Renamed local org')
  assert.equal((await client.query('SELECT name FROM teams WHERE id = $1', [localTeam])).rows[0].name,
    'Renamed local team')
  await client.query('INSERT INTO teams (id, project_id, external_team_id, name) VALUES ($1, $2, $3, NULL)', [
    randomUUID(), boundProject, 'uoa-team-created-after-cutover',
  ])
})
