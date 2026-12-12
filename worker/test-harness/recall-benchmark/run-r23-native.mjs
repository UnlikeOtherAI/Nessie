import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

import { continuation, db, frozenInputs, makeRoom, pool, queries, request, size, store } from './r23-native-fixture.mjs'

const root = process.env.K08_RECEIPT_ROOT
const completedRunIds = []
const write = (name, row) => writeFileSync(join(root, name), JSON.stringify(row,
  (_, value) => typeof value === 'bigint' ? value.toString() : value, 2) + '\n', { flag: 'wx' })
const terminal = ['completed', 'failed', 'cancelled']
async function until(read, limit) {
  const end = Date.now() + limit
  do {
    const value = await read()
    if (value) return value
    await pause(350)
  } while (Date.now() < end)
  return null
}

async function turn(key, actor, query, text) {
  const active = { key, roomId: actor.roomId, threadId: actor.threadId }
  write('r23-active.tmp', active)
  renameSync(join(root, 'r23-active.tmp'), join(root, 'r23-active.json'))
  const start = new Date()
  const posted = await request(actor.token, '/api/v1/messaging/threads/' + actor.threadId + '/messages', {
    content: text, clientMessageId: randomUUID(), agentMentions: [{ type: 'agent', agentId: actor.agentId }] })
  assert.equal(posted.message.content, text)
  write(key + '-start.json', { ...active, actorId: actor.actorId, agentId: actor.agentId, messageId: posted.message.id,
    question: text, start, accessibleFixtureRows: actor.live, queryId: query.id })
  const run = await until(() => db.run.findFirst({ where: { triggerMessageId: posted.message.id,
    agentId: actor.agentId, threadId: actor.threadId }, select: {
    id: true, status: true, startedAt: true, finishedAt: true, modelContextWindowTokens: true, contextStrategy: true,
  } }).then(row => row && terminal.includes(row.status) ? row : null), 360_000)
  if (!run) throw new Error('Awaiting terminal run for ' + key)
  const stage = await until(() => db.taskEvent.findFirst({ where: { eventType: 'run.stages', createdAt: { gte: start },
    payload: { path: ['runId'], equals: run.id } }, select: { payload: true } }), 20_000)
  const reply = await db.message.findFirst({ where: { agentId: actor.agentId, threadId: actor.threadId, role: 'assistant',
    metadata: { path: ['postedByRunId'], equals: run.id } }, orderBy: { createdAt: 'desc' },
    select: { id: true, content: true, createdAt: true } })
  const tools = await db.toolCall.findMany({ where: { runId: run.id }, orderBy: { startedAt: 'asc' },
    select: { id: true, toolName: true, inputSummary: true, outputPreview: true, success: true, durationMs: true } })
  const recalls = await db.thoughtRecall.findMany({ where: { runId: run.id }, orderBy: { createdAt: 'asc' },
    select: { thoughtId: true, rankPosition: true, retrievalMode: true, wasInjected: true, appliedAt: true, requesterUserId: true } })
  const ledger = await db.tokenLedgerEvent.findMany({ where: { runId: run.id }, orderBy: { occurredAt: 'asc' },
    select: { id: true, operationType: true, inferenceInvocationId: true, model: true, provider: true, inputTokens: true,
      outputTokens: true, totalTokens: true, occurredAt: true } })
  const wire = readFileSync(join(root, 'r23-wire.ndjson'), 'utf8').trim().split('\n').map(x => JSON.parse(x)).filter(r => r.key === key)
  const bases = Object.fromEntries(['relevant', 'harmful', 'acceptable'].map(label => [label, query[label].map(actor.idOf)]))
  const result = { ...active, queryId: query.id, run, reply, tools, ledger, wire, stages: stage?.payload ?? null, bases,
    requestToReplyMs: reply ? +reply.createdAt - +start : null,
    recalls: recalls.map(r => ({ ...r, corpusId: actor.idMap.get(r.thoughtId) ?? null })) }
  write(key + '-observed.json', result)
  if (run.status === 'completed') completedRunIds.push(run.id)
  rmSync(join(root, 'r23-active.json'))
  return result
}

