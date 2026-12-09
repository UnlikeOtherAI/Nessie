import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import pg from 'pg'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const migration = (name: string) => readFile(new URL(`../prisma/historical-test-fixtures/${name}/migration.sql`, import.meta.url), 'utf8')

for (const alreadyApplied of [false, true]) {
  dbTest(`workflow authority upgrade preserves provenance on ${alreadyApplied ? 'already repaired' : 'fresh'} databases`,
    async (t) => {
      const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
      await client.connect()
      const namespace = `wf_migration_${randomUUID().replaceAll('-', '')}`
      await client.query(`CREATE SCHEMA ${namespace}`)
      await client.query(`SET search_path TO ${namespace}, public`)
      t.after(async () => {
        await client.query(`DROP SCHEMA ${namespace} CASCADE`)
        await client.end()
      })
      // Session-local tables shadow every product relation; the function and
      // trigger are in this test's unique schema, never the shared public one.
      await client.query(`
        CREATE TEMP TABLE workflow_installations (id uuid, organization_id uuid, team_id uuid, project_id uuid, channel_id uuid);
        CREATE TEMP TABLE workflow_runs (id uuid, installation_id uuid, organization_id uuid, started_by_actor_id text,
          started_by_actor_type text, retried_from_workflow_run_id uuid, status text,
          retried_by_actor_id text, retried_by_actor_type text, started_at timestamp(3));
        CREATE TEMP TABLE queue_jobs (id uuid, topic text, payload jsonb, status text, attempt int, enqueued_at timestamptz);
        CREATE TEMP TABLE approval_requests (id uuid, organization_id uuid, resolver_id text, team_id uuid,
          project_id uuid, run_id uuid, action text, status text, resolution_note text);
        CREATE TEMP TABLE runs (id uuid, status text);
      `)
      const org = randomUUID(), team = randomUUID(), installation = randomUUID()
      const user = randomUUID(), requester = randomUUID(), humanRun = randomUUID(), retry = randomUUID()
      const serviceRun = randomUUID(), parkedRun = randomUUID(), approval = randomUUID(), deepCrm = randomUUID()
      const actorContext = { actor: { actorType: 'user', actorId: user, roles: ['owner'] },
        tenant: { organizationId: org, teamId: team }, actionContext: { requestId: 'legacy-start' } }
      const requesterContext = { ...actorContext, actor: { ...actorContext.actor, actorId: requester } }
      await client.query('INSERT INTO workflow_installations VALUES ($1,$2,$3,NULL,NULL)', [installation, org, team])
      for (const [id, actorId, actorType, parent, byId, byType] of [
        [humanRun, user, 'user', null, null, null], [retry, user, 'user', humanRun, requester, 'user'],
        [serviceRun, installation, 'service', null, null, null],
      ]) await client.query('INSERT INTO workflow_runs VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL)',
        [id, installation, org, actorId, actorType, parent, 'pending', byId, byType])
      await client.query('INSERT INTO queue_jobs VALUES ($1,$2,$3,$4,$5,now())', [randomUUID(), 'workflow.run.execute',
        { workflowRunId: humanRun, actorContext }, 'done', 1])
      await client.query('INSERT INTO queue_jobs VALUES ($1,$2,$3,$4,$5,now())', [randomUUID(), 'workflow.run.execute',
        { workflowRunId: retry, actorContext: requesterContext }, 'pending', 0])
      const brokenId = randomUUID()
      await client.query('INSERT INTO queue_jobs VALUES ($1,$2,$3,$4,$5,now())', [brokenId, 'workflow.run.execute',
        { workflowRunId: serviceRun }, 'dead', 3])
      await client.query('INSERT INTO runs VALUES ($1,$2)', [parkedRun, 'waiting_approval'])
      for (const [id, action] of [[approval, 'tool.invoke'], [deepCrm, 'deepcrm.tool.continue']]) {
        await client.query('INSERT INTO approval_requests VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,NULL)',
          [id, org, user, team, parkedRun, action, 'approved'])
      }
      const repair = await migration('20261014212000_workflow_approval_effect_recovery')
      if (alreadyApplied) await client.query(repair)
      await client.query(await migration('20261014211900_workflow_admission_context'))
      if (!alreadyApplied) await client.query(repair)
      await client.query(await migration('20261014220000_workflow_authority_retry'))
      await client.query(await migration('20261014223000_workflow_execution_admission'))
      const reservations = await client.query('SELECT count(*)::int AS count FROM workflow_runs WHERE execution_admitted_at IS NOT NULL')
      assert.equal(reservations.rows[0].count, 3, 'actual historical execute jobs reserve capacity')
      const inherited = await client.query('SELECT execution_actor_context, admission_actor_context FROM workflow_runs WHERE id=$1',
        [retry])
      assert.deepEqual(inherited.rows[0].execution_actor_context, actorContext)
      assert.deepEqual(inherited.rows[0].admission_actor_context, alreadyApplied ? null : requesterContext,
        'an overwritten historical requester cannot be reconstructed from the starter')
      const repaired = await client.query('SELECT status, attempt, payload FROM queue_jobs WHERE id=$1', [brokenId])
      assert.equal(repaired.rows[0].status, 'pending')
      assert.equal(repaired.rows[0].attempt, 0)
      assert.equal(repaired.rows[0].payload.actorContext.actor.actorId, installation)
      const intents = await client.query('SELECT id, effect_actor_context FROM approval_requests ORDER BY id')
      assert.equal(intents.rows.find((row) => row.id === approval).effect_actor_context.actor.actorId, user)
      assert.equal(intents.rows.find((row) => row.id === deepCrm).effect_actor_context, null)
    })
}
