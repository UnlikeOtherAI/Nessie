import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

import { plan, revision, summarize } from './g5-study.mjs'

const study = process.env.G5_STUDY_ROOT
const session = process.env.K08_RECEIPT_ROOT
const model = process.env.G4_MODEL
const tokenizer = process.env.G4_TOKENIZER_PIN
const checkout = process.env.K08_SOURCE
const appRevision = process.env.G5_APP_REVISION
const maxPairs = Number(process.env.G5_MAX_PAIRS)
const contextStrategy = process.env.G5_CONTEXT_STRATEGY ?? 'standard'
assert.ok(['standard', 'agent_managed'].includes(contextStrategy))
assert.ok(study && session && model && tokenizer && checkout && /^[a-f0-9]{40}$/u.test(appRevision ?? ''))
assert.ok(Number.isSafeInteger(maxPairs) && maxPairs >= 1 && maxPairs <= 60)
const { PrismaClient } = createRequire(join(checkout, 'api', 'package.json'))('@prisma/client')
const db = new PrismaClient()
const terminal = ['completed', 'failed', 'cancelled']
const origin = 'http://127.0.0.1:15454'
const rows = new Map()
let authorization

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const activate = (name, value) => {
  write(join(session, name + '.tmp'), value)
  renameSync(join(session, name + '.tmp'), join(session, name))
}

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

async function fixture() {
  const dev = await request('/api/auth/dev-login')
  assert.match(dev.me.user.email, /@example\.(test|invalid)$/u)
  authorization = dev.token
  const login = { email: 'g5-' + randomUUID().slice(0, 8) + '@example.test', password: randomUUID() + 'Aa1!' }
  await request('/api/v1/identity/users', { ...login, displayName: 'G5 Synthetic Evaluator', role: 'admin' })
  authorization = undefined
  const signedIn = await request('/api/auth/session', login)
  assert.equal(signedIn.me.user.email, login.email)
  authorization = signedIn.token
  const teams = await request('/api/v1/identity/teams')
  const projects = await request('/api/v1/tasks/projects')
  const team = teams.find(row => row.projectIds?.length) ?? teams[0]
  const project = projects.find(row => team.projectIds?.includes(row.id))
  assert(team && project)
  const agent = await request('/api/v1/agents', {
    name: 'G5 Read-only Evidence ' + randomUUID().slice(0, 8), role: 'Read-only evidence evaluator',
    effort: 'low', visibility: 'team', contextStrategy,
    systemPrompt: 'Respond briefly. Answer from applicable evidence or state that no applicable saved fact was found. Do not execute actions.',
  })
  assert.equal((await request('/api/v1/agents/' + agent.id + '/memory', { enabled: true }, 'PUT')).enabled, true)
  return { team, project, agent }
}

const completion = key => join(study, key + '-proof.json')
const started = key => join(study, key + '-start.json')
function retain(key, receipt) {
  write(completion(key), receipt)
  rows.set(key, receipt)
}

async function absorbInterrupted(key) {
  if (!existsSync(started(key))) return
  const previous = read(started(key))
  const found = await db.agentTrigger.findFirst({ where: { name: previous.triggerName, agentId: previous.agentId },
    select: { id: true } })
  if (found) {
    const delivery = await db.agentTriggerDelivery.findFirst({ where: { triggerId: found.id },
      select: { id: true, status: true } })
    const run = delivery && await db.run.findUnique({ where: { triggerDeliveryId: delivery.id }, select: { status: true } })
    if (!(run && terminal.includes(run.status))) {
      throw new Error('Prior scheduled assignment is still active or unreconciled')
    }
  }
  retain(key, { key, status: 'missing', reason: 'Prior attempt interrupted before proof was retained' })
}

