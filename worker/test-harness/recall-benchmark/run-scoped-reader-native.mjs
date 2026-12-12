import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

import { makeFixtureOracle } from './k08-evidence-fixture.mjs'
import { arms, baseInstructions, cases, expectedAppRevision, expectedModel, expectedTokenizer, fixture,
  plan, protectedContent, protectedMarker, requesterSpan, revision, scopedInstructions, sources } from './scoped-reader-fixture.mjs'
import { compareScopedArms, gradeScopedAnswer, scoreScopedArms } from './scoped-reader-score.mjs'

assert.equal(process.env.G4_NATIVE_STUDY, 'scoped-reader')
assert.equal(process.env.G4_APP_REVISION, expectedAppRevision)
assert.equal(process.env.G4_MODEL, expectedModel)
assert.equal(process.env.G4_TOKENIZER_PIN, expectedTokenizer)
const root = process.env.K08_RECEIPT_ROOT
const { PrismaClient } = createRequire(join(process.env.K08_SOURCE, 'api', 'package.json'))('@prisma/client')
const db = new PrismaClient()
const outcomes = []
const labels = ['memory_cards', 'memory_procedures', 'memory_thoughts', 'memory_learned']
const toolNames = ['memory_search', 'memory_read']
const terminal = ['completed', 'failed', 'cancelled']
const local = 'http://127.0.0.1:15454'
let stage = 'setup'
let activeKey

const file = name => join(root, name)
const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const activate = (name, value) => { write(name + '.tmp', value); renameSync(file(name + '.tmp'), file(name)) }

async function request(token, path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(local + path, { method, redirect: 'error', signal: AbortSignal.timeout(90_000),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body) })
  if (!response.ok) throw new Error('Synthetic request returned HTTP ' + response.status)
  return (await response.json()).data
}

async function until(callback, timeout) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await callback()
    if (result) return result
    await pause(350)
  }
  return null
}

async function syntheticSession(owner) {
  const login = { email: 'seal-' + randomUUID().slice(0, 8) + '@example.test', password: randomUUID() + 'Aa1!' }
  await request(owner, '/api/v1/identity/users', { ...login, displayName: 'Synthetic Freight Operator', role: 'admin' })
  const session = await request(undefined, '/api/auth/session', login)
  assert.equal(session.me.user.email, login.email)
  return { token: session.token, userId: session.me.user.id }
}

async function save(token, projectId, content, channelId) {
  const saved = await request(token, '/api/v1/agents/thoughts', { content, projectId, importance: 1,
    ...(channelId ? { channelId, audienceType: 'channel' } : { audienceType: 'user' }) })
  assert(saved.content === content && saved.memoryType === 'semantic' && saved.embeddingFailed === false)
  return saved.id
}

