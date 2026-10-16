import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import pg from 'pg'

const DATABASE_URL = process.env.NESSIE_TEST_EMPTY_DATABASE_URL
const emptyDbTest = DATABASE_URL ? test : test.skip
const MIGRATION = '20261016145000_uoa_operational_alert_references'
const prismaDir = resolve(import.meta.dirname, '../prisma')
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js')
const migrationSql = readFileSync(join(prismaDir, 'migrations', MIGRATION, 'migration.sql'), 'utf8')

const migrationUrl = (schema: string): string => {
  const url = new URL(DATABASE_URL!)
  url.searchParams.set('schema', schema)
  return url.toString()
}

const migrateDeploy = (schemaPath: string, schema: string) => spawnSync(
  process.execPath,
  [prismaCli, 'migrate', 'deploy', '--schema', schemaPath],
  { env: { ...process.env, DATABASE_URL: migrationUrl(schema) }, encoding: 'utf8' },
)

const prepareEstablishedBaseline = (schema: string): string => {
  const temporary = mkdtempSync(join(tmpdir(), `uoa-ops-alert-${schema}-`))
  cpSync(join(prismaDir, 'schema.prisma'), join(temporary, 'schema.prisma'))
  mkdirSync(join(temporary, 'migrations'))
  cpSync(join(prismaDir, 'migrations', 'migration_lock.toml'),
    join(temporary, 'migrations', 'migration_lock.toml'))
  for (const name of readdirSync(join(prismaDir, 'migrations'))) {
    if (!/^\d{14}_/.test(name) || name >= MIGRATION) continue
    cpSync(join(prismaDir, 'migrations', name), join(temporary, 'migrations', name), { recursive: true })
  }
  return temporary
}

