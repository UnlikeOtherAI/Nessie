import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Pool, type PoolClient } from 'pg'
import { PrismaClient } from '@prisma/client'
import { outboxFollowupInboundWhere } from '../../packages/team-admin/src/outbox/followup-inbound.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// Drive the actual triggers through separate connections. Each fixture owns all
// of its rows; neither a shared team's queues nor transport credentials are used.
async function fixture(t: TestContext, channel: 'email' | 'sms') {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const org = randomUUID(), project = randomUUID(), team = randomUUID(), agent = randomUUID()
  const endpoint = randomUUID(), stream = randomUUID(), conversation = randomUUID()
  const primary = channel === 'email' ? 'primary@example.test' : '+447700900001'
  t.after(async () => {
    try { await pool.query('DELETE FROM organizations WHERE id = $1', [org]) } finally { await pool.end() }
  })
  await pool.query('INSERT INTO organizations(id, updated_at) VALUES($1, now())', [org])
  await pool.query("INSERT INTO projects(id,name,organization_id,updated_at) VALUES($1,'test',$2,now())", [project, org])
  await pool.query('INSERT INTO teams(id,project_id,updated_at) VALUES($1,$2,now())', [team, project])
  await pool.query("INSERT INTO agents(id,name,organization_id,updated_at) VALUES($1,'test',$2,now())", [agent, org])
  await pool.query(`INSERT INTO comms_endpoints(id,organization_id,team_id,provider,external_account_id,address,label,updated_at)
    VALUES($1,$2,$3,$4,$5,'account','transport',now())`, [endpoint, org, team, channel, randomUUID()])
  await pool.query(`INSERT INTO comms_streams(id,endpoint_id,external_stream_id,customer_address,updated_at)
    VALUES($1,$2,$3,$4,now())`, [stream, endpoint, randomUUID(), primary])
  await pool.query(`INSERT INTO comms_conversations(id,organization_id,topic,awaiting_first_reply,updated_at)
    VALUES($1,$2,'outreach',true,now())`, [conversation, org])
  await pool.query('INSERT INTO comms_conversation_streams(conversation_id,stream_id) VALUES($1,$2)', [conversation, stream])

  const send = async (at: Date, accepted = true) => {
    const item = randomUUID(), key = randomUUID(), id = randomUUID(), request = randomUUID()
    await pool.query(`INSERT INTO outbox_requests(id,organization_id,team_id,agent_id,title,updated_at)
      VALUES($1,$2,$3,$4,'send',now())`, [request, org, team, agent])
    await pool.query(`INSERT INTO outbox_items(id,organization_id,team_id,request_id,channel,endpoint_id,recipient_address,
      recipient_name,reason,agent_body,body,status,send_key,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,'name','reason','text','text','sending',$8,now())`,
    [item, org, team, request, channel, endpoint, primary, key])
    await pool.query(`INSERT INTO comms_messages(id,conversation_id,stream_id,kind,body,occurred_at,client_request_id,
      delivery_state,provider_message_id,rfc_message_id,dispatched_at,sales_transport_at,additional_to_addresses,cc_addresses)
      VALUES($1,$2,$3,'outbound','send',$4,$5,$6,$7,$8,$4,$9,ARRAY['to@example.test'],'["cc@example.test"]')`,
    [id, conversation, stream, at, key, accepted ? 'sent' : 'delivery_unknown', accepted ? randomUUID() : null,
      id + '@test', accepted ? at : null])
    return { id, item, rfc: id + '@test' }
  }
  const settle = (message: Awaited<ReturnType<typeof send>>, db: Pool | PoolClient = pool) => db.query(
    "UPDATE outbox_items SET status='sent',conversation_id=$1,message_id=$2 WHERE id=$3",
    [conversation, message.id, message.item])
  const receive = async (at: Date, options: { from?: string; parent?: string; refs?: string[]; system?: boolean } = {},
    db: Pool | PoolClient = pool) => {
    const id = randomUUID()
    await db.query(`INSERT INTO comms_messages(id,conversation_id,stream_id,kind,body,occurred_at,provider_message_id,
      sales_inbound_kind,sales_participant,sales_transport_at,sales_in_reply_to,sales_references)
      VALUES($1,$2,$3,'inbound','receipt',$4,$5,$6,$7,$4,$8,$9)`,
    [id, conversation, stream, at, randomUUID(), options.system ? 'system' : 'customer', options.from ?? primary,
      options.parent ?? null, options.refs ?? []])
    return id
  }
  const state = async (item: string) => (await pool.query(`SELECT i.answered_by_message_id AS answer,
    r.stage, c.awaiting_first_reply AS hidden FROM outbox_items i JOIN sales_relationships r ON r.id=i.sales_relationship_id
    JOIN comms_conversations c ON c.id=$2 WHERE i.id=$1`, [item, conversation])).rows[0]
  return { pool, send, settle, receive, state, conversation, stream }
}

