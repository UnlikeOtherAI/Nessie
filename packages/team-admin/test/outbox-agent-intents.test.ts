import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { prepareOutboxItems, reviseOutboxItems, type OutboxPrepareInput } from '../src/outbox/prepare.js'
import { readOutboxToolHistory } from '../src/outbox/agent-history.js'
import { sendBackOutboxItems } from '../src/outbox/answers.js'
import { outboxFixture } from './outbox-fixture.js'

test('planning, intentional additional sends, explicit replace, replay and historical authority', async t => {
  const f = await outboxFixture(t)
  const scope = { agentId: f.agent.id, organizationId: f.organization.id, teamId: f.team.id }
  const message = f.message('same@example.test', { intentId: 'first' })
  const runId = randomUUID()
  const prepare = (options: Partial<OutboxPrepareInput>) => f.prisma.$transaction(tx => prepareOutboxItems(tx, {
    ...scope, request: { title: 'Local sales', planningToken: 'plan' }, channel: 'email', endpointId: f.email.id,
    requestedByUserId: null, runId, threadId: null, now: new Date(), messages: [message], ...options,
  }))
  const [first, concurrent] = await Promise.all([prepare({ idempotencyKey: 'batch' }), prepare({ idempotencyKey: 'batch' })])
  const itemId = first.created[0]!.id
  assert.deepEqual(first.created, concurrent.created)
  assert.equal([first, concurrent].filter(r => r.replayed).length, 1)
  assert.equal(first.request.id, concurrent.request.id)
  const request = { id: first.request.id }
  const second = await prepare({ request, messages: [{ ...message, intentId: 'follow-up' }] })
  assert.notEqual(second.created[0]!.id, itemId)
  assert.notEqual((await prepare({ request: { title: 'Local sales', planningToken: 'another' } })).request.id, request.id)
  assert.equal((await prepare({ request, messages: [{ ...message, body: 'different' }] })).refused.length, 1)
  await assert.rejects(prepare({ idempotencyKey: 'batch', messages: [{ ...message, body: 'changed' }] }), /different input/)

  const revise = (body: string, key: string, writableEndpoints: string[] = [f.email.id]) =>
    f.prisma.$transaction(tx => reviseOutboxItems(tx, scope,
      [{ itemId, expectedRevision: 0, subject: 'Hello', body }], new Date(), { key, writableEndpoints }))
  assert.deepEqual((await revise('Changed', 'edit')).revised, [itemId])
  assert.deepEqual(await revise('Changed', 'edit'), { revised: [], refused: [], replayed: [itemId] })
  assert.equal((await revise('Changed', 'edit', [])).refused.length, 1)
  await assert.rejects(revise('Different', 'edit'), /different input/)
  assert.equal((await revise('Old revision', 'new-edit')).refused.length, 1)
  const replacement = { ...message, intentId: undefined, replacesItemId: itemId, expectedRevision: 1, body: 'Reviewed again' }
  const update = await prepare({ request, idempotencyKey: 'replace', messages: [replacement] })
  assert.deepEqual(update.replaced, [itemId])
  assert.deepEqual((await prepare({ request, idempotencyKey: 'replace', messages: [replacement] })).replaced, [itemId])
  assert.equal((await prepare({ request, messages: [replacement] })).refused.length, 1)
  await f.prisma.outboxItem.update({ where: { id: itemId }, data: { status: 'scheduled', scheduledFor: new Date(),
    scheduledByUserId: f.reviewer.id, scheduleId: randomUUID() } })
  assert.match((await prepare({ request, messages: [{ ...replacement, expectedRevision: 2 }] })).refused[0]!.reason,
    /cancel the schedule/)
  const where = { organizationId: f.organization.id, teamId: f.team.id }
  const page = await readOutboxToolHistory(f.prisma, itemId, where, {}, [f.email.id])
  assert.ok('versions' in page && page.versions.length === 3 && !('body' in page.versions[0]!))
  const prior = await readOutboxToolHistory(f.prisma, itemId, where, { version: 1 }, [f.email.id])
  assert.ok('body' in prior && prior.body === message.body)
  await assert.rejects(readOutboxToolHistory(f.prisma, itemId, where, { version: 1 }, []))
  await assert.rejects(readOutboxToolHistory(f.prisma, itemId, { ...where, teamId: f.otherTeam.id }, { version: 1 }))
})

