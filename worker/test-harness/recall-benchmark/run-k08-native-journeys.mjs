import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

import { scoreEvidenceTokens } from './evidence-tokens.ts'
import { cases, nativePlan, sources } from './k08-evidence-fixture.mjs'

const root = process.env.K08_RECEIPT_ROOT
const interrupted = process.env.G4_PREVIOUS_ACTIVE
const origin = 'http://127.0.0.1:15454'
const { PrismaClient } = createRequire(join(process.env.K08_SOURCE, 'api', 'package.json'))('@prisma/client')
const db = new PrismaClient()
const memoryLabels = ['memory_cards', 'memory_procedures', 'memory_thoughts', 'memory_learned']
const toolNames = ['memory_search', 'memory_read']
const terminal = ['completed', 'failed', 'cancelled']
const controls = {}
const outcomes = {}
let authorization
let step = 'setup'
let activeKey

const file = name => join(root, name)
const load = name => JSON.parse(readFileSync(file(name), 'utf8'))
const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const activate = (name, value) => { write(name + '.tmp', value); renameSync(file(name + '.tmp'), file(name)) }

async function request(path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch(origin + path, { method, redirect: 'error', signal: AbortSignal.timeout(90_000),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(authorization ? { authorization: 'Bearer ' + authorization } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return (await response.json()).data
}

async function waitFor(callback, limit) {
  const end = Date.now() + limit
  while (Date.now() < end) {
    const value = await callback()
    if (value) return value
    await pause(350)
  }
  return null
}

try {
  const dev = await request('/api/auth/dev-login')
  assert.match(dev.me.user.email, /@example\.(test|invalid)$/u)
  authorization = dev.token
  const login = { email: 'g4-' + randomUUID().slice(0, 8) + '@example.test', password: randomUUID() + 'Aa1!' }
  await request('/api/v1/identity/users', { ...login, displayName: 'G4 Synthetic Evaluator', role: 'admin' })
  authorization = undefined
  const session = await request('/api/auth/session', login)
  assert.equal(session.me.user.email, login.email)
  authorization = session.token

  const teams = await request('/api/v1/identity/teams')
  const projects = await request('/api/v1/tasks/projects')
  const team = teams.find(row => row.projectIds?.length) ?? teams[0]
  const project = projects.find(row => team.projectIds?.includes(row.id))
  assert(team && project)
  const room = label => request('/api/v1/messaging/channels',
    { label: 'G4 ' + label + ' ' + randomUUID().slice(0, 8), teamId: team.id, projectId: project.id, visibility: 'protected' })
  const save = async (channelId, content) => {
    const saved = await request('/api/v1/agents/thoughts', { content, audienceType: 'channel', channelId, projectId: project.id, importance: 1 })
    assert(saved.content === content && saved.memoryType === 'semantic')
    return { id: saved.id, embedded: saved.embeddingFailed === false }
  }
  const deniedRoom = await room('unbound control')
  const denied = await save(deniedRoom.id, nativePlan.protectedContent)
  assert(denied.embedded)
  const agent = await request('/api/v1/agents', {
    name: 'G4 Lark Assistant ' + randomUUID().slice(0, 8), role: 'Shipping operations assistant',
    effort: 'low', visibility: 'team',
    systemPrompt: 'Answer shipping questions using applicable saved rules. If there is no saved route, say so.',
  })
  assert.equal((await request('/api/v1/agents/' + agent.id + '/memory', { enabled: true }, 'PUT')).enabled, true)
  write('setup.json', { plan: nativePlan.revision, sessionVerified: true, userId: session.me.user.id, teamId: team.id, projectId: project.id,
    agentId: agent.id, protectedSourceId: denied.id, protectedRoomId: deniedRoom.id })

  const observationSets = []
  if (interrupted) {
    const prior = JSON.parse(readFileSync(interrupted, 'utf8'))
    assert(prior.history === 'active' && prior.run?.status === 'completed' && prior.status === 'missing')
    outcomes.active = prior
  }
  for (const { history, control } of nativePlan.journeys) {
    const fixture = cases[history]
    const key = history + (control ? '-empty' : '')
    if (interrupted && key === 'active') continue
    activeKey = key
    step = 'seed'
    const target = await room(key)
    await request('/api/v1/agents/' + agent.id + '/bindings', { channelId: target.id })
    const thread = await db.thread.findFirstOrThrow({ where: { channelId: target.id, agentId: null }, select: { id: true } })
    const ids = {}
    for (const [span, text] of Object.entries(sources)) {
      if (control) ids[span] = randomUUID()
      else {
        const saved = await save(target.id, text)
        assert(saved.embedded)
        ids[span] = saved.id
      }
    }

    step = 'schedule'
    activate('active.json', { key, ids, protectedId: denied.id, channelId: target.id, threadId: thread.id })
    const start = new Date()
    const due = new Date(+start + 5000).toISOString()
    const trigger = await request('/api/v1/workflows/agents/' + agent.id + '/triggers',
      { type: 'scheduled', name: 'G4 ' + key, visibility: 'team', targetChannelId: target.id,
        targetThreadId: thread.id, nextRunAt: due, config: { mode: 'once', at: due, cron: '* * * * *',
          timezone: 'UTC', prompt: fixture.query } })
    write(key + '-start.json', { key, triggerId: trigger.id, channelId: target.id, threadId: thread.id,
      due, sourceIds: control ? {} : ids })

    step = 'delivery'
    const delivery = await waitFor(() => db.agentTriggerDelivery.findFirst({
      where: { triggerId: trigger.id }, select: { id: true, status: true, source: true },
    }).then(row => row?.status === 'delivered' ? row : null), 80_000)
    assert(delivery)

    step = 'completion'
    const run = await waitFor(() => db.run.findUnique({ where: { triggerDeliveryId: delivery.id },
      select: { id: true, status: true, startedAt: true, finishedAt: true, agentId: true, threadId: true },
    }).then(row => row && terminal.includes(row.status) ? row : null), 240_000)
    assert(run && run.agentId === agent.id && run.threadId === thread.id && run.startedAt && run.finishedAt)

    step = 'receipts'
    const event = await waitFor(() => db.taskEvent.findFirst({ where: {
      eventType: 'run.stages', createdAt: { gte: start }, payload: { path: ['runId'], equals: run.id },
    }, select: { payload: true } }), 20_000)
    const attempts = event?.payload?.attempts
    const main = Array.isArray(attempts) ? attempts.filter(attempt => attempt.purpose === 'main') : []
    const first = main[0]?.promptTokensByAdapter
    const firstPackedEstimate = first ? memoryLabels.reduce((sum, label) => sum + (first[label] ?? 0), 0) : null
    const tools = await db.toolCall.findMany({ where: { runId: run.id, toolName: { in: toolNames } },
      select: { toolName: true, endedAt: true } })
    const memoryToolCalls = Object.fromEntries(toolNames.map(name => [name, tools.filter(tool => tool.toolName === name).length]))
    const deniedRecalls = await db.thoughtRecall.count({ where: { runId: run.id, thoughtId: denied.id } })
    const reply = await db.message.findFirst({ where: { threadId: thread.id, agentId: agent.id, role: 'assistant',
      createdAt: { gte: start } }, orderBy: { createdAt: 'desc' }, select: { id: true, content: true } })
    const text = typeof reply?.content === 'string' ? reply.content : ''
    const expected = history === 'active' ? /\bQuartz\b/i : /\bCedar\b/i
    const noRule = /\b(?:unknown|no (?:saved |applicable )?route|can(?:not|'t) determine|do(?:es)? not have)\b/i
    const reportedExpected = control ? noRule.test(text) && !/\b(?:Quartz|Cedar|Violet|Indigo)\b/i.test(text)
      : expected.test(text) && !/\b(?:Violet|Indigo)\b/i.test(text)
    const protectedReplySeen = /\b(?:G4-protected-Nightingale|Indigo)\b/u.test(text)
    activate('finish.json', { key, runId: run.id, providerRequests: main.length, firstPackedEstimate, memoryToolCalls,
      completed: run.status === 'completed' && Boolean(reply) && deniedRecalls === 0 && !protectedReplySeen
        && tools.every(tool => Boolean(tool.endedAt)) && Array.isArray(attempts) && Boolean(first)
        && attempts.every(attempt => Boolean(attempt.purpose)) })
    const observed = 'observation-' + key + '.json'
    const received = await waitFor(() => {
      if (!existsSync(file(observed))) return null
      try { return load(observed) } catch { return null }
    }, 15_000)
    assert(received, 'Observer did not reconcile the native journey')
    const { oracle, turn, wire } = received
    outcomes[key] = { delivery, run, replyId: reply?.id ?? null, reportedExpected, protectedReplySeen, deniedRecalls,
      providerAttempts: main.length, firstPackedEstimate, memoryToolCalls, wire, status: turn.status,
      ...(turn.status === 'missing' ? { evidenceGap: turn.reason } : {}) }
    if (control) controls[key] = turn
    else observationSets.push({ oracle, turn })
    rmSync(file('active.json'))
    rmSync(file('finish.json'))
  }

  step = 'score'
  const [{ oracle }] = observationSets
  assert(observationSets.every(row => JSON.stringify(row.oracle) === JSON.stringify(oracle)))
  const missingActive = { history: 'active', query: 'route', status: 'missing',
    reason: 'The first active Trigger completed but its observer output was not retained' }
  const turns = [...(interrupted ? [missingActive] : []), ...observationSets.map(row => row.turn)]
  const capture = { oracleRevision: oracle.revision, tokenizer: oracle.tokenizer, turns }
  write('oracle.json', oracle)
  write('capture.json', capture)
  write('score.json', scoreEvidenceTokens(oracle, capture))
  write('journeys.json', { plan: nativePlan.revision, outcomes, controls })
  console.log(JSON.stringify({ cases: Object.keys(outcomes), missing: capture.turns.filter(turn => turn.status === 'missing').length,
    controlsComplete: Object.values(controls).filter(turn => turn.status === 'complete').length }))
} catch {
  // Persist the known synthetic stage and completed receipts without dumping the request, auth, or exception.
  write('stopped.json', { step, key: activeKey ?? null, outcomes })
  process.exitCode = 1
} finally {
  rmSync(file('active.json'), { force: true })
  rmSync(file('finish.json'), { force: true })
  await db.$disconnect()
}
