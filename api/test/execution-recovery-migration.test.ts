import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Client } from 'pg'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('upgrade recovers only interrupted workflows and unclaimed dead allocations once', async (t) => {
  const db = new Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  t.after(() => db.end())
  await db.query('BEGIN')
  // Shadow every table touched by the upgrade on this connection. The queue
  // has the production indexes and defaults, and no other session sees its jobs.
  await db.query(`
    CREATE TEMP TABLE queue_jobs (LIKE public.queue_jobs INCLUDING ALL);
    CREATE TEMP TABLE workflow_runs AS SELECT id, status, execution_actor_context, organization_id,
      started_by_actor_id, started_by_actor_type FROM public.workflow_runs WITH NO DATA;
    CREATE TEMP TABLE workflow_step_runs AS SELECT id, workflow_run_id, sequence, status, step_type
      FROM public.workflow_step_runs WITH NO DATA;
    CREATE TEMP TABLE execution_environment_instances AS SELECT id, workflow_run_id, workflow_step_run_id, status
      FROM public.execution_environment_instances WITH NO DATA;
    CREATE TEMP TABLE execution_leases AS SELECT instance_id FROM public.execution_leases WITH NO DATA;
  `)
  const ids = await db.query(`SELECT gen_random_uuid() AS run, gen_random_uuid() AS waiting_run, gen_random_uuid() AS org,
    gen_random_uuid() AS step, gen_random_uuid() AS waiting_step, gen_random_uuid() AS instance, gen_random_uuid() AS pending`)
  const { run, waiting_run, org, step, waiting_step, instance, pending } = ids.rows[0]
  const actor = { actor: { actorType: 'user', actorId: 'starter' }, tenant: { organizationId: org }, actionContext: { requestId: run } }
  await db.query(`INSERT INTO workflow_runs VALUES
    ($1, 'running', $4, $3, 'starter', 'user'), ($2, 'running', $4, $3, 'starter', 'user')`,
  [run, waiting_run, org, actor])
  await db.query(`INSERT INTO workflow_step_runs VALUES
    ($1,$2,0,'completed','agent_task'), (gen_random_uuid(),$2,1,'pending','transform'),
    ($3,$4,0,'running','environment_launch')`, [step, run, waiting_step, waiting_run])
  await db.query(`INSERT INTO execution_environment_instances VALUES
    ($1,$2,$3,'ready'), ($4,NULL,NULL,'pending')`, [instance, waiting_run, waiting_step, pending])
  await db.query(`INSERT INTO queue_jobs (topic, payload, idempotency_key, status, attempt, error_message)
    VALUES ('execution.environment.allocate', $2, $1, 'dead', 3, 'EXECUTION_RUNNER_NOT_LOCAL')`,
  ['execution-environment:' + pending, { actorContext: actor, instanceId: pending }])
  const migration = await readFile(new URL('../prisma/historical-test-fixtures/20261121212500_execution_recovery_jobs/migration.sql', import.meta.url), 'utf8')
  await db.query(migration)
  await db.query(migration)
  const { rows } = await db.query('SELECT topic, payload, status, attempt, max_attempts FROM queue_jobs ORDER BY topic')
  assert.deepEqual(rows.map(row => row.topic), [
    'execution.environment.allocate', 'execution.environment.recover-allocation', 'workflow.environment.settle', 'workflow.run.execute',
  ])
  assert.equal(rows[0].status, 'dead')
  assert.equal(rows[0].attempt, 3)
  assert.equal(rows[1].status, 'pending')
  assert.deepEqual(rows[1].payload, { actorContext: actor, instanceId: pending })
  assert.deepEqual(rows[2].payload, { instanceId: instance })
  assert.deepEqual(rows[3].payload, { actorContext: actor, workflowRunId: run })
  // Older runs keep their execution context in the original queue payload.
  // Only a matching starter and organisation can supply that context.
  const continuationKey = `workflow-run:continue:${run}:${step}`
  const startKey = `workflow-run:start:${run}`
  await db.query('UPDATE workflow_runs SET execution_actor_context = NULL WHERE id = $1', [run])
  await db.query('DELETE FROM queue_jobs WHERE idempotency_key = $1', [continuationKey])
  await db.query(`INSERT INTO queue_jobs (topic, payload, idempotency_key)
    VALUES ('workflow.run.execute', $1, $2)`, [{ workflowRunId: run }, startKey])
  for (const mismatched of [
    { ...actor, actor: { ...actor.actor, actorId: 'other' } },
    { ...actor, tenant: { organizationId: waiting_run } },
  ]) {
    await db.query('UPDATE queue_jobs SET payload = $1 WHERE idempotency_key = $2',
      [{ workflowRunId: run, actorContext: mismatched }, startKey])
    await db.query(migration)
    assert.equal((await db.query('SELECT id FROM queue_jobs WHERE idempotency_key = $1', [continuationKey])).rowCount, 0)
  }
  await db.query('UPDATE queue_jobs SET payload = $1 WHERE idempotency_key = $2',
    [{ workflowRunId: run, actorContext: actor }, startKey])
  await db.query(migration)
  const restored = await db.query('SELECT payload FROM queue_jobs WHERE idempotency_key = $1', [continuationKey])
  assert.deepEqual(restored.rows.map(row => row.payload), [{ workflowRunId: run, actorContext: actor }])
  // A blocked successor, a cancelled parent and an instance with a lease
  // each have a different owner for the next decision.
  await db.query("DELETE FROM queue_jobs WHERE topic <> 'execution.environment.allocate'")
  await db.query("UPDATE queue_jobs SET status = 'dead'")
  await db.query("UPDATE workflow_step_runs SET status = 'blocked' WHERE sequence = 1")
  await db.query("UPDATE workflow_runs SET status = 'cancelled' WHERE id = $1", [waiting_run])
  await db.query('INSERT INTO execution_leases VALUES ($1)', [pending])
  await db.query(migration)
  assert.deepEqual((await db.query('SELECT status FROM queue_jobs')).rows, [{ status: 'dead' }])
  await db.query('ROLLBACK')
})
