import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { listOutboxItems, outboxSummary, readOutboxPage } from '../../../../packages/team-admin/src/outbox/reads.ts'

// Run with node --import tsx after loading the dedicated queue-load.sql fixture.
const db = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
const planner = new pg.Client({ connectionString: process.env.DATABASE_URL })
const sample = new Map()
let capturing = false
db.$on('query', event => {
  if (capturing && /^\s*(?:SELECT|WITH)\b/i.test(event.query)) sample.set(event.query, event.params)
})
const id = text => createHash('md5').update(text).digest('hex')
  .replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5')
const scope = { organizationId: id('queue-bench-org'), teamId: id('queue-bench-team'), userId: id('queue-bench-user') }
const endpointId = id('bench-endpoint-19')

function report(name, times) {
  times.sort((left, right) => left - right)
  console.log(JSON.stringify({ name, samples: times.length,
    p95Ms: Math.ceil(times[Math.ceil(times.length * .95) - 1]), medianMs: Math.round(times[Math.floor(times.length / 2)]) }))
}

async function measure(name, run) {
  await run()
  sample.clear()
  const times = []
  for (let i = 0; i < 21; i++) {
    capturing = i === 0
    const start = performance.now()
    await run()
    times.push(performance.now() - start)
  }
  capturing = false
  report(name, times)
  for (const [sql, params] of sample) {
    const plan = await planner.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, JSON.parse(params))
    console.log(JSON.stringify({ name, plan: plan.rows[0]['QUERY PLAN'][0] }))
  }
}

// Exercise the receipt and history triggers with ordinary writes. Roll each
// trial back so the next starts with the same reviewed draft and 250 old letters.
async function measureTransport() {
  const edit = [], send = [], reply = []
  const item = id('bench-item-1-1'), thread = id('bench-thread-1'), stream = id('bench-stream-1')
  for (let trial = 0; trial < 22; trial++) {
    const key = randomUUID(), outbound = randomUUID(), arrival = randomUUID()
    const rfcId = outbound + '@example.test'
    await planner.query('BEGIN')
    try {
      let start = performance.now()
      await planner.query("UPDATE outbox_items SET body='Reviewed words', revision=revision+1 WHERE id=$1", [item])
      if (trial) edit.push(performance.now() - start)
      start = performance.now()
      await planner.query("UPDATE outbox_items SET status='sending',send_key=$2 WHERE id=$1", [item, key])
      await planner.query(`INSERT INTO comms_messages(id,conversation_id,stream_id,kind,body,occurred_at,client_request_id,
        delivery_state,provider_message_id,rfc_message_id,dispatched_at,sales_transport_at)
        VALUES ($1,$2,$3,'outbound','Reviewed words',now(),$4,'sent',$5,$5,now(),now())`,
        [outbound,thread,stream,key,rfcId])
      await planner.query("UPDATE outbox_items SET status='sent',conversation_id=$2,message_id=$3 WHERE id=$1",
        [item,thread,outbound])
      if (trial) send.push(performance.now() - start)
      start = performance.now()
      await planner.query(`INSERT INTO comms_messages(id,conversation_id,stream_id,kind,body,occurred_at,provider_message_id,
        sales_inbound_kind,sales_participant,sales_transport_at,sales_in_reply_to)
        VALUES ($1,$2,$3,'inbound','Please send a sample',clock_timestamp(),$4,'customer','contact-1@example.test',clock_timestamp(),$5)`,
        [arrival,thread,stream,arrival+'@example.test',rfcId])
      if (trial) reply.push(performance.now() - start)
      const { rows } = await planner.query('SELECT answered_by_message_id FROM outbox_items WHERE id=$1', [item])
      assert.equal(rows[0].answered_by_message_id, arrival)
    } finally {
      await planner.query('ROLLBACK')
    }
  }
  report('draft edit', edit)
  report('outbound acceptance and settlement', send)
  report('customer reply settlement', reply)
}

try {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`
  assert.match(name, /^lifecycle_perf_[a-z0-9]+$/)
  await planner.connect()
  assert.equal(await db.outboxItem.count({ where: { teamId: scope.teamId } }), 100000)
  const first = await readOutboxPage(db, scope, { lifecycle: 'cold' })
  assert.ok(first?.nextCursor)
  await measure('status first page', () => readOutboxPage(db, scope, { view: 'to_review' }))
  await measure('dense stage first page', () => readOutboxPage(db, scope, { lifecycle: 'cold' }))
  await measure('dense stage next page', () => readOutboxPage(db, scope, { lifecycle: 'cold', cursor: first.nextCursor }))
  await measure('sparse stage first page', () => readOutboxPage(db, scope, { lifecycle: 'prospect' }))
  await measure('restricted stage first page', () => listOutboxItems(db, scope, { lifecycle: 'cold' }, {
    limit: 50, readable: { endpointId }, evidenceEndpointIds: [endpointId],
  }))
  await measure('sidebar summary', async () => {
    const result = await outboxSummary(db, scope)
    assert.equal(result.lifecycle?.reduce((total, row) => total + row.count, 0), 100000)
    assert.equal(result.inboxLifecycle?.reduce((total, row) => total + row.count, 0), 4000)
  })
  await measureTransport()
} finally {
  await planner.end()
  await db.$disconnect()
}