emptyDbTest('scrubs bound alert/job labels by structural references and preserves product/local names', async (t) => {
  const schema = `uoa_ops_alert_${randomUUID().replaceAll('-', '')}`
  const client = new pg.Client({ connectionString: DATABASE_URL })
  await client.connect()
  await client.query(`CREATE SCHEMA "${schema}"`)
  const temporary = prepareEstablishedBaseline(schema)
  t.after(async () => {
    rmSync(temporary, { recursive: true, force: true })
    try { await client.query(`DROP SCHEMA "${schema}" CASCADE`) } finally { await client.end() }
  })
  const baseline = migrateDeploy(join(temporary, 'schema.prisma'), schema)
  assert.equal(baseline.status, 0, `established migration baseline failed:\n${baseline.stdout}\n${baseline.stderr}`)

  await client.query(`SET search_path TO "${schema}"`)
  const boundOrg = randomUUID()
  const localOrg = randomUUID()
  const userId = randomUUID()
  const boundProject = randomUUID()
  const boundTeam = randomUUID()
  const localProject = randomUUID()
  const boundProductProject = randomUUID()
  const ruleId = randomUUID()
  const domainId = randomUUID()
  const localTeamId = randomUUID()
  const localRuleId = randomUUID()
  const localDomainId = randomUUID()
  await client.query(`
    INSERT INTO organizations (id, name, external_org_id, updated_at)
    VALUES ($1, NULL, 'uoa-org-1', now()), ($2, 'Local org', NULL, now())`, [boundOrg, localOrg])
  await client.query(`INSERT INTO users (id, email, display_name, updated_at) VALUES ($1, $2, 'Admin', now())`, [
    userId, `${userId}@example.test`,
  ])
  await client.query(`
    INSERT INTO projects (id, name, organization_id, updated_at)
    VALUES ($1, NULL, $2, now()), ($3, 'Nessie project', $4, now()),
           ($5, 'Bound-team product project', $2, now())`, [
    boundProject, boundOrg, localProject, localOrg, boundProductProject,
  ])
  await client.query(`
    INSERT INTO teams (id, name, project_id, external_org_id, external_team_id, updated_at)
    VALUES ($1, NULL, $2, 'uoa-org-1', 'uoa-team-1', now())`, [boundTeam, boundProject])
  await client.query('UPDATE projects SET team_id = $1 WHERE id = $2', [boundTeam, boundProductProject])
  await client.query(`
    INSERT INTO automatic_membership_domains
      (id, organization_id, domain, status, challenge, challenge_issued_at, challenge_expires_at, updated_at)
    VALUES ($1, $2, 'example.test', 'active', 'challenge', now(),
      now() + interval '1 day', now())`, [domainId, boundOrg])
  await client.query(`
    INSERT INTO automatic_membership_rules
      (id, domain_id, team_id, created_scope, authorized_by_uoa_sub, authorized_token_version,
       authorized_team_id, authorized_at, updated_at)
    VALUES ($1, $2, $3, 'organization', 'uoa-admin', 1, 'uoa-team-1', now(), now())`, [ruleId, domainId, boundTeam])
  await client.query(`
    INSERT INTO teams (id, name, project_id, updated_at)
    VALUES ($1, 'Local team', $2, now())`, [localTeamId, localProject])
  await client.query(`
    INSERT INTO automatic_membership_domains
      (id, organization_id, domain, status, challenge, challenge_issued_at, challenge_expires_at, updated_at)
    VALUES ($1, $2, 'local.example.test', 'active', 'local-challenge', now(), now() + interval '1 day', now())`, [
    localDomainId, localOrg,
  ])
  await client.query(`
    INSERT INTO automatic_membership_rules
      (id, domain_id, team_id, created_scope, authorized_by_uoa_sub, authorized_token_version,
       authorized_team_id, authorized_at, updated_at)
    VALUES ($1, $2, $3, 'organization', 'uoa-admin', 1, 'uoa-team-1', now(), now())`, [
    localRuleId, localDomainId, localTeamId,
  ])

  const healthAlertId = randomUUID()
  const orphanHealthAlertId = randomUUID()
  const foreignRuleAlertId = randomUUID()
  await client.query(`
    INSERT INTO user_alerts (id, organization_id, user_id, kind, metadata, read_at, event_key)
    VALUES ($1, $2, $3, 'automatic_membership_health', $4::jsonb, now(), 'health:1')`, [
    healthAlertId, boundOrg, userId,
    JSON.stringify({ ruleId, teamName: 'Copied UOA team', reason: 'Needs repair' }),
  ])
  await client.query(`
    INSERT INTO user_alerts (id, organization_id, user_id, kind, metadata, event_key)
    VALUES ($1, $2, $3, 'automatic_membership_health', $4::jsonb, 'health:orphan')`, [
    orphanHealthAlertId, boundOrg, userId, JSON.stringify({ teamName: 'Orphan UOA team' }),
  ])
  await client.query(`
    INSERT INTO user_alerts (id, organization_id, user_id, kind, metadata, event_key)
    VALUES ($1, $2, $3, 'automatic_membership_health', $4::jsonb, 'health:foreign-rule')`, [
    foreignRuleAlertId, localOrg, userId, JSON.stringify({
      ruleId, teamName: 'Local team label', reason: 'Needs repair',
    }),
  ])
  const queueRows = [
    { scopeType: 'organization', scopeId: boundOrg, organizationId: boundOrg,
      scopeLabel: 'Copied UOA org', scopeName: 'Copied UOA org', reason: 'Copied UOA org exceeded budget' },
    { scopeType: 'team', scopeId: boundTeam, organizationId: boundOrg,
      scopeLabel: 'Copied UOA team', scopeName: 'Copied UOA team', reason: 'Copied UOA team exceeded budget' },
    { scopeType: 'project', scopeId: boundProject, organizationId: boundOrg,
      scopeLabel: 'Copied UOA anchor', scopeName: 'Copied UOA anchor', reason: 'Copied UOA anchor exceeded budget' },
    { scopeType: 'project', scopeId: boundProductProject, organizationId: boundOrg,
      scopeLabel: 'Bound-team product project', scopeName: 'Bound-team product project', reason: 'Project budget exceeded' },
    { scopeType: 'project', scopeId: localProject, organizationId: boundOrg,
      scopeLabel: 'Project Nessie project', scopeName: 'Nessie project', reason: 'Project budget exceeded' },
    { scopeType: 'organization', scopeId: localOrg, organizationId: localOrg,
      scopeLabel: 'Local org', scopeName: 'Local org', reason: 'Local org exceeded budget' },
  ]
  const queueIds: string[] = []
  for (const payload of queueRows) {
    const id = randomUUID()
    queueIds.push(id)
    await client.query('INSERT INTO queue_jobs (id, topic, payload) VALUES ($1, $2, $3::jsonb)', [
      id, 'budget.alert-dispatch', JSON.stringify(payload),
    ])
  }
  const orphanTeamJobId = randomUUID()
  const orphanTeamJob = { scopeType: 'team', scopeId: randomUUID(), organizationId: boundOrg,
    scopeLabel: 'Old UOA team', scopeName: 'Old UOA team', reason: 'Old UOA team exceeded budget' }
  await client.query('INSERT INTO queue_jobs (id, topic, payload) VALUES ($1, $2, $3::jsonb)', [
    orphanTeamJobId, 'budget.alert-dispatch', JSON.stringify(orphanTeamJob),
  ])

  await client.query(migrationSql)
  const alert = await client.query(
    'SELECT automatic_membership_rule_id, metadata, read_at, event_key FROM user_alerts WHERE id = $1',
    [healthAlertId],
  )
  assert.equal(alert.rows[0].automatic_membership_rule_id, ruleId)
  assert.deepEqual(alert.rows[0].metadata, { reason: 'Needs repair' })
  assert.equal(alert.rows[0].event_key, 'health:1')
  assert.ok(alert.rows[0].read_at)
  const orphanAlert = await client.query('SELECT metadata FROM user_alerts WHERE id = $1', [orphanHealthAlertId])
  assert.deepEqual(orphanAlert.rows[0].metadata, {})
  const foreignAlert = await client.query(
    'SELECT automatic_membership_rule_id, metadata FROM user_alerts WHERE id = $1', [foreignRuleAlertId],
  )
  assert.equal(foreignAlert.rows[0].automatic_membership_rule_id, null)
  assert.deepEqual(foreignAlert.rows[0].metadata, { teamName: 'Local team label', reason: 'Needs repair' })

  const jobs = await client.query('SELECT id, payload FROM queue_jobs WHERE id = ANY($1::uuid[]) ORDER BY id', [queueIds])
  const byId = new Map(jobs.rows.map((row) => [row.id, row.payload as Record<string, unknown>]))
  const [orgId, teamId, anchorProjectId, boundProductProjectId, projectId, localId] = queueIds
  assert.deepEqual(byId.get(orgId!), {
    scopeType: 'organization', scopeId: boundOrg, organizationId: boundOrg,
    scopeLabel: 'Organisation budget', reason: 'A budget alert needs review.',
  })
  assert.deepEqual(byId.get(teamId!), {
    scopeType: 'team', scopeId: boundTeam, organizationId: boundOrg,
    scopeLabel: 'Team budget', reason: 'A budget alert needs review.',
  })
  assert.deepEqual(byId.get(anchorProjectId!), {
    scopeType: 'project', scopeId: boundProject, organizationId: boundOrg,
    scopeLabel: 'Project budget', reason: 'A budget alert needs review.',
  })
  assert.deepEqual(byId.get(boundProductProjectId!), queueRows[3])
  assert.deepEqual(byId.get(projectId!), queueRows[4])
  assert.deepEqual(byId.get(localId!), queueRows[5])
  const orphanTeamBeforeMigration = await client.query('SELECT payload FROM queue_jobs WHERE id = $1', [orphanTeamJobId])
  const expectedOrphanTeam = { ...orphanTeamJob }
  delete expectedOrphanTeam.scopeName
  expectedOrphanTeam.scopeLabel = 'Team budget'
  expectedOrphanTeam.reason = 'A budget alert needs review.'
  assert.deepEqual(orphanTeamBeforeMigration.rows[0].payload, expectedOrphanTeam)

  await client.query(`
    INSERT INTO user_alerts (id, organization_id, user_id, kind, metadata, event_key)
    VALUES ($1, $2, $3, 'automatic_membership_health', $4::jsonb, 'health:2')`, [
    randomUUID(), boundOrg, userId,
    JSON.stringify({ ruleId, teamName: 'Old worker label', reason: 'Needs repair' }),
  ])
  const oldWorkerAlert = await client.query(
    "SELECT automatic_membership_rule_id, metadata FROM user_alerts WHERE event_key = 'health:2'",
  )
  assert.equal(oldWorkerAlert.rows[0].automatic_membership_rule_id, ruleId)
  assert.deepEqual(oldWorkerAlert.rows[0].metadata, { reason: 'Needs repair' })

  const queuedLegacy = { ...queueRows[1], scopeLabel: 'Reintroduced UOA label', scopeName: 'Reintroduced UOA label' }
  const legacyJobId = randomUUID()
  await client.query('INSERT INTO queue_jobs (id, topic, payload) VALUES ($1, $2, $3::jsonb)', [
    legacyJobId, 'budget.alert-dispatch', JSON.stringify(queuedLegacy),
  ])
  const legacyJob = await client.query('SELECT payload FROM queue_jobs WHERE id = $1', [legacyJobId])
  assert.deepEqual(legacyJob.rows[0].payload, byId.get(teamId!))
  const legacyOrphanTeamJob = { ...queueRows[1], scopeId: randomUUID(), scopeName: 'Old team label' }
  const legacyOrphanTeamJobId = randomUUID()
  await client.query('INSERT INTO queue_jobs (id, topic, payload) VALUES ($1, $2, $3::jsonb)', [
    legacyOrphanTeamJobId, 'budget.alert-dispatch', JSON.stringify(legacyOrphanTeamJob),
  ])
  const scrubbedOrphanTeamJob = await client.query('SELECT payload FROM queue_jobs WHERE id = $1', [
    legacyOrphanTeamJobId,
  ])
  const expectedOrphanTeamJob = { ...legacyOrphanTeamJob }
  delete expectedOrphanTeamJob.scopeName
  expectedOrphanTeamJob.scopeLabel = 'Team budget'
  expectedOrphanTeamJob.reason = 'A budget alert needs review.'
  assert.deepEqual(scrubbedOrphanTeamJob.rows[0].payload, {
    ...expectedOrphanTeamJob,
  })
})