async function runTurn(pair, arm, { team, project, agent }) {
  const key = `${pair.id}-${arm}`
  const target = await request('/api/v1/messaging/channels', {
    label: `G5 ${key} ${randomUUID().slice(0, 8)}`, teamId: team.id, projectId: project.id, visibility: 'protected',
  })
  await request(`/api/v1/agents/${agent.id}/bindings`, { channelId: target.id })
  const thread = await db.thread.findFirstOrThrow({ where: { channelId: target.id, agentId: null }, select: { id: true } })
  const memories = []
  for (const memory of pair.memories) {
    const saved = await request('/api/v1/agents/thoughts', { content: memory.text, audienceType: 'channel',
      channelId: target.id, projectId: project.id, importance: 1 })
    assert(saved.content === memory.text && saved.memoryType === 'semantic' && saved.embeddingFailed === false)
    memories.push({ ...memory, id: saved.id })
  }
  const query = pair[arm]
  activate('active.json', { key, query, memories, target: pair.target, channelId: target.id, threadId: thread.id })
  const since = new Date()
  const due = new Date(+since + 5000).toISOString()
  const triggerName = 'G5 ' + key + ' ' + randomUUID().slice(0, 8)
  write(started(key), { key, triggerName, channelId: target.id, threadId: thread.id, agentId: agent.id, due })
  const trigger = await request(`/api/v1/workflows/agents/${agent.id}/triggers`, { type: 'scheduled', name: triggerName,
    visibility: 'team', targetChannelId: target.id, targetThreadId: thread.id, nextRunAt: due,
    config: { mode: 'once', at: due, cron: '* * * * *', timezone: 'UTC', prompt: query } })
  const delivery = await waitFor(() => db.agentTriggerDelivery.findFirst({
    where: { triggerId: trigger.id }, select: { id: true, status: true },
  }).then(row => row?.status === 'delivered' ? row : null), 80_000)
  assert.ok(delivery)
  const run = await waitFor(() => db.run.findUnique({ where: { triggerDeliveryId: delivery.id },
    select: { id: true, status: true, startedAt: true, finishedAt: true, agentId: true, threadId: true, contextStrategy: true },
  }).then(row => row && terminal.includes(row.status) ? row : null), 240_000)
  assert(run && run.agentId === agent.id && run.threadId === thread.id && run.startedAt && run.finishedAt)
  const event = await waitFor(() => db.taskEvent.findFirst({ where: {
    eventType: 'run.stages', createdAt: { gte: since }, payload: { path: ['runId'], equals: run.id },
  }, select: { payload: true } }), 20_000)
  const recalls = await db.thoughtRecall.findMany({ where: { runId: run.id }, orderBy: { rankPosition: 'asc' },
    select: { thoughtId: true, rankPosition: true, wasInjected: true } })
  const memoryKeys = new Map(memories.map(({ id, key }) => [id, key]))
  const scoped = recalls.every(row => memoryKeys.has(row.thoughtId))
  const attempts = event?.payload?.attempts
  const main = Array.isArray(attempts) ? attempts.filter(row => row.purpose === 'main') : []
  activate('finish.json', { key, runId: run.id, mainLedger: main[0]?.promptTokensByAdapter ?? null,
    completed: run.status === 'completed' && scoped && main.length > 0 })
  const path = join(session, `observation-${key}.json`)
  const observed = await waitFor(() => {
    if (!existsSync(path)) return null
    try { return read(path) } catch { return null }
  }, 15_000)
  retain(key, { ...(observed ?? { key, status: 'missing', reason: 'No reconciled wire receipt' }),
    triggerId: trigger.id, runId: run.id, contextStrategy: run.contextStrategy, providerMainAttempts: main.length,
    retainedRecallRows: scoped ? recalls.map(row => ({ key: memoryKeys.get(row.thoughtId), rank: row.rankPosition,
      injectedByRunLedger: row.wasInjected })) : null })
  rmSync(join(session, 'active.json'))
  rmSync(join(session, 'finish.json'))
}

const manifest = { revision, appRevision, model, tokenizer, workerSha256: process.env.G4_WORKER_INFERENCE_SHA256,
  ...(contextStrategy === 'agent_managed' ? { contextStrategy } : {}) }
let stop = 'assignments-exhausted'
let inProgress = null
try {
  mkdirSync(study, { recursive: true })
  const freeze = join(study, 'manifest.json')
  if (existsSync(freeze)) assert.deepEqual(read(freeze), manifest)
  else write(freeze, manifest)
  for (const pair of plan) {
    for (const arm of ['positive', 'negative']) {
      const key = `${pair.id}-${arm}`
      if (existsSync(completion(key))) rows.set(key, read(completion(key)))
      else await absorbInterrupted(key)
    }
  }
  const falsified = () => plan.find(({ id }) => {
    const positive = rows.get(`${id}-positive`)
    const negative = rows.get(`${id}-negative`)
    return positive?.status === 'observed' && positive.firstMain.positiveEvidence && negative?.status === 'observed'
      && (negative.firstAny.optional || negative.firstMain.optional)
  })
  if (falsified()) stop = 'confirmed-optional-injection'
  else {
    let host
    let pairsAttempted = 0
    for (const pair of plan) {
      const positiveKey = `${pair.id}-positive`
      const negativeKey = `${pair.id}-negative`
      if (rows.has(negativeKey)) continue
      const retainedControl = rows.get(positiveKey)
      if (retainedControl && (retainedControl.status !== 'observed' || !retainedControl.firstMain.positiveEvidence)) continue
      if (pairsAttempted >= maxPairs) {
        stop = 'reserved-pair-count-reached'
        break
      }
      host ??= await fixture()
      if (!retainedControl) {
        inProgress = positiveKey
        await runTurn(pair, 'positive', host)
      }
      const positive = rows.get(positiveKey)
      if (positive.status !== 'observed' || !positive.firstMain.positiveEvidence) {
        stop = 'positive-control-unverified'
        break
      }
      inProgress = negativeKey
      await runTurn(pair, 'negative', host)
      pairsAttempted++
      if (falsified()) {
        stop = 'confirmed-optional-injection'
        break
      }
      if (rows.get(negativeKey).status !== 'observed') {
        stop = 'negative-observation-missing'
        break
      }
    }
  }
} catch {
  stop = 'operator-reconciliation-required'
  process.exitCode = 1
} finally {
  write(join(session, 'g5-summary.json'), { manifest, stop, inProgress, families: summarize(rows) })
  await db.$disconnect()
}