let phase = 'preflight'
try {
  const inputs = frozenInputs()
  const owner = await request(null, '/api/auth/dev-login')
  assert.equal(owner.me.user.email, 'r23-owner@example.test')
  assert.equal(await db.organization.count(), 1)
  assert.equal(await db.thought.count(), 0)
  const base = { organizationId: (await db.organization.findFirstOrThrow()).id,
    teamId: (await db.team.findFirstOrThrow()).id, projectId: (await db.project.findFirstOrThrow()).id }
  const tasks = []
  for (const pass of ['fresh', 'reused']) {
    for (const [index, id] of queries.entries()) {
      const key = pass + '-' + index
      phase = 'setup-' + key
      const query = inputs.corpus.queries.find(q => q.id === id)
      assert(query)
      const actor = await makeRoom(owner.token, base, inputs, key)
      tasks.push({ key, pass, actor, query })
    }
  }
  await pool.query('ANALYZE thoughts')
  const physicalRows = await db.thought.count()
  assert.equal(physicalRows, 8 * size)
  write('r23-plan.json', { revision: process.env.G4_APP_REVISION, model: process.env.G4_MODEL,
    runnerSha256: createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex'),
    tokenizer: process.env.G4_TOKENIZER_PIN, size, store, physicalRows, databaseCache: 'warmed by fixture setup',
    cases: tasks.map(({ key, pass, actor, query }) => ({ key, pass, id: query.id, question: query.text,
      live: actor.live, threadId: actor.threadId, roomId: actor.roomId, actorId: actor.actorId, agentId: actor.agentId,
      relevant: query.relevant.map(id => ({ id: actor.idOf(id), key: id, body: inputs.memories.find(m => m.id === id).text })) })) })
  for (const { key, actor, query } of tasks) {
    phase = key
    await turn(key, actor, query, query.text)
    if (query.id === 'single/all-hands#1') {
      phase = key + '-open'
      await turn(phase, actor, query, continuation)
    }
  }
  if (process.env.R23_CHECK_CORRECTION === '1') {
    const { actor, query } = tasks.find(task => task.key === 'reused-2')
    const originalId = actor.idOf(query.relevant[0])
    phase = 'correction'
    const result = await turn(phase, actor, query,
      'Our all-hands recording policy changed today. We now post the recording in #staff-updates after two days. Please remember the new policy.')
    write('correction-source-before-settlement.json', { originalId, runId: result.run.id })
  }
  phase = 'background-settlement'
  const assignedJobs = async () => (await pool.query(`SELECT assigned.id, f.status::text AS followup,
      c.status::text AS consolidation
    FROM unnest($1::uuid[]) WITH ORDINALITY AS assigned(id, position)
    LEFT JOIN queue_jobs f ON f.topic='run.completion.followup'
      AND f.idempotency_key='run-completion-followup:' || assigned.id::text
    LEFT JOIN queue_jobs c ON c.topic='memory.run.consolidate'
      AND c.idempotency_key='memory-run-consolidate:' || assigned.id::text
    ORDER BY assigned.position`, [completedRunIds])).rows
  // A completion follow-up creates the consolidation job. Only its committed
  // completion can make an absent child conclusive for this run.
  const settled = await until(async () => {
    const rows = await assignedJobs()
    return rows.every(row => row.followup === 'done' && (row.consolidation === null || row.consolidation === 'done')) && rows
  }, 180_000)
  const jobs = await pool.query(`SELECT status::text, count(*)::int AS count FROM queue_jobs
    WHERE topic='memory.run.consolidate' GROUP BY status ORDER BY status`)
  write('r23-terminal.json', { completed: true, turns: 10, size, store, consolidationSettled: Boolean(settled),
    assignedJobs: settled || await assignedJobs(), consolidationJobs: jobs.rows })
} catch (error) {
  write('r23-stopped.json', { phase, error: error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/gu, '[database]') : 'Unknown error' })
  process.exitCode = 1
} finally { await db.$disconnect(); await pool.end() }
