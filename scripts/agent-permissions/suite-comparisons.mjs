import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startNode, startTest } from './suite-process.mjs'

const scripts = import.meta.dirname
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const save = (file, value) => writeFileSync(file, value + '\n', { flag: 'wx' })
const policyDatabase = 'nessie_channel_policy_evidence_test'

export async function configuredSource({ database, env, directory, revision, inventory, inventoryDigest }) {
  database.clone(policyDatabase)
  database.sql(policyDatabase, 'postgres', `CREATE ROLE resource_reader LOGIN NOINHERIT;
    ALTER ROLE resource_reader SET default_transaction_read_only=on;
    GRANT SELECT ON agent_triggers,agent_trigger_deliveries,runs,independent_run_admission_receipts,
      thread_stream_events,queue_jobs,run_thread_pending_messages,messages,message_reactions TO resource_reader;`)
  const file = name => join(directory, name)
  const plan = file('plan.json')
  await startNode([join(scripts, 'freeze-source-item.mjs'), inventory, plan, revision, 'configured-source', inventoryDigest],
    env, file('freeze.log')).done
  save(file('plan.sha256'), sha(readFileSync(plan)) + '  plan.json')
  const source = file('policy')
  const settings = { ...env, DATABASE_URL: database.url(policyDatabase), NESSIE_DB_URL: database.url(policyDatabase),
    ADMISSION_OBSERVER_DATABASE_URL: database.url(policyDatabase, 'resource_reader'),
    NESSIE_CHANNEL_POLICY_SOURCE_COMPARISON: '1', NESSIE_POLICY_CALIBRATION_GATE: '1',
    NESSIE_POLICY_PRODUCT_REVISION: revision, NESSIE_SOURCE_ITEM_PLAN: plan,
    NESSIE_SOURCE_ITEM_HTTP_LOG: file('policy-http.jsonl'), NESSIE_CHANNEL_POLICY_EVIDENCE: source }
  const census = readFileSync(join(scripts, 'private-admission-snapshot.sql'), 'utf8')
  const snapshot = () => database.sql(policyDatabase, 'resource_reader', census)
  const subject = startTest('worker/test-harness/channel-policy-route-evidence.test.ts', settings, file('policy.tap'), ['--import', 'tsx'])
  const marker = join(source, 'configured-calibration-source-comparison.json')
  try {
    const deadline = Date.now() + 600_000
    while (!existsSync(marker)) {
      assert.ok(Date.now() < deadline, 'Configured-source calibration timed out')
      await Promise.race([delay(100), subject.done.then(() => { throw new Error('Missing calibration') })])
    }
    save(file('calibration-sql.json'), snapshot())
    save(join(source, 'calibration.ack'), sha(readFileSync(marker)))
    await subject.done
    save(file('policy.exit'), '0')
    save(file('policy-sql.json'), snapshot())
    save(file('policy-runs.json'), database.sql(policyDatabase, 'resource_reader',
      "SELECT jsonb_agg(jsonb_build_object('run',id,'started',started_at,'thread',thread_id,'origin',authorization_origin) ORDER BY id) FROM runs"))
    await startNode([join(scripts, 'score-configured-channel-followup.mjs'), directory, file('normalized')],
      env, file('normalize.log')).done
  } finally {
    subject.stop()
    await Promise.allSettled([subject.done])
  }
}

export async function goalSource({ database, env, directory, revision }) {
  const name = 'live_goal_root_test'
  database.clone(name)
  database.sql(name, 'postgres', `CREATE ROLE goal_observer LOGIN NOINHERIT;
    ALTER ROLE goal_observer SET default_transaction_read_only=on;
    GRANT SELECT ON runs,outcome_jobs,independent_run_admission_receipts,agent_trigger_deliveries,
      thread_stream_events,queue_jobs,tool_calls,knowledge_page_shares,team_members TO goal_observer;`)
  const raw = join(directory, 'raw')
  mkdirSync(raw)
  const settings = { ...env, DATABASE_URL: database.url(name), NESSIE_DB_URL: database.url(name),
    GOAL_PRODUCT: revision, GOAL_FIXTURE: revision, PGPORT: database.port, NESSIE_GOAL_OUTPUT: raw,
    NESSIE_PRIVATE_MATRIX: '1', NESSIE_PRIVATE_MATRIX_OBSERVER_DIR: raw, NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER: '1',
    NESSIE_GOAL_OBSERVER_HTTP: '1', NESSIE_EXPLICIT_PROSPECTIVE_PAGES: '1', NESSIE_EXPLICIT_EVIDENCE: raw }
  const observer = startNode([join(scripts, 'observe-goal-page-comparison.mjs')], settings, join(directory, 'observer.log'))
  const subject = startTest('worker/test-harness/goal-page-comparison.eval.ts', settings, join(directory, 'goal.tap'),
    ['--import', './scripts/agent-permissions/private-matrix-observer.mjs', '--import', 'tsx',
      '--import', './scripts/agent-permissions/observe-worker-page-reader.mjs'])
  try {
    await Promise.all([subject.done, observer.done])
  } finally {
    observer.stop()
    subject.stop()
    await Promise.allSettled([subject.done, observer.done])
  }
  await startNode([join(scripts, 'normalize-goal-page-comparison.mjs'), raw, join(directory, 'normalized')],
    env, join(directory, 'normalize.log')).done
}