const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 12, n))

dbTest('correlated customer mail admits once and closes only its addressed send', async t => {
  const f = await fixture(t, 'email')
  const a = await f.send(minute(1), false)
  await f.settle(a)
  await f.receive(minute(2), { parent: a.rfc, system: true })
  assert.deepEqual(await f.state(a.item), { hidden: true, answer: null, stage: 'uncontacted' })
  await f.receive(minute(3), { parent: a.rfc, from: 'outside@example.test' })
  assert.deepEqual(await f.state(a.item), { hidden: false, answer: null, stage: 'uncontacted' })
  const cc = await f.receive(minute(4), { parent: a.rfc, from: 'cc@example.test' })
  assert.deepEqual(await f.state(a.item), { hidden: false, answer: cc, stage: 'uncontacted' })
  const uncertain = await f.send(minute(4), false)
  const primaryReply = await f.receive(minute(0), { parent: uncertain.rfc })
  await f.settle(uncertain)
  assert.deepEqual(await f.state(uncertain.item), { hidden: false, answer: primaryReply, stage: 'cold' })
  const b = await f.send(minute(5))
  const c = await f.send(minute(6))
  await f.settle(b)
  await f.settle(c)
  await f.receive(minute(7))
  await f.receive(minute(8), { refs: [c.rfc, b.rfc] })
  await f.receive(minute(9), { parent: a.rfc, refs: [b.rfc] })
  assert.equal((await f.state(b.item)).answer, null)
  assert.equal((await f.state(c.item)).answer, null)
  const chained = await f.receive(minute(10), { from: 'to@example.test', refs: [b.rfc] })
  assert.equal((await f.state(b.item)).answer, chained)
  const sole = await f.receive(minute(11))
  assert.deepEqual(await f.state(c.item), { hidden: false, answer: sole, stage: 'cold' })
})

dbTest('SMS closes the newest earlier acknowledged send and leaves later sends alone', async t => {
  const f = await fixture(t, 'sms')
  const a = await f.send(minute(1)), b = await f.send(minute(2)), c = await f.send(minute(4))
  for (const send of [a, b, c]) await f.settle(send)
  await f.receive(minute(0))
  await f.receive(minute(3), { from: '+447700900002' })
  assert.equal((await f.state(a.item)).answer, null)
  assert.equal((await f.state(b.item)).answer, null)
  const reply = await f.receive(minute(3))
  assert.equal((await f.state(a.item)).answer, null)
  assert.equal((await f.state(b.item)).answer, reply)
  assert.equal((await f.state(c.item)).answer, null)
  await f.settle(b)
  assert.equal((await f.state(a.item)).answer, null)
})

dbTest('an inbound transaction concurrent with Outbox settlement preserves the receipt', async t => {
  const f = await fixture(t, 'email')
  const a = await f.send(minute(1))
  assert.deepEqual(await f.state(a.item), { hidden: true, answer: null, stage: 'cold' })
  const intake = await f.pool.connect()
  const worker = await f.pool.connect()
  try {
    await intake.query('BEGIN')
    const reply = await f.receive(minute(2), { parent: a.rfc }, intake)
    const workerPid = (await worker.query('SELECT pg_backend_pid() AS id')).rows[0].id
    const settlement = f.settle(a, worker)
    // Observe the actual row-lock wait rather than relying on Promise scheduling.
    let blocked = false
    const deadline = Date.now() + 10_000
    while (!blocked && Date.now() < deadline) {
      blocked = (await intake.query('SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked',
        [workerPid])).rows[0].blocked
    }
    assert.equal(blocked, true)
    await intake.query('COMMIT')
    await settlement
    assert.deepEqual(await f.state(a.item), { hidden: false, answer: reply, stage: 'cold' })
  } finally {
    await intake.query('ROLLBACK')
    intake.release()
    worker.release()
  }
})

dbTest('follow-up anchors ignore later automatic, deleted and unthreadable mail', async t => {
  const f = await fixture(t, 'email')
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const customer = await f.receive(minute(1))
  const automatic = await f.receive(minute(2), { system: true })
  const deleted = await f.receive(minute(3))
  await f.receive(minute(4))
  await f.pool.query('UPDATE comms_messages SET rfc_message_id = id::text WHERE id = ANY($1::uuid[])',
    [[customer, automatic, deleted]])
  await f.pool.query('UPDATE comms_messages SET provider_deleted_at = now() WHERE id = $1', [deleted])
  const anchor = await db.commsMessage.findFirst({
    where: outboxFollowupInboundWhere({ channel: 'email', conversationId: f.conversation, streamId: f.stream }),
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { id: true },
  })
  assert.equal(anchor?.id, customer)
})
