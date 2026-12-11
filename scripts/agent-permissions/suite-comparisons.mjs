import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startNode, startProcess, startTest, waitForFile } from './suite-process.mjs'
import { weeklyMatrixCase } from '../../api/test/fixtures/weekly-publication-cases.mjs'

const scripts = import.meta.dirname
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const save = (file, value) => writeFileSync(file, value + '\n', { flag: 'wx' })
const policyDatabase = 'nessie_channel_policy_evidence_test'

export async function conversationPages({ database, env, directory, revision, inventory, inventoryDigest }) {
  const name = 'ordinary_chat_variations_test'
  database.clone(name)
  database.sql(name, 'postgres', `CREATE ROLE conversation_reader LOGIN NOINHERIT;
    ALTER ROLE conversation_reader SET default_transaction_read_only=on;
    GRANT SELECT ON runs,agent_trigger_deliveries,agent_triggers,independent_run_admission_receipts,
      thread_stream_events,tool_calls,task_events,knowledge_space_members TO conversation_reader;`)
  const raw = join(directory, 'raw')
  const independent = join(raw, 'observer')
  mkdirSync(independent, { recursive: true, mode: 0o700 })
  const url = new URL(database.url(name))
  url.searchParams.set('connection_limit', '12')
  url.searchParams.set('pool_timeout', '120')
  const settings = { ...env, DATABASE_URL: url.href, NESSIE_DB_URL: url.href, NESSIE_DB_POOL_MAX: '12',
    ORDINARY_CHAT_WIDTH: '50', ORDINARY_CHAT_PRODUCT: revision, ORDINARY_CHAT_FIXTURE: revision, ORDINARY_CHAT_OUTPUT: raw,
    ORDINARY_CHAT_INVENTORY_SHA256: inventoryDigest,
    NESSIE_CHAT_VARIATIONS: '1', NESSIE_CHAT_BULK_OBSERVER: '1', NESSIE_CHAT_PAIRED_OBSERVER: '1',
    NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER: '1',
    NESSIE_PRIVATE_MATRIX: '1', NESSIE_PRIVATE_MATRIX_OBSERVER_DIR: independent }
  const python = process.platform === 'win32' ? 'python' : 'python3'
  const subject = startTest('worker/test-harness/ordinary-chat-variations.eval.mjs', settings, join(directory, 'result.tap'),
    ['--import', 'tsx', '--import', './scripts/agent-permissions/private-matrix-observer.mjs',
      '--import', './scripts/agent-permissions/observe-bulk-trigger-native.mjs',
      '--import', './scripts/agent-permissions/observe-chat-physical-starts.mjs'])
  let observer
  try {
    const planFile = join(raw, 'plan.json')
    await waitForFile(planFile, subject)
    const bytes = readFileSync(planFile)
    const plan = JSON.parse(bytes)
    assert.deepEqual([plan.product, plan.fixture, plan.inventorySha256], [revision, revision, inventoryDigest])
    const digest = sha(bytes)
    save(join(directory, 'plan.sha256'), digest)
    observer = startProcess(python, [join(scripts, 'collect-chat-steer-contributors.py'), database.container,
      raw, '--database', name], env, join(directory, 'observer.log'))
    await Promise.all([observer.done, subject.done])
    assert.equal(sha(readFileSync(planFile)), digest, 'Conversation plan changed during measurement')
  } finally {
    observer?.stop()
    subject.stop()
    await Promise.allSettled(observer ? [subject.done, observer.done] : [subject.done])
  }
  await startProcess(python, ['docs/testing/agent-permissions/replay-chat-variations.py', raw,
    join(directory, 'normalized'), '--candidate', revision, inventory, inventoryDigest,
    '--selection', join(scripts, 'conversation-page-keys.json')], env, join(directory, 'normalize.log')).done
}

