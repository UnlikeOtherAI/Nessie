import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startNode, startTest, waitForFile } from './suite-process.mjs'

const scripts = import.meta.dirname
const databaseName = 'nested_resource_evidence_test'
const role = 'resource_reader'
const processorRuns = `SELECT coalesce(jsonb_agg(jsonb_build_object('run', r.id, 'started', r.started_at,
  'thread', r.thread_id, 'origin', r.authorization_origin, 'controller', r.task_set_controller_delivery_id,
  'item', a.item_id, 'attempt', a.id, 'set', i.task_set_id) ORDER BY r.id), '[]')
  FROM runs r LEFT JOIN task_set_attempts a ON a.run_id = r.id LEFT JOIN task_set_items i ON i.id = a.item_id`

export async function assignedItem({ database, env, directory, revision, inventory, inventoryDigest }) {
  database.clone(databaseName)
  database.sql(databaseName, 'postgres', `GRANT SELECT ON agent_triggers, agent_trigger_deliveries, runs,
    independent_run_admission_receipts, thread_stream_events, queue_jobs, run_thread_pending_messages,
    messages, message_reactions, task_set_attempts, task_set_items TO resource_reader`)
  const driver = join(directory, 'driver')
  const observed = join(directory, 'observed')
  const release = join(directory, 'release')
  for (const dir of [driver, observed, release]) mkdirSync(dir, { mode: 0o700 })
  const plan = join(driver, 'plan.json')
  const collector = join(scripts, 'observe-assigned-processor.mjs')
  const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
  await startNode([join(scripts, 'freeze-source-item.mjs'), inventory, plan, revision, 'processor-entry', inventoryDigest],
    env, join(directory, 'freeze.log')).done
  const digest = hash(plan)
  copyFileSync(plan, join(directory, 'plan.json'))
  writeFileSync(join(directory, 'plan.sha256'), digest + '  plan.json\n', { flag: 'wx' })
  copyFileSync(collector, join(observed, 'observe-assigned-processor.mjs'))
  const settings = { ...env, DATABASE_URL: database.url(databaseName), NESSIE_DB_URL: database.url(databaseName),
    NESSIE_ITEM_CANDIDATE: revision, NESSIE_ITEM_DEBUG_OBSERVER: '1', NESSIE_SOURCE_ITEM_PLAN: plan,
    NESSIE_ITEM_OUTPUT: driver, NESSIE_ITEM_RELEASE: release, NESSIE_SOURCE_ITEM_HTTP_LOG: join(driver, 'item-http.jsonl') }
  const test = startTest('worker/test-harness/frozen-assigned-item.test.mjs', settings, join(directory, 'result.tap'),
    ['--inspect=127.0.0.1:0', '--import', 'tsx'])
  const observer = startNode([collector], { ...env, NESSIE_ITEM_OBSERVATIONS: observed, NESSIE_ITEM_OUTPUT: driver,
    NESSIE_ITEM_RELEASE: release, NESSIE_ITEM_SUBJECT_PID: String(test.pid) }, join(directory, 'observer.log'))
  const census = readFileSync(join(scripts, 'private-admission-snapshot.sql'), 'utf8')
  const capture = (file, statement) => {
    const temporary = file + '.tmp'
    writeFileSync(temporary, database.sql(databaseName, role, statement) + '\n', { flag: 'wx' })
    renameSync(temporary, file)
  }
  try {
    const calibrated = waitForFile(join(driver, 'calibrated.ready'), test)
    await Promise.race([calibrated, observer.done.then(() => { throw new Error('Observer ended before calibration') })])
    capture(join(observed, 'item-first-start-sql.json'), census)
    await Promise.all([test.done, observer.done])
    assert.equal(hash(plan), digest, 'Assigned-item plan changed during measurement')
    capture(join(directory, 'item-sql.json'), census)
    capture(join(directory, 'item-runs.json'), processorRuns)
  } finally {
    test.stop()
    observer.stop()
    await Promise.allSettled([test.done, observer.done])
  }
  for (const name of ['item-http.jsonl', 'item-events.jsonl']) copyFileSync(join(driver, name), join(directory, name))
  await startNode([join(scripts, 'reconcile-source-item.mjs'), directory, join(directory, 'normalized'),
    inventory, inventoryDigest, revision], env, join(directory, 'normalize.log')).done
}