test('an owner names a private From and the authoring agent revises that draft for review', async t => {
  const f = await outboxFixture(t)
  const organizationId = f.organization.id, teamId = f.team.id, agentId = f.agent.id
  const address = 'robin@example.test'
  const mailbox = await f.prisma.mailboxConnection.create({ data: { organizationId, ownerUserId: f.requester.id,
    createdByUserId: f.requester.id, label: 'Robin', address, username: address, imapHost: 'example.test',
    smtpHost: 'example.test', imapPort: 993, smtpPort: 465 } })
  const room = await f.prisma.channel.create({ data: { organizationId, teamId, projectId: f.team.projectId,
    slug: 'sales', label: 'Sales' } })
  const thread = await f.prisma.thread.create({ data: { channelId: room.id, title: 'Introductions' } })
  const request = await f.prisma.message.create({ data: { threadId: thread.id, userId: f.requester.id,
    role: 'user', content: 'Prepare an introduction from other-robin@example.test.' } })
  const run = await f.prisma.run.create({ data: { agentId, threadId: thread.id, triggerMessageId: request.id,
    status: 'running' } })
  const selection = { address, ownerUserId: f.requester.id, requesterMessageId: request.id }
  const prepare = (privateFrom: OutboxPrepareInput['privateFrom']) => f.prisma.$transaction(tx => prepareOutboxItems(tx, {
    organizationId, teamId, agentId, endpointId: f.email.id, channel: 'email', request: { title: 'Introductions' },
    messages: [f.message('bistro@example.test')], requestedByUserId: f.requester.id, runId: run.id,
    threadId: thread.id, privateFrom, now: new Date(),
  }))
  await assert.rejects(prepare(selection), { code: 'OUTBOX_SENDER_UNAVAILABLE' })
  await f.prisma.message.update({ where: { id: request.id }, data: { content: 'Prepare one draft from ROBIN@example.test.' } })
  await assert.rejects(prepare({ ...selection, ownerUserId: f.teammate.id }), { code: 'OUTBOX_SENDER_UNAVAILABLE' })
  await assert.rejects(prepare({ ...selection, requesterMessageId: randomUUID() }), { code: 'OUTBOX_SENDER_UNAVAILABLE' })
  const result = await prepare(selection)
  const itemId = result.created[0]!.id
  const saved = () => f.prisma.outboxItem.findUniqueOrThrow({ where: { id: itemId } })
  const before = await saved()
  assert.equal(before.emailSenderAddress, address)
  assert.ok(before.emailSenderEndpointId && before.emailSenderEndpointId !== f.email.id)
  assert.equal(before.status, 'to_review')
  await f.prisma.$transaction(tx => sendBackOutboxItems(tx, f.scope(f.requester.id), itemId,
    { expectedRevision: 0, note: 'Ask about lunch service', everyWaiting: false }))
  const revision = { itemId, expectedRevision: 1, subject: 'Lunch service', body: 'How many portions do you prepare?' }
  const revise = (id: string, endpoints: string[]) => f.prisma.$transaction(tx => reviseOutboxItems(tx,
    { organizationId, teamId, agentId: id }, [revision], new Date(), { writableEndpoints: endpoints }))
  assert.equal((await revise(randomUUID(), [f.email.id])).refused.length, 1)
  assert.equal((await revise(agentId, [])).refused.length, 1)
  assert.deepEqual((await revise(agentId, [f.email.id])).revised, [itemId])
  assert.equal((await revise(agentId, [f.email.id])).refused.length, 1)
  const after = await saved()
  assert.deepEqual([after.status, after.revision, after.subject, after.body], ['to_review', 2, revision.subject, revision.body])
  assert.deepEqual([after.endpointId, after.emailSenderEndpointId, after.emailSenderAddress, after.recipientAddress],
    [before.endpointId, before.emailSenderEndpointId, before.emailSenderAddress, before.recipientAddress])
  assert.equal(after.sentAt, null)
  assert.equal(after.scheduledFor, null)
  assert.equal(await f.prisma.mailboxConnectionAgentAccess.count({ where: { connectionId: mailbox.id } }), 0)
})

test('daily and catch-up requests across writers cannot reserve one prospect twice', async t => {
  const f = await outboxFixture(t)
  const prepare = (title: string, address: string, options: Partial<OutboxPrepareInput> = {}) =>
    f.prisma.$transaction(tx => prepareOutboxItems(tx, {
      organizationId: f.organization.id, teamId: f.team.id, agentId: f.agent.id,
      request: { title }, channel: 'email', endpointId: f.email.id, firstContactOnly: true,
      requestedByUserId: null, runId: randomUUID(), threadId: null, now: new Date(),
      messages: [f.message(address, { intentId: title })], ...options,
    }))
  const specialist = await f.prisma.agent.create({ data: {
    organizationId: f.organization.id, teamId: f.team.id, name: 'Catch-up writer',
  } })
  const results = await Promise.all([prepare('Daily', 'First@example.test'),
    prepare('Catch-up', 'first@example.test', { agentId: specialist.id })])
  assert.equal(results.flatMap(r => r.created).length, 1)
  assert.deepEqual(results.flatMap(r => r.duplicates), ['first@example.test'])
  const request = { id: results.find(r => r.created.length)!.request.id }
  const retry = await prepare('chunk-2', 'first@example.test', {
    request, agentId: results[0]!.created.length ? f.agent.id : specialist.id,
    firstContactOnly: false, implicitIntentIds: new Set(['chunk-2']),
  })
  assert.deepEqual(retry.duplicates, ['first@example.test'])
  assert.equal((await prepare('Separate', 'first@example.test', { firstContactOnly: false })).created.length, 1)
})
