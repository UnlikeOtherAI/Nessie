import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const [subject, output, fixture] = process.argv.slice(2)
assert.ok(output && existsSync(output))
const product = '16da9b4f5e80b5a32857de42d9c575822ef1df6d'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), fixture)
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
assert.ok(git('diff', '--name-only', product, fixture).split('\n').every(path =>
  /^(?:worker\/test-harness\/|api\/test\/|scripts\/agent-permissions\/|docs\/testing\/)/.test(path)))
const port = Number(process.env.NESSIE_RECIPIENT_OBSERVER_PORT)
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535)
const { Client } = createRequire(join(process.cwd(), 'package.json'))('pg')
const connection = { host: '127.0.0.1', port, user: 'recipient_observer', database: 'utility_outputs_test',
  connectionTimeoutMillis: 5000, statement_timeout: 6000, options: '-c default_transaction_read_only=on' }
const receiver = new Client(connection)
const sql = new Client(connection)
const notifications = []
const sha = data => createHash('sha256').update(data).digest('hex')
const stored = (name, value) => {
  const bytes = JSON.stringify(value, null, 2) + '\n'
  writeFileSync(join(output, name), bytes, { flag: 'wx', mode: 0o600 })
  return sha(bytes)
}
receiver.on('notification', ({ channel, payload }) => {
  if (channel !== 'nessie_realtime') return
  const event = JSON.parse(payload)
  if (event.kind !== 'sse' || event.event !== 'stream.start') return
  notifications.push({ sequence: String(event.sequence), threadId: event.threadId, runId: event.data?.runId,
    observedAt: new Date().toISOString(), payloadSha256: sha(payload) })
})
const waitMarker = async path => {
  const deadline = Date.now() + 480_000
  while (Date.now() < deadline) {
    if (existsSync(path)) return readFileSync(path)
    await setTimeout(300)
  }
  throw new Error('Timed out awaiting exact recipient stage')
}
const phases = ['calibration-before', 'calibration-after', 'recipient-before', 'recipient-after']
let original
try {
  await receiver.connect()
  await sql.connect()
  await receiver.query('LISTEN nessie_realtime')
  for (const phase of phases) {
    const marker = await waitMarker(join(subject, phase + '.json'))
    const { build, phase: name, scope } = JSON.parse(marker)
    assert.deepEqual([build, name], [fixture, phase])
    const key = [scope.organizationId, scope.teamId, scope.channelId]
    if (original) assert.deepEqual(key, original)
    else original = key
    await sql.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const { rows: [identity] } = await sql.query(`SELECT current_database() database,current_user role,
      current_setting('transaction_read_only') read_only, statement_timestamp() at,
      EXISTS(SELECT 1 FROM unnest(ARRAY['runs','threads','channels','thread_stream_events',
        'agent_trigger_deliveries','independent_run_admission_receipts','queue_jobs','user_alerts']) table_name(name)
      WHERE has_table_privilege(current_user,'public.'||name,'INSERT,UPDATE,DELETE,TRUNCATE')) can_write`)
    assert.deepEqual([identity.database, identity.role, identity.read_only, identity.can_write],
      ['utility_outputs_test', 'recipient_observer', 'on', false])
    const { rows: [room] } = await sql.query(`SELECT id FROM public.channels WHERE id=$1::uuid AND organization_id=$2::uuid
      AND team_id=$3::uuid`, [scope.channelId, scope.organizationId, scope.teamId])
    assert.equal(room?.id, scope.channelId)
    const { rows: runs } = await sql.query(`SELECT r.id,r.thread_id AS "threadId",r.status,r.started_at,r.finished_at,
      d.id delivery,d.trigger_id,d.source,a.verified FROM public.runs r JOIN public.threads t ON t.id=r.thread_id
      JOIN public.channels c ON c.id=t.channel_id LEFT JOIN public.agent_trigger_deliveries d ON d.id=r.trigger_delivery_id
      LEFT JOIN public.independent_run_admission_receipts a ON a.run_id=r.id
      WHERE (c.id=$1::uuid AND c.organization_id=$2::uuid) OR (t.id=$3::uuid AND c.organization_id=$4::uuid)
      ORDER BY r.id`, [scope.channelId, scope.organizationId, scope.workflowThreadId ?? null, scope.relatedOrganizationId ?? null])
    const { rows: starts } = await sql.query(`SELECT e.id::text sequence,e.thread_id AS "threadId",
      e.data->>'runId' AS "runId",e.created_at FROM public.thread_stream_events e JOIN public.threads t ON t.id=e.thread_id
      JOIN public.channels c ON c.id=t.channel_id WHERE e.event_name='stream.start' AND
      ((c.id=$1::uuid AND c.organization_id=$2::uuid) OR (t.id=$3::uuid AND c.organization_id=$4::uuid)) ORDER BY e.id`,
    [scope.channelId, scope.organizationId, scope.workflowThreadId ?? null, scope.relatedOrganizationId ?? null])
    const { rows: alerts } = await sql.query(`SELECT id,kind,user_id,task_id,budget_alert_id,call_id,created_at
      FROM public.user_alerts WHERE organization_id=$1::uuid AND
      (task_id=$2::uuid OR budget_alert_id=$3::uuid OR call_id=$4::uuid) ORDER BY id`,
    [scope.organizationId, scope.boardTaskId ?? null, scope.budgetMarkerId ?? null, scope.callId ?? null])
    await sql.query('COMMIT')
    if (phase === 'calibration-before') assert.deepEqual([runs, starts], [[], []])
    if (phase === 'calibration-after') {
      const entry = runs.find(row => row.id === scope.calibration.runId)
      assert.ok(entry?.verified && entry.delivery && entry.started_at && entry.status === 'completed')
      const startsForCalibration = starts.filter(row => row.runId === entry.id && row.threadId === scope.calibration.threadId)
      assert.equal(startsForCalibration.length, 1)
      const [start] = startsForCalibration
      assert.equal(notifications.filter(row => row.runId === entry.id && row.threadId === start.threadId &&
        row.sequence === start.sequence).length, 1)
    }
    const activeStarts = new Set(starts.map(row => row.sequence))
    const live = notifications.filter(row => activeStarts.has(row.sequence))
    const markerSha256 = sha(marker)
    const snapshotSha256 = stored(phase + '.snapshot.json', { product, fixture, phase, markerSha256,
      identity, runs, starts, notifications: live, alerts })
    writeFileSync(join(output, phase + '.ack'), markerSha256, { flag: 'wx', mode: 0o600 })
    console.log(JSON.stringify({ phase, markerSha256, snapshotSha256, runCount: runs.length, starts: starts.length,
      liveStarts: live.length, alerts: alerts.length }))
  }
} finally {
  await Promise.allSettled([sql.end(), receiver.end()])
}
