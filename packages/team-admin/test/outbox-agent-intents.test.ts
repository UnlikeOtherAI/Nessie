import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { prepareOutboxItems, reviseOutboxItems, type OutboxPrepareInput } from '../src/outbox/prepare.js'
import { readOutboxToolHistory } from '../src/outbox/agent-history.js'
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
  assert.deepEqual((await revise('Changed', 'edit')).revised, [itemId])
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
