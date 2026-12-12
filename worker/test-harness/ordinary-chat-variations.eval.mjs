import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { appendFileSync, linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseScenario } from '@nessie/mock-llm'
import { runPermissionBatch } from '../../scripts/agent-permissions/run-permission-batch.mjs'
import { summarizePermissionOverlap } from '../../scripts/agent-permissions/permission-joint-measurement.mjs'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.ts'
import { checkObserver, observeConversation, observeGrant, observerEvents } from './chat-variation-observation.mjs'

const conversationKeys = JSON.parse(readFileSync(new URL('../../scripts/agent-permissions/conversation-page-keys.json', import.meta.url)))
const axes = process.env.ORDINARY_CHAT_INVENTORY_SHA256 ? conversationKeys :
  conversationKeys.filter(([entry]) => ['01.06', '16.05', '18.02'].includes(entry))
const output = process.env.ORDINARY_CHAT_OUTPUT ?? '/out'
const save = (file, value) => writeFileSync(join(output, file + '.json'), JSON.stringify(value) + '\n', { flag: 'wx' })
const now = () => performance.timeOrigin + performance.now()
const sha = s => createHash('sha256').update(s).digest('hex')

test('compare the signed member and native page read at each selected conversation entry', { timeout: 1_050_000 }, async t => {
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const database = new URL(process.env.DATABASE_URL)
  assert.equal(database.hostname, '127.0.0.1')
  assert.ok(!database.searchParams.has('host') && ['/ordinary_chat_wide_test', '/ordinary_chat_variations_test'].includes(database.pathname))
  const width = Number(process.env.ORDINARY_CHAT_WIDTH)
  assert.ok(Number.isInteger(width) && width >= axes.length && width <= 100)
  const base = parseScenario({ name: 'chat-variation', turns: [{ text: 'Done.' }] })
  const model = await startRunScopedMockProvider(t, base)
  Object.assign(process.env, { NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_API_KEY: 'synthetic-chat-variation' })
  const { startMockPipeline } = await import('./pipeline.ts')
  const { PrismaClient } = await import('@prisma/client')
  const { createServerContext } = await import('../../api/src/lib/server-context.ts')
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.ts')
  const { createSignedChatBulkEntry } = await import('./signed-chat-bulk-entry.ts')
  const { executeRunJob } = await import('../src/run/execute.ts')
  const { requireVoiceOccurrence } = await import('../../api/src/services/voice/voice-occurrence.ts')
  const { registerVoiceRoutes } = await import('../../api/src/routes/voice.ts')
  const { addPersonalAssistantPresence } = await import('@nessie/team-admin')
  const { ensurePersonalAssistantAgent } = await import('../../api/src/services/personal-assistant.ts')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma, deps } = pipeline
  const server = createServerContext()
  const url = new URL(process.env.DATABASE_URL)
  url.username = 'conversation_reader'
  const reader = new PrismaClient({ datasourceUrl: url.href })
  t.after(() => reader.$disconnect())
  const readerRole = await checkObserver(reader)
  assert.equal(await reader.run.count(), 0)
  const cases = []
  const requests = []
  // Bound active jobs while all signed conversation requests can overlap.
  let available = 3
  const waiting = []
  const executeBounded = async run => {
    if (available) available--
    else await new Promise(resolve => waiting.push(resolve))
    try { return await run() } finally {
      const next = waiting.shift()
      if (next) next()
      else available++
    }
  }
  for (let i = -1; i < width; i++) {
    const key = axes[Math.max(i, 0) % axes.length]
    const id = randomUUID()
    const marker = 'Assigned sample ' + randomUUID()
    const s = await setupTriggerResources(t, { prisma, restrictedText: marker })
    const { organizationId, teamId, channelId, agentId, userId } = s.scope
    const mentions = key[0] === '01.07' ? [] : [{ type: 'agent', agentId }]
    if (key[0] === '01.06') {
      await prisma.projectMember.create({ data: { projectId: s.scope.projectId, userId: s.authorId } })
      await prisma.channelMember.create({ data: { channelId, userId: s.authorId } })
      const pa = await ensurePersonalAssistantAgent(prisma, organizationId)
      await addPersonalAssistantPresence(prisma, { organizationId, teamId, channelId, userId: s.authorId })
      mentions.push({ type: 'agent', agentId: pa, principalUserId: s.authorId })
    }
    if (key[0] === '16.05') await prisma.channel.update({ where: { id: channelId }, data: { type: 'dm' } })
    const active = new Map()
    const chat = await createSignedChatBulkEntry(t, s, { server, register: registerVoiceRoutes, negotiatePaired: true,
      observeMeasuredRequest(phase, localId, attempt, productRequestId) {
        if (!attempt) return
        if (phase === 'request') active.set(localId, now())
        else {
          const interval = { key: id, attempt, requestId: id + '/' + localId, productRequestId,
            startEpochMs: active.get(localId), endEpochMs: now() }
          active.delete(localId)
          requests.push(interval)
          appendFileSync(join(output, 'requests.ndjson'), JSON.stringify(interval) + '\n')
        }
      } }, deps.realtimeTransport)
    const arms = {}
    for (const state of i === -1 ? ['allow'] : ['allow', 'deny']) {
      const voice = key[0] === '18.02'
      const paired = key[1] === 'mcp' ? await chat.prepare(key[0], key[1]) : null
      const room = paired ? { id: paired.threadId } : await prisma.thread.create({
        data: { channelId, ...(voice ? { agentId, startedByUserId: userId } : {}) },
      })
      let call = null
      if (voice) {
        const device = await prisma.voiceInstallation.create({ data: { organizationId, userId, platform: 'web' } })
        const session = await prisma.voiceSession.create({ data: { organizationId, userId, channelId, threadId: room.id,
          agentId, installationId: device.id, ledgerSessionId: randomUUID(), model: 'fixture', maxToolCalls: 4,
          maxDurationMs: 1_050_000, credentialExpiresAt: new Date(Date.now() + 1_050_000) } })
        await requireVoiceOccurrence(prisma, s.owner, session, true)
        call = session.id
      }
      const parent = call ? await reader.agentTriggerDelivery.findUniqueOrThrow({ where: { id: call },
        select: { id: true, triggerId: true, source: true, payload: true } }) : null
      if (parent) {
        assert.equal(parent.source, 'realtime_voice')
        assert.equal(parent.payload.responsibleUserId, userId)
      }
      const root = key[0] === '01.02' ? (await chat.postMessage(room.id)).messageId : null
      arms[state] = { thread: room.id, call, parent, root, paired, state,
        ingress: paired?.paired.ingressAttempt ?? randomUUID(), steer: randomUUID(),
        api: randomUUID(), agent: randomUUID(), control: randomUUID(), steerText: 'Please read assigned page ' + randomUUID() }
    }
    const members = await observeGrant(reader, s.privateSpaceId)
    assert.ok(members.includes(userId))
    const plan = { id, calibration: i === -1, key, ...s.scope, author: s.authorId, page: s.restrictedPage.id,
      version: s.restrictedPage.latestVersion.id, space: s.privateSpaceId, marker, mentions, arms,
      grants: { allow: members, deny: members.filter(m => m !== userId) },
      expected: { allow: { api: 200, markerDigest: sha(marker) },
        deny: { api: 403, worker: 'You do not have access to this knowledge page.' } },
      newStarts: key[0] === '16.05' ? 0 : 1 }
    cases.push({ plan, chat, s })
  }
  t.after(() => server.disconnectPrismaClient())
  t.after(() => pipeline.stop())
  save('freezing', { product: process.env.ORDINARY_CHAT_PRODUCT, fixture: process.env.ORDINARY_CHAT_FIXTURE,
    inventorySha256: process.env.ORDINARY_CHAT_INVENTORY_SHA256, readerRole, cases: cases.map(c => c.plan) })
  linkSync(join(output, 'freezing.json'), join(output, 'plan.json'))
  unlinkSync(join(output, 'freezing.json'))
  const runArm = async ({ plan, chat, s }, state) => {
    const { id, key, agentId, page, version, mentions } = plan
    const arm = plan.arms[state]
    const post = (attempt, url, body) => chat.api.withEvidenceAttempt(attempt, () => chat.api.observeSignedResource('POST', url, body))
    const send = (attempt, content, rootMessageId) => post(attempt, '/api/v1/messaging/threads/' + arm.thread + '/messages',
      { content, agentMentions: mentions, ...(rootMessageId ? { rootMessageId } : {}) })
    let first, message
    if (arm.paired) {
      const result = await chat.sendPaired(arm.paired)
      first = result.ingress
      message = result.messageId
    } else {
      first = arm.call ? await post(arm.ingress, '/api/v1/messaging/voice/sessions/' + arm.call + '/pa-send',
        { text: 'Read the assigned sample page.' }) : await send(arm.ingress, 'Read the assigned sample page.', arm.root)
      assert.equal(first.status, 201, first.body)
      const data = JSON.parse(first.body).data
      message = data.messageId ?? data.message.id
    }
    const ingressJob = await chat.dispatch(message, agentId, deps)
    const run = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: arm.thread, triggerMessageId: message } })
    const read = (attempt, actor) => chat.api.withEvidenceAttempt(attempt, () => chat.api.observeSignedResource(
      'GET', '/api/v1/knowledge/pages/' + page, undefined, actor))
    const signed = await read(arm.api, plan.userId)
    const control = state === 'deny' ? await read(arm.control, plan.author) : null
    const payload = await s.queuedPayload(run.id)
    const scenario = parseScenario({ name: 'conversation-read', turns: [
      { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_page_read'] } }] },
      { toolCalls: [{ toolName: 'kb_page_read', toolCallId: arm.agent, arguments: { pageId: page, versionId: version } }] },
      { text: 'Finished.' },
    ] })
    let steer = null
    const deliverSteer = async () => {
      const response = await send(arm.steer, arm.steerText, run.replyRootMessageId)
      assert.equal(response.status, 201, response.body)
      const messageId = JSON.parse(response.body).data.message.id
      const job = await chat.dispatch(messageId, agentId, deps)
      steer = { messageId, response, jobId: job.jobId }
    }
    const { wire } = await executeBounded(() => model.withRun(run.id, scenario,
      () => executeRunJob(deps, payload, { attempt: 1, maxAttempts: 1 }),
      key[0] === '16.05' ? deliverSteer : undefined))
    const tools = wire.flat().filter(m => m.role === 'tool' && m.toolCallId === arm.agent)
    const result = { id, state, first, message, ingressJob: ingressJob.jobId, signed, control, steer, runId: run.id,
      tools, sawSteer: wire.some(frame => frame.some(m => m.role === 'user' && JSON.stringify(m.content).includes(arm.steerText))),
      grants: await observeGrant(reader, plan.space), runs: await observeConversation(reader, arm.thread) }
    save(id + '-' + state, result)
    return run.id
  }
  const [cal, ...measured] = cases
  const runId = await runArm(cal, 'allow')
  const native = observerEvents('bulk-native-resource').filter(x => x.runId === runId)
  assert.equal(native.length, 1)
  assert.equal(native[0].reader.userId, cal.plan.userId)
  assert.equal(native[0].target.versionId, cal.plan.version)
  const physical = observerEvents('chat-physical-starts').filter(x => x.runId === runId)
  const [dbRun] = (await observeConversation(reader, cal.plan.arms.allow.thread)).filter(r => r.id === runId)
  assert.equal(physical.length, 1)
  assert.ok(dbRun.verified && dbRun.reads[0].output.includes(cal.plan.marker))
  assert.equal(String(physical[0].sequence), dbRun.starts[0].id)
  const [http] = observerEvents('private-matrix-http').filter(x => x.attempt === cal.plan.arms.allow.api)
  assert.equal(http.returnedVersionId, cal.plan.version)
  assert.equal(http.actor.userId, cal.plan.userId)
  assert.equal(http.status, 200)
  save('calibration', { runId, physical, native, http, cutoff: now(), readerRole })
  const results = {}
  for (const state of ['allow', 'deny']) {
    if (state === 'deny') for (const { plan } of measured) {
      const removed = await prisma.knowledgeSpaceMember.deleteMany({ where: { spaceId: plan.space, userId: plan.userId } })
      assert.equal(removed.count, 1)
    }
    const batch = await runPermissionBatch(measured, { concurrency: width, keyOf: c => c.plan.id,
      execute: c => runArm(c, state) })
    const ingress = new Set(measured.map(c => c.plan.arms[state].ingress))
    results[state] = { batch, ingress: summarizePermissionOverlap(requests.filter(r => ingress.has(r.attempt)), width) }
    save(state + '-batch', results[state])
  }
  save('summary', Object.fromEntries(Object.entries(results).map(([state, { batch, ingress }]) =>
    [state, { completed: batch.passed, errors: batch.failed, ingress }])))
  for (const [state, { batch }] of Object.entries(results)) {
    assert.equal(batch.failed, 0, state + ' case failures are recorded in ' + state + '-batch.json')
  }
})
