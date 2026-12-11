import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openGoalProviderProxy } from './goal-provider-observer-proxy.mjs'

const output = process.env.NESSIE_GOAL_OUTPUT
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const save = (name, data) => writeFileSync(join(output, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const read = name => readFileSync(join(output, name))
const { Client } = createRequire(import.meta.url)('pg')
assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
const sql = new Client({ host: '127.0.0.1', database: 'live_goal_root_test', user: 'goal_observer',
  options: '-c default_transaction_read_only=on', statement_timeout: 5000 })
const wire = []
sql.on('notification', ({ payload }) => {
  const data = JSON.parse(payload)
  if (data.kind === 'sse' && data.event === 'stream.start') wire.push(data)
})
const proxy = await openGoalProviderProxy('http://127.0.0.1:0', ({ label, ordinal, bytes }) => {
  writeFileSync(join(output, label + '-provider-' + ordinal + '.json'), bytes, { flag: 'wx' })
})
const rows = async (query, args) => (await sql.query(query, args)).rows
async function marker(name, observe) {
  const deadline = Date.now() + 150000
  let bytes
  while (Date.now() < deadline) {
    try { bytes = read(name + '.json'); break } catch (error) { if (error.code !== 'ENOENT') throw error }
    await delay(150)
  }
  assert.ok(bytes, 'Missing ' + name)
  await sql.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const evidence = await observe(JSON.parse(bytes))
    save(name + '-snapshot.json', { observedAt: new Date().toISOString(), markerSha256: sha(bytes), ...evidence })
  } finally { await sql.query('ROLLBACK') }
  proxy.check()
  writeFileSync(join(output, name + '.ack'), sha(bytes), { flag: 'wx' })
}
let plan
async function snapshot(threadId) {
  const { userId, teamId } = plan.scope
  const runs = await rows(`SELECT r.id,r.thread_id,r.status,r.continuation_of_run_id AS parent,
    r.goal_budget_root_run_id AS budget_root,r.goal_owner_id,r.goal_revision,r.trigger_id,r.trigger_delivery_id,
    r.authorization_origin #>> '{actor,actorId}' AS actor,r.authorization_origin #>> '{tenant,teamId}' AS team,
    p.verified,p.nested_lineage,p.trigger_delivery_ids,o.root_run_id,o.requester_user_id,o.origin_thread_id,
    d.id AS occurrence,d.trigger_id AS root_trigger,d.source,d.payload->>'actorId' AS invoker,
    q.id AS queue_id,q.payload #>> '{actorContext,actor,actorId}' AS queue_actor
    FROM runs r LEFT JOIN independent_run_admission_receipts p ON p.run_id=r.id
    LEFT JOIN outcome_jobs o ON o.id=r.goal_owner_id
    LEFT JOIN agent_trigger_deliveries d ON d.id=ANY(p.trigger_delivery_ids)
    LEFT JOIN queue_jobs q ON q.topic='run.execute' AND q.payload->>'runId'=r.id::text
    WHERE r.thread_id=$1 ORDER BY r.created_at`, [threadId])
  const starts = await rows(`SELECT id::text AS seq,data->>'runId' AS run FROM thread_stream_events
    WHERE thread_id=$1 AND event_name='stream.start' ORDER BY id`, [threadId])
  const tools = await rows(`SELECT t.id,t.run_id,t.input_summary,t.output_preview,t.success FROM tool_calls t
    JOIN runs r ON r.id=t.run_id WHERE r.thread_id=$1 AND t.tool_name='kb_page_read'`, [threadId])
  const shares = await rows(`SELECT id,page_id,grantee_user_id,granted_by_user_id,access FROM knowledge_page_shares
    WHERE page_id=$1 AND grantee_user_id=$2`, [plan.pageId, userId])
  const member = await rows('SELECT role FROM team_members WHERE team_id=$1 AND user_id=$2', [teamId, userId])
  return { runs, starts, tools, shares, member, wire: wire.filter(event => event.threadId === threadId) }
}
try {
  await sql.connect()
  await sql.query('LISTEN nessie_realtime')
  save('provider-origin.tmp', { origin: proxy.origin })
  renameSync(join(output, 'provider-origin.tmp'), join(output, 'provider-origin.json'))
  await marker('plan', async data => {
    plan = data
    const ids = Object.values(plan.attempts).flatMap(Object.values)
    assert.equal(new Set(ids).size, 4)
    proxy.route(plan.provider)
    const [role] = await rows(`SELECT current_user, current_setting('transaction_read_only') AS readonly,
      bool_and(has_table_privilege(current_user,oid,'SELECT') AND
      NOT has_table_privilege(current_user,oid,'INSERT,UPDATE,DELETE,TRUNCATE')) AS select_only
      FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND has_table_privilege(current_user,oid,'SELECT')`)
    assert.deepEqual(role, { current_user: 'goal_observer', readonly: 'on', select_only: true })
    const baselines = []
    for (const lane of [plan.calibration, ...Object.values(plan.threads)]) {
      const state = await snapshot(lane.threadId)
      assert.deepEqual([state.runs, state.starts, state.shares], [[], [], []])
      baselines.push(state)
    }
    const roles = { apiDecision: 'HTTP 200', apiEffect: 'Shared fixture document contents',
      agentDecision: 'allowed page gate', agentEffect: 'Shared fixture document contents',
      start: '1 physical start', admission: '1 verified explicit occurrence' }
    const observers = Object.fromEntries(Object.keys(roles).map(role => [role, 'goal-page-' + role]))
    const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
    const row = { ...Object.fromEntries(axes.map((axis, i) => [axis, plan.key[i]])), team: plan.scope.teamId,
      fixtureRevision: plan.versionId, observers }
    for (const arm of ['allow', 'deny']) {
      row[arm] = { attempts: plan.attempts[arm], targets: { api: plan.pageId, agent: plan.pageId },
        starts: 1, principal: plan.scope.userId, taskScope: plan.threads[arm].threadId,
        grantRevision: arm === 'allow' ? 'person-page-share' : 'person-page-share-withdrawn',
        signals: { api: arm === 'allow' ? 'HTTP 200' : 'HTTP 403', agent: arm === 'allow' ? 'page returned'
          : 'You do not have access to this knowledge page.' }, expectedDigest: sha(plan.marker),
        lineage: { responsible: plan.scope.userId, invokedBy: plan.scope.userId, principal: plan.scope.userId,
          configuredBy: null, source: 'explicit_human_start' } }
    }
    save('scorer-plan.json', { build: plan.product, cases: [row], observers: Object.fromEntries(
      Object.entries(roles).map(([role, calibration]) => [observers[role], { role, calibrationDigest: sha(calibration) }])) })
    return { role, baselines }
  })
  await marker('control-ready', async ({ id }) => {
    const state = await snapshot(plan.calibration.threadId)
    assert.equal(state.runs[0].id, id)
    proxy.permit(id, 'control')
    return state
  })
  await marker('control-complete', () => snapshot(plan.calibration.threadId))
  for (const arm of ['allow', 'deny']) {
    const thread = plan.threads[arm].threadId
    await marker(arm + '-root', async ({ id }) => {
      const state = await snapshot(thread)
      assert.equal(state.runs[0].id, id)
      proxy.permit(id, arm + '-root')
      return state
    })
    await marker(arm + '-admitted', async ({ runId, queueJobId }) => {
      const state = await snapshot(thread)
      const [root, next] = state.runs
      assert.deepEqual([next.id, next.parent, next.verified, next.queue_id, next.root_run_id, next.origin_thread_id],
        [runId, root.id, true, queueJobId, root.id, thread])
      assert.equal(state.starts.filter(start => start.run === next.id).length, 0)
      proxy.permit(runId, arm)
      return state
    })
    await marker(arm + '-grant', () => snapshot(thread))
    await marker(arm + '-complete', () => snapshot(thread))
  }
} finally {
  await Promise.allSettled([proxy.close(), sql.end()])
}
