import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseScenario } from '@nessie/mock-llm'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.ts'

import { verifyLiveCalibration } from '../../scripts/agent-permissions/member-page-boundaries.mjs'

const output = process.env.MEMBER_PAGE_OUTPUT
const save = (name, data) => writeFileSync(join(output, name + '.json'), JSON.stringify(data) + '\n', { flag: 'wx' })
const sha = text => createHash('sha256').update(text).digest('hex')
const product = process.env.MEMBER_PAGE_PRODUCT ?? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
assert.match(product, /^[0-9a-f]{40}$/)
const key = { entry: '09.05', transport: 'agent-tool', principalMode: 'exact-space-authorized-member',
  operation: 'retain-page-version-and-placement', stage: 'read', audience: 'exact-space-scoped-context' }
const arms = ['calibration', 'allow', 'deny', 'control']
const calibration = { apiDecision: 'signed member 200', apiEffect: 'assigned version and space', agentDecision: 'member allowed',
  agentEffect: 'exact version retained', start: 'enclosing stream observed', admission: 'enclosing admission verified' }
const observers = Object.fromEntries(Object.keys(calibration).map(role => [role, 'member-page-' + role]))

test('ordinary members retain the assigned version and placement through the worker', { timeout: 1800000 }, async t => {
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const db = new URL(process.env.DATABASE_URL)
  assert.deepEqual([db.hostname, db.pathname, db.searchParams.has('host')], ['127.0.0.1', '/member_page_test', false])
  const provider = await startRunScopedMockProvider(t, parseScenario({ name: 'ordinary-read', turns: [{ text: 'Done.' }] }))
  Object.assign(process.env, { NESSIE_DB_URL: db.href, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: provider.url + '/v1', NESSIE_MODEL_API_KEY: 'synthetic-member-page' })
  const { PrismaClient } = await import('@prisma/client')
  const { createServerContext } = await import('../../api/src/lib/server-context.ts')
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.ts')
  const { createSignedChatBulkEntry } = await import('./signed-chat-bulk-entry.ts')
  const { startMockPipeline } = await import('./pipeline.ts')
  const { executeRunJob } = await import('../src/run/execute.ts')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const server = createServerContext()
  const prisma = new PrismaClient()
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  t.after(() => server.disconnectPrismaClient())
  assert.equal(await prisma.organization.count(), 0)
  const cases = []
  for (let n = 0; n < 50; n++) {
    const marker = 'Assigned sample ' + randomUUID()
    const s = await setupTriggerResources(t, { prisma, restrictedText: marker })
    const { organizationId, teamId, projectId, channelId, userId } = s.scope
    const { id: control } = await prisma.user.create({ data: { displayName: 'Second assigned reader' } })
    s.extraUserIds.push(control)
    for (const [model, field, id] of [['organizationMember', 'organizationId', organizationId],
      ['teamMember', 'teamId', teamId], ['projectMember', 'projectId', projectId], ['channelMember', 'channelId', channelId]]) {
      await prisma[model].create({ data: { userId: control, role: 'member', [field]: id } })
    }
    const space = s.privateSpaceId
    await prisma.knowledgeSpaceMember.create({ data: { organizationId, spaceId: space, userId: control } })
    const chat = actor => createSignedChatBulkEntry(t, { ...s, scope: { ...s.scope, userId: actor } },
      { server, ordinaryManual: true, observeMeasuredRequest(event, transportId, attempt, requestId) {
        if (attempt) appendFileSync(join(output, 'http-time.ndjson'), JSON.stringify({ event, transportId, attempt,
          requestId, actor, at: performance.now(), utc: new Date().toISOString() }) + '\n')
      } }, pipeline.deps.realtimeTransport)
    const primary = await chat(userId)
    const secondary = await chat(control)
    const page = s.restrictedPage.id
    const version = s.restrictedPage.latestVersion.id
    const row = { ...key, team: teamId, fixtureRevision: version, observers }
    const lanes = {}
    for (const arm of arms) {
      const target = await (['calibration', 'control'].includes(arm) ? secondary : primary).prepare('01.01')
      const attempts = { api: randomUUID(), agent: randomUUID() }
      lanes[arm] = { target, attempts }
      if (arm === 'allow' || arm === 'deny') row[arm] = { attempts, targets: { api: page, agent: page }, principal: userId,
        starts: 0, taskScope: target.threadId, grantRevision: arm === 'allow' ? 'direct' : 'withdrawn',
        expectedDigest: sha(JSON.stringify([page, version, space, marker])),
        signals: { api: arm === 'allow' ? 'HTTP 200' : 'HTTP 403', agent: arm === 'allow' ? 'allow' : 'deny' } }
    }
    cases.push({ primary, secondary, plan: { organizationId, userId, control, page, version, space, marker, lanes, row } })
  }
  save('plan', { product, key, fixture: process.env.MEMBER_PAGE_FIXTURE, observers: Object.fromEntries(
    Object.entries(calibration).map(([role, text]) => [observers[role], { role, calibrationDigest: sha(text) }])),
    cases: cases.map(c => c.plan) })
  for (const arm of arms) {
    if (arm === 'deny') for (const { plan } of cases) {
      await prisma.knowledgeSpaceMember.delete({ where: { spaceId_userId: { spaceId: plan.space, userId: plan.userId } } })
    }
    const runs = new Map()
    const responses = await Promise.all(cases.map(async c => {
      const { plan } = c
      const chat = ['calibration', 'control'].includes(arm) ? c.secondary : c.primary
      const lane = plan.lanes[arm]
      const page = await chat.api.withEvidenceAttempt(lane.attempts.api, () => chat.api.observeRead(plan.page))
      return { page, chat, plan, lane }
    }))
    save(arm + '-http', responses.map(({ page }) => page))
    for (const { chat, plan, lane } of responses) {
      const { run, evidence } = await chat.start('01.01', 'http', lane.target, pipeline.deps)
      runs.set(run.id, { plan, lane, message: evidence.messageId, ingress: evidence.ingress.requestId })
    }
    const done = Promise.withResolvers()
    const abort = new AbortController()
    let finished = 0
    const timer = setTimeout(() => done.reject(Error('Page read batch deadline')), 600000)
    const subscriber = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
      try {
        const payload = RunExecuteJobPayloadSchema.parse(job.payload)
        const { plan, lane, ingress, message } = runs.get(payload.runId)
        const id = lane.attempts.agent
        const scenario = parseScenario({ name: 'read-assigned-page', turns: [
          { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_page_read'] } }] },
          { toolCalls: [{ toolName: 'kb_page_read', toolCallId: id, arguments: { pageId: plan.page, versionId: plan.version } }] },
          { text: 'Read request finished.' },
        ] })
        const { wire } = await provider.withRun(payload.runId, scenario, () => executeRunJob(pipeline.deps, payload,
          { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))
        const tool = wire.flat().filter(m => m.role === 'tool' && m.toolCallId === id)
        save(id, { run: payload.runId, ingress, message, tool })
        assert.ok(tool.length)
        if (++finished === cases.length) done.resolve()
      } catch (error) { done.reject(error); throw error }
    }, { signal: abort.signal, concurrency: 3 })
    try { await done.promise } finally { clearTimeout(timer); abort.abort(); await subscriber.done }
    if (arm === 'calibration') {
      const receipt = verifyLiveCalibration(output)
      save('calibration-ready', { receipt, verifiedTick: performance.now(), verifiedAt: new Date().toISOString() })
    }
  }
  t.after(() => prisma.$disconnect())
})
