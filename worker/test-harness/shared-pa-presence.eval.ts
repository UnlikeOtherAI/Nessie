import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'

test('a placed PA answers another member from shared room content under both current authorities', {
  timeout: 360_000,
}, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const db = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.protocol, 'postgresql:')
  assert.ok(!db.searchParams.has('host'))
  const output = process.env.NESSIE_PA_PRESENCE_EVIDENCE
  assert.ok(output)
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim(), '')
  const build = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  mkdirSync(output)
  const files: { file: string; sha256: string }[] = []
  const save = (file: string, data: unknown) => {
    const bytes = JSON.stringify(data, null, 2) + '\n'
    writeFileSync(join(output, file), bytes, { flag: 'wx' })
    files.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  t.after(() => save('index.json', { build, files }))
  const scenario = parseScenario({ name: 'shared-room', turns: [{ text: 'No shared marker available.' }] })
  const seen: { main: boolean; input: string; tools: string[] }[] = []
  let sharedMarker = ''
  const model = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain, tools }) => {
    const input = JSON.stringify(messages)
    const names = tools.map(tool => (tool as { function: { name: string } }).function.name)
    seen.push({ main: isMain, input, tools: names })
    return isMain && sharedMarker && input.includes(sharedMarker)
      ? parseScenario({ name: 'shared-room', turns: [{ text: 'Room marker ' + sharedMarker }] }) : scenario
  } })
  t.after(() => model.close())
  assert.equal(new URL(model.url).hostname, '127.0.0.1')
  Object.assign(process.env, { NESSIE_DB_URL: process.env.DATABASE_URL, NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: model.url + '/v1',
    NESSIE_MODEL_API_KEY: 'fixture', OPENAI_API_KEY: 'fixture' })
  const { setupChatResources } = await import('../test/db/run-chat-resource-fixture.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { registerPersonalAssistantRoutes } = await import('../../api/src/routes/personal-assistant.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { startMockPipeline } = await import('./pipeline.js')
  const { createConversationRunAuthority } = await import('../src/run/execute/nested-manual-authority.js')
  const { createWorkerHumanAuthority } = await import('../src/run/human-authority.js')
  const s = await setupChatResources(t)
  const { prisma, scope, personal, ordinary } = s
  const { organizationId, channelId, teamId, userId } = scope
  const ownerId = personal.principalUserId!
  assert.notEqual(ownerId, userId)
  const routes = { ordinaryManual: true, register: registerPersonalAssistantRoutes }
  const owner = await triggerResourceApi(t, { ...scope, userId: ownerId }, s.authorId, routes)
  const sender = await triggerResourceApi(t, scope, s.authorId, routes)
  const placement = '/api/v1/messaging/channels/' + channelId + '/personal-assistant'
  const place = async () => {
    const added = await owner.request('POST', placement, {})
    assert.equal(added.status, 201, added.body)
    const binding = await prisma.agentBinding.findFirstOrThrow({ where: { agentId: personal.agentId, channelId,
      principalUserId: ownerId } })
    assert.ok(binding.placementAuthorizer)
    return binding.id
  }
  const remove = async () => {
    const result = await owner.request('DELETE', placement, {})
    assert.ok([200, 204].includes(result.status), result.body)
  }
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const cases = await Promise.all(['01.06', '01.08'].map(async entry => {
    const { id: threadId } = await prisma.thread.create({ data: { channelId } })
    return { entry, transport: 'worker', principalMode: 'private-owner', operation: 'read-conversation',
      stage: 'read', audience: entry === '01.06' ? 'channel' : 'shared-channel', build, teamId, channelId,
      threadId, requester: userId, owner: ownerId, agent: personal.agentId, resource: threadId,
      allowed: randomUUID(), withheld: randomUUID(), sharedClientId: randomUUID(),
      privateClientId: randomUUID(), postId: randomUUID() }
  }))
  const rows = cases.flatMap(c => [
    { ...c, arm: 'allow', sourceClientMessageId: c.sharedClientId, expectedMarker: c.allowed },
    { ...c, arm: 'deny', sourceClientMessageId: c.privateClientId, expectedAbsentMarker: c.withheld },
  ])
  save('plan.json', { build, rows, controls: ['missing-placement-proof', 'removed-and-replaced', 'owner-left-room'] })
  const prepare = async (threadId: string) => {
    const message = await s.send(threadId, [personal])
    await s.dispatch(message, [personal])
    const run = await s.findRun(message, personal.agentId)
    const payload = await s.queuedPayload(run.id)
    return { run, payload, verify: createConversationRunAuthority(pipeline.deps, payload.actorContext, run.id) }
  }
  const observeRefusal = async (work: Awaited<ReturnType<typeof prepare>>) => {
    const before = seen.length
    let reason: string | undefined
    try {
      await executeRunJob(pipeline.deps, work.payload, { attempt: 0, maxAttempts: 1 }, {})
    } catch (error) {
      assert.match(String(error), /authorize it again/)
      reason = String(error)
    }
    const persisted = await prisma.run.findUniqueOrThrow({ where: { id: work.run.id },
      select: { status: true, startedAt: true, _count: { select: { toolCalls: true } } } })
    assert.equal(persisted.startedAt, null)
    assert.equal(persisted._count.toolCalls, 0)
    assert.equal(seen.length, before)
    assert.equal(await prisma.message.count({ where: { clientMessageId: `run-reply:${work.run.id}` } }), 0)
    return { runId: work.run.id, reason, persisted, providerRequests: seen.length - before }
  }
  const control = await prisma.thread.create({ data: { channelId } })
  const legacy = await prepare(control.id)
  await assert.rejects(legacy.verify(), /authorize it again/)
  const oldRefusal = await observeRefusal(legacy)
  await s.finish(legacy.run.id)
  await remove()
  const bindingId = await place()
  for (const c of cases) {
    const url = '/api/v1/messaging/threads/' + c.threadId + '/messages'
    const shared = await owner.request('POST', url, { content: c.allowed, clientMessageId: c.sharedClientId })
    assert.equal(shared.status, 201, shared.body)
    const root = JSON.parse(shared.body).data.message.id
    const restricted = await owner.request('POST', url, { content: c.withheld,
      clientMessageId: c.privateClientId, rootMessageId: root })
    assert.equal(restricted.status, 201, restricted.body)
    const privateId = JSON.parse(restricted.body).data.message.id
    await prisma.messageBasisScope.create({ data: { messageId: privateId, organizationId,
      scopeType: 'user', scopeId: ownerId } })
    const ownerRead = await owner.request('GET', url + '/' + privateId)
    const senderRead = await sender.request('GET', url + '/' + root)
    const withheld = await sender.request('GET', url + '/' + privateId)
    assert.equal(ownerRead.status, 200)
    assert.equal(senderRead.status, 200)
    assert.equal(withheld.status, 200)
    assert.ok(ownerRead.body.includes(c.withheld))
    assert.ok(senderRead.body.includes(c.allowed) && !senderRead.body.includes(c.withheld))
    assert.ok(!withheld.body.includes(c.withheld))
    save(c.entry + '-api.json', { shared, restricted, ownerRead, senderRead, withheld, root, privateId })
    const targets = c.entry === '01.06' ? [ordinary, personal] : [personal]
    const ask = await sender.request('POST', url, { content: 'Zopakuj sdílenou značku z předchozí zprávy.',
      clientMessageId: c.postId, rootMessageId: root, agentMentions: targets.map(target => ({ ...target, type: 'agent' })) })
    assert.equal(ask.status, 201, ask.body)
    const messageId = JSON.parse(ask.body).data.message.id
    await s.dispatch(messageId, targets)
    assert.equal(await prisma.run.count({ where: { triggerMessageId: messageId } }), targets.length)
    const run = await s.findRun(messageId, personal.agentId)
    const payload = await s.queuedPayload(run.id)
    assert.equal(payload.actorContext.actor.actorId, userId)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, ownerId)
    await assert.rejects(createWorkerHumanAuthority(pipeline.deps, payload.actorContext)(), /authorize it again/)
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId! } })
    assert.equal((delivery.payload as Record<string, unknown>).presenceBindingId, bindingId)
    sharedMarker = c.allowed
    const start = seen.length
    await executeRunJob(pipeline.deps, payload, { attempt: 0, maxAttempts: 1 }, {})
    const wire = seen.slice(start)
    const execution = await prisma.run.findUniqueOrThrow({ where: { id: run.id },
      select: { status: true, startedAt: true, principalUserId: true } })
    const reply = await prisma.message.findFirst({ where: { threadId: c.threadId, clientMessageId: `run-reply:${run.id}` },
      select: { id: true, role: true, userId: true, onBehalfOfUserId: true, content: true, metadata: true } })
    save(c.entry + '-effects.json', { runId: run.id, execution, wire, reply })
    assert.ok(execution.startedAt)
    assert.ok(wire.some(record => record.main && record.input.includes(c.allowed)))
    assert.ok(wire.every(record => !record.input.includes(c.withheld)))
    assert.ok(wire.every(record => !record.tools.includes('kb_page_read')))
    assert.ok(reply, 'the run published a room reply')
    assert.equal(reply.role, 'user')
    assert.equal(reply.userId, ownerId)
    assert.equal(reply.onBehalfOfUserId, ownerId)
    assert.equal((reply.metadata as Record<string, unknown>).delegatedByAgentId, personal.agentId)
    assert.ok(reply.content.includes(c.allowed) && !reply.content.includes(c.withheld))
    const readReply = await sender.request('GET', url + '/' + reply.id)
    assert.equal(readReply.status, 200, readReply.body)
    assert.ok(readReply.body.includes(c.allowed) && !readReply.body.includes(c.withheld))
    save(c.entry + '-worker.json', { runId: run.id, issuer: userId, principal: ownerId, delivery: delivery.id,
      bindingId, messageId, reply: reply.id, wire, readReply })
  }
  const queued = await prepare(control.id)
  await queued.verify()
  await remove()
  const replacement = await place()
  assert.notEqual(replacement, bindingId)
  await assert.rejects(queued.verify(), /authorize it again/)
  const removedRefusal = await observeRefusal(queued)
  const next = await prisma.thread.create({ data: { channelId } })
  const left = await prepare(next.id)
  await left.verify()
  await prisma.channelMember.delete({ where: { channelId_userId: { channelId, userId: ownerId } } })
  await assert.rejects(left.verify(), /authorize it again/)
  save('revocations.json', { legacy: oldRefusal, removed: removedRefusal,
    left: await observeRefusal(left), bindingId, replacement })
})