export async function configuredSource({ database, env, directory, revision, inventory, inventoryDigest }) {
  database.clone(policyDatabase)
  const readGrant = `GRANT SELECT ON agent_triggers,agent_trigger_deliveries,runs,independent_run_admission_receipts,
    thread_stream_events,queue_jobs,run_thread_pending_messages,messages,message_reactions TO resource_reader;`
  database.sql(policyDatabase, 'postgres', `CREATE ROLE resource_reader LOGIN NOINHERIT;
    ALTER ROLE resource_reader SET default_transaction_read_only=on; ${readGrant}`)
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
  const entry = 'worker/test-harness/channel-policy-route-evidence.test.ts'
  const subject = startTest(entry, settings, file('policy.tap'), ['--import', 'tsx'])
  const marker = join(source, 'configured-calibration-source-comparison.json')
  try {
    await waitForFile(marker, subject)
    save(file('calibration-sql.json'), snapshot())
    save(join(source, 'calibration.ack'), sha(readFileSync(marker)))
    await subject.done
    save(file('policy.exit'), '0')
    save(file('policy-sql.json'), snapshot())
    save(file('policy-runs.json'), database.sql(policyDatabase, 'resource_reader',
      "SELECT jsonb_agg(jsonb_build_object('run',id,'started',started_at,'thread',thread_id,'origin',authorization_origin) ORDER BY id) FROM runs"))
    const retry = file('retry')
    const db = 'nessie_channel_policy_retry_test'
    mkdirSync(retry)
    database.clone(db)
    database.sql(db, 'postgres', readGrant)
    await startTest(entry, { ...settings, DATABASE_URL: database.url(db), NESSIE_DB_URL: database.url(db),
      ADMISSION_OBSERVER_DATABASE_URL: database.url(db, 'resource_reader'),
      NESSIE_CHANNEL_POLICY_EVIDENCE: join(retry, 'policy'), NESSIE_SOURCE_ITEM_HTTP_LOG: join(retry, 'policy-http.jsonl'),
      NESSIE_POLICY_CALIBRATION_GATE: '0', NESSIE_CHANNEL_POLICY_RETRY_PROBE: '1' },
    join(retry, 'policy.tap'), ['--import', 'tsx']).done
    save(join(retry, 'policy-sql.json'), database.sql(db, 'resource_reader', census))
    await startNode([join(scripts, 'score-configured-channel-followup.mjs'), directory, file('normalized'), retry],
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

export async function weeklyRecipients({ database, env, directory, revision, inventory, inventoryDigest }) {
  const name = weeklyMatrixCase.database
  const role = 'weekly_observer_recipient'
  database.clone(name)
  database.sql(name, 'postgres', `CREATE ROLE weekly_observer_recipient LOGIN NOINHERIT;
    ALTER ROLE weekly_observer_recipient SET default_transaction_read_only=on;
    GRANT SELECT ON threads, channels, channel_members, messages, tasks, task_comments, weekly_projection_grants,
      agent_trigger_deliveries, agent_access_credentials, runs, independent_run_admission_receipts,
      thread_stream_events, queue_jobs TO weekly_observer_recipient;`)
  const file = name => join(directory, name)
  mkdirSync(file('exchange'))
  mkdirSync(file('wire'), { mode: 0o700 })
  const settings = { ...env, DATABASE_URL: database.url(name), NESSIE_WEEKLY_MATRIX: '1',
    NESSIE_WEEKLY_PRODUCT_REVISION: revision, NESSIE_WEEKLY_INVENTORY_PATH: inventory,
    NESSIE_WEEKLY_INVENTORY_SHA256: inventoryDigest, NESSIE_WEEKLY_OBSERVER_DIR: file('exchange'),
    NESSIE_WEEKLY_WIRE_DIR: file('wire') }
  const subject = startTest('api/test/fixtures/weekly-publication.product.test.mjs', settings,
    file('result.tap'), ['--import', 'tsx'])
  const planFile = file('ready-plan.json')
  let observer
  try {
    await waitForFile(planFile, subject)
    const bytes = readFileSync(planFile)
    const plan = JSON.parse(bytes)
    assert.deepEqual([plan.sourceRevision, plan.inventorySha256, plan.database, plan.role],
      [revision, inventoryDigest, name, role])
    const url = new URL(database.url(name, role))
    url.search = ''
    observer = startNode([join(scripts, 'observe-weekly-recipient-matrix.mjs'), planFile, sha(bytes),
      file('exchange'), file('observer')], { ...env, NESSIE_WEEKLY_OBSERVER_DATABASE_URL: url.href },
    file('observer.log'))
    await Promise.all([subject.done, observer.done])
  } finally {
    subject.stop()
    observer?.stop()
    await Promise.allSettled(observer ? [subject.done, observer.done] : [subject.done])
  }
  await startNode([join(scripts, 'score-weekly-evidence.mjs'), directory, file('observer'), inventory,
    file('normalized'), revision, inventoryDigest], env, file('normalize.log')).done
}

export async function memberPage({ database, env, directory, revision, inventory, inventoryDigest }) {
  const name = 'member_page_test'
  database.clone(name)
  database.sql(name, 'postgres', `CREATE ROLE member_page_observer LOGIN NOINHERIT;
    ALTER ROLE member_page_observer SET default_transaction_read_only=on;
    GRANT SELECT ON runs, threads, channels, independent_run_admission_receipts, thread_stream_events,
      team_members, knowledge_space_members, knowledge_pages, knowledge_page_versions TO member_page_observer;`)
  const raw = join(directory, 'raw')
  mkdirSync(raw, { mode: 0o700 })
  const settings = { ...env, DATABASE_URL: database.url(name), NESSIE_DB_URL: database.url(name), PGPORT: database.port,
    MEMBER_PAGE_PRODUCT: revision, MEMBER_PAGE_FIXTURE: revision, MEMBER_PAGE_OUTPUT: raw,
    NESSIE_PRIVATE_MATRIX: '1', NESSIE_PRIVATE_MATRIX_OBSERVER_DIR: raw, NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER: '1',
    NESSIE_CHAT_BULK_OBSERVER: '1', NESSIE_EXPLICIT_PROSPECTIVE_PAGES: '1', NESSIE_EXPLICIT_EVIDENCE: raw }
  await startTest('worker/test-harness/member-page-read.eval.mjs', settings, join(directory, 'result.tap'),
    ['--import', './scripts/agent-permissions/private-matrix-observer.mjs', '--import', 'tsx',
      '--import', './scripts/agent-permissions/observe-chat-physical-starts.mjs',
      '--import', './scripts/agent-permissions/observe-worker-page-reader.mjs',
      '--import', './scripts/agent-permissions/observe-member-page.mjs']).done
  await startNode([join(scripts, 'replay-member-page.mjs'), '--candidate', revision, inventory, inventoryDigest,
    raw, join(directory, 'normalized')], env, join(directory, 'normalize.log'), { exitCodes: [0, 2] }).done
}