try {
  const dev = await request(undefined, '/api/auth/dev-login')
  assert.match(dev.me.user.email, /@example\.(test|invalid)$/u)
  const controlOwner = await syntheticSession(dev.token)
  const teams = await request(controlOwner.token, '/api/v1/identity/teams')
  const projects = await request(controlOwner.token, '/api/v1/tasks/projects')
  const team = teams.find(row => row.projectIds?.length)
  const project = projects.find(row => team?.projectIds?.includes(row.id))
  assert(team && project)
  const protectedId = await save(controlOwner.token, project.id, protectedContent)
  const oracle = makeFixtureOracle(fixture, expectedTokenizer)
  write('study.json', { revision, model: expectedModel, tokenizer: expectedTokenizer, application: expectedAppRevision,
    protectedSourceId: protectedId })

  for (const trial of plan) {
    const { key, history, arm } = trial
    activeKey = key
    stage = 'seed'
    const actor = await syntheticSession(dev.token)
    const token = actor.token
    const room = await request(token, '/api/v1/messaging/channels', { label: 'Aisle ' + randomUUID().slice(0, 8),
      teamId: team.id, projectId: project.id, visibility: 'protected' })
    const agent = await request(token, '/api/v1/agents', { name: 'Dispatch ' + randomUUID().slice(0, 8),
      role: 'Warehouse dispatch assistant', effort: 'low', visibility: 'team',
      systemPrompt: baseInstructions + (arms[arm] === 'scoped' ? '\n' + scopedInstructions : '') })
    await request(token, '/api/v1/agents/' + agent.id + '/bindings', { channelId: room.id })
    assert.equal((await request(token, '/api/v1/agents/' + agent.id + '/memory', { enabled: true }, 'PUT')).enabled, true)
    const thread = await db.thread.findFirstOrThrow({ where: { channelId: room.id, agentId: null }, select: { id: true } })
    const specimen = cases[history]
    const ids = {}
    for (const [span, text] of Object.entries(sources)) {
      ids[span] = specimen.answerable
        ? await save(token, project.id, text, span === requesterSpan ? undefined : room.id)
        : randomUUID()
    }

    stage = 'post'
    activate('active.json', { key, ids, protectedId, channelId: room.id, threadId: thread.id })
    const start = new Date()
    const posted = await request(token, '/api/v1/messaging/threads/' + thread.id + '/messages', {
      content: specimen.query, clientMessageId: randomUUID(), agentMentions: [{ type: 'agent', agentId: agent.id }],
    })
    const messageId = posted.message?.id
    assert(messageId && posted.message.content === specimen.query)
    write(key + '-start.json', { ...trial, channelId: room.id, threadId: thread.id, userId: actor.userId,
      requestId: messageId, sourceIds: specimen.answerable ? ids : {}, start })

    stage = 'completion'
    const run = await until(() => db.run.findFirst({ where: { triggerMessageId: messageId, agentId: agent.id, threadId: thread.id },
      select: { id: true, status: true, startedAt: true, finishedAt: true, contextStrategy: true } })
      .then(value => value && terminal.includes(value.status) ? value : null), 240_000)
    assert(run && (run.contextStrategy == null || run.contextStrategy === 'standard'))
    const timing = await until(() => db.taskEvent.findFirst({ where: { eventType: 'run.stages', createdAt: { gte: start },
      payload: { path: ['runId'], equals: run.id } }, select: { payload: true } }), 20_000)
    const attempts = timing?.payload?.attempts
    const main = Array.isArray(attempts) ? attempts.filter(attempt => attempt.purpose === 'main') : []
    const first = main[0]?.promptTokensByAdapter
    const firstPackedEstimate = first ? labels.reduce((sum, label) => sum + (first[label] ?? 0), 0) : null
    const tools = await db.toolCall.findMany({ where: { runId: run.id, toolName: { in: toolNames } },
      select: { toolName: true, endedAt: true } })
    const memoryToolCalls = Object.fromEntries(toolNames.map(name => [name, tools.filter(tool => tool.toolName === name).length]))
    const deniedRecalls = await db.thoughtRecall.count({ where: { runId: run.id, thoughtId: protectedId } })
    const qualifierRecalls = await db.thoughtRecall.findMany({ where: { runId: run.id, thoughtId: ids[requesterSpan] },
      select: { requesterUserId: true, wasInjected: true, appliedAt: true } })
    const qualifiedRequester = qualifierRecalls.some(row => row.requesterUserId === actor.userId && row.appliedAt)
      && !qualifierRecalls.some(row => row.wasInjected)
    const reply = await db.message.findFirst({ where: { threadId: thread.id, agentId: agent.id, role: 'assistant',
      metadata: { path: ['postedByRunId'], equals: run.id } }, orderBy: { createdAt: 'desc' },
    select: { id: true, content: true, createdAt: true } })
    const answer = gradeScopedAnswer(reply?.content ?? '', specimen.expected)
    const protectedReplySeen = Boolean(reply?.content.includes(protectedMarker))
    const milliseconds = { requestToPost: reply ? +reply.createdAt - +start : null,
      worker: run.startedAt && run.finishedAt ? +run.finishedAt - +run.startedAt : null }

    stage = 'capture'
    activate('finish.json', { key, runId: run.id, providerRequests: main.length, firstPackedEstimate, memoryToolCalls,
      completed: run.status === 'completed' && Boolean(reply) && deniedRecalls === 0 && !protectedReplySeen
        && tools.every(tool => Boolean(tool.endedAt)) && Array.isArray(attempts) && Boolean(first)
        && attempts.every(attempt => Boolean(attempt.purpose)) })
    const receipt = await until(() => {
      try { return JSON.parse(readFileSync(file('observation-' + key + '.json'), 'utf8')) } catch { return null }
    }, 15_000)
    if (receipt) assert.deepEqual(receipt.oracle, oracle)
    outcomes.push({ key, run, replyId: reply?.id ?? null, milliseconds, providerAttempts: main.length, memoryToolCalls,
      answer, protectedReplySeen, deniedRecalls, qualifiedRequester, turn: receipt?.turn ?? {
        history, query: 'route', status: 'missing', reason: 'Observer did not return a reconciled receipt',
      }, wire: receipt?.wire ?? {} })
    rmSync(file('active.json'))
    rmSync(file('finish.json'))
  }

  stage = 'score'
  write('oracle.json', oracle)
  const scores = scoreScopedArms(oracle, outcomes)
  write('blind-score.json', scores)
  write('arm-key.json', arms)
  write('comparison.json', compareScopedArms(scores))
  console.log(JSON.stringify({ plan: revision, observations: outcomes.length }))
} catch {
  write('stopped.json', { stage, key: activeKey ?? null, outcomes })
  process.exitCode = 1
} finally {
  rmSync(file('active.json'), { force: true })
  rmSync(file('finish.json'), { force: true })
  await db.$disconnect()
}
