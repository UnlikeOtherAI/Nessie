import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import pg from 'pg'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('forward authority migration repairs legacy service jobs, retry descendants and parked decisions', async (t) => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  t.after(() => client.end())
  // Session-local tables shadow every production table the migration uses.
  // This exercises the exact SQL against PostgreSQL without global mutations.
  await client.query(`
    CREATE TEMP TABLE workflow_installations (id uuid, organization_id uuid, team_id uuid, project_id uuid, channel_id uuid);
    CREATE TEMP TABLE workflow_runs (id uuid, installation_id uuid, organization_id uuid, started_by_actor_id text,
      started_by_actor_type text, retried_from_workflow_run_id uuid, status text);
    CREATE TEMP TABLE queue_jobs (id uuid, topic text, payload jsonb, status text, attempt int, enqueued_at timestamptz);
    CREATE TEMP TABLE approval_requests (id uuid, organization_id uuid, resolver_id text, team_id uuid,
      project_id uuid, run_id uuid, action text, status text, resolution_note text);
    CREATE TEMP TABLE runs (id uuid, status text);
  `)
  const org = randomUUID(), team = randomUUID(), installation = randomUUID()
  const user = randomUUID(), humanRun = randomUUID(), retry = randomUUID(), serviceRun = randomUUID()
  const parkedRun = randomUUID(), approval = randomUUID(), deepCrm = randomUUID()
  const actorContext = { actor: { actorType: 'user', actorId: user, roles: ['owner'] },
    tenant: { organizationId: org, teamId: team }, actionContext: { requestId: 'legacy-start' } }
  await client.query('INSERT INTO workflow_installations VALUES ($1,$2,$3,NULL,NULL)', [installation, org, team])
  for (const [id, actorId, actorType, parent] of [
    [humanRun, user, 'user', null], [retry, user, 'user', humanRun],
    [serviceRun, installation, 'service', null],
  ]) await client.query('INSERT INTO workflow_runs VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, installation, org, actorId, actorType, parent, 'pending'])
  await client.query('INSERT INTO queue_jobs VALUES ($1,$2,$3,$4,$5,now())', [randomUUID(), 'workflow.run.execute',
    { workflowRunId: humanRun, actorContext }, 'done', 1])
  const brokenId = randomUUID()
  await client.query('INSERT INTO queue_jobs VALUES ($1,$2,$3,$4,$5,now())', [brokenId, 'workflow.run.execute',
    { workflowRunId: serviceRun }, 'dead', 3])
  await client.query('INSERT INTO runs VALUES ($1,$2)', [parkedRun, 'waiting_approval'])
  for (const [id, action] of [[approval, 'tool.invoke'], [deepCrm, 'deepcrm.tool.continue']]) {
    await client.query('INSERT INTO approval_requests VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,NULL)',
      [id, org, user, team, parkedRun, action, 'approved'])
  }
  const sql = await readFile(new URL('../prisma/migrations/20261014212000_workflow_approval_effect_recovery/migration.sql',
    import.meta.url), 'utf8')
  await client.query(sql)
  await client.query(await readFile(new URL('../prisma/migrations/20261014220000_workflow_authority_retry/migration.sql',
    import.meta.url), 'utf8'))
  const inherited = await client.query('SELECT execution_actor_context FROM workflow_runs WHERE id=$1', [retry])
  assert.deepEqual(inherited.rows[0].execution_actor_context, actorContext)
  const repaired = await client.query('SELECT status, attempt, payload FROM queue_jobs WHERE id=$1', [brokenId])
  assert.equal(repaired.rows[0].status, 'pending')
  assert.equal(repaired.rows[0].attempt, 0)
  assert.equal(repaired.rows[0].payload.actorContext.actor.actorId, installation)
  const intents = await client.query('SELECT id, effect_actor_context FROM approval_requests ORDER BY id')
  assert.equal(intents.rows.find((row) => row.id === approval).effect_actor_context.actor.actorId, user)
  assert.equal(intents.rows.find((row) => row.id === deepCrm).effect_actor_context, null,
    'missing historical presser proof cannot be synthesized')
})
