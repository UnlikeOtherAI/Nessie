import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceDraftService } from '../src/services/finance-drafts/service.js'
import { lockFinanceDraftTeam } from '../src/services/finance-drafts/receipts.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

dbTest('two replicas commit one exact-key create; receipt read waits for commit and survives a lost response', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const replica = createFinanceDraftService(f.deps)
  const body = f.request()
  const results = await Promise.all([f.drafts.save(f.state.actor, body), replica.save(f.state.actor, body)])
  assert.deepEqual(results[0]!.receipt, results[1]!.receipt)
  assert.equal(results.filter(result => !result.replayed).length, 1)
  assert.equal(await f.prisma.financeDraft.count({ where: { id: body.draftId } }), 1)
  assert.equal(await f.prisma.financeDraftOperation.count({ where: { draftId: body.draftId } }), 1)
  assert.equal(await f.prisma.financeDraftEvent.count({ where: { draftId: body.draftId } }), 1)
  const receipt = await replica.receipt(f.state.actor, body.key)
  assert.deepEqual(receipt.receipt, results[0]!.receipt)
  const edited = { ...body, content: f.content('record-1', '101') }
  await assert.rejects(replica.save(f.state.actor, edited), { code: 'FINANCE_DRAFT_KEY_CONFLICT' })
  const entered = gate(); const finish = gate()
  const holder = f.prisma.$transaction(async tx => {
    await lockFinanceDraftTeam(tx, f.org.id, f.team.id)
    entered.release(); await finish.promise
  }, { timeout: 10000 })
  await entered.promise
  let readFinished = false
  const waiting = replica.receipt(f.state.actor, body.key).then(value => { readFinished = true; return value })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(readFinished, false)
  finish.release(); await holder
  assert.deepEqual((await waiting).receipt, receipt.receipt)
})

dbTest('same revision saves and creates conflict across tabs; deleted IDs cannot be resurrected', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const replica = createFinanceDraftService(f.deps)
  const body = f.request()
  const competing = { ...body, key: randomUUID(), content: f.content('record-2') }
  const creates = await Promise.allSettled([f.drafts.save(f.state.actor, body), replica.save(f.state.actor, competing)])
  assert.equal(creates.filter(result => result.status === 'fulfilled').length, 1)
  const a = { ...body, key: randomUUID(), expectedRevision: 1, content: f.content('record-1', '20') }
  const b = { ...a, key: randomUUID(), content: f.content('record-1', '30') }
  const saves = await Promise.allSettled([f.drafts.save(f.state.actor, a), replica.save(f.state.actor, b)])
  assert.equal(saves.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal((saves.find(result => result.status === 'rejected') as PromiseRejectedResult).reason.code,
    'FINANCE_DRAFT_REVISION_CONFLICT')
  const deleteInput = { contractVersion: 1 as const, key: randomUUID(), draftId: body.draftId, expectedRevision: 2 }
  const deleted = await f.drafts.delete(f.state.actor, deleteInput)
  assert.equal(deleted.receipt.revision, 3)
  assert.equal((await replica.delete(f.state.actor, deleteInput)).replayed, true)
  for (const expectedRevision of [0, 2, 3]) await assert.rejects(replica.save(f.state.actor,
    { ...body, expectedRevision, key: randomUUID() }), { code: 'FINANCE_DRAFT_GONE' })
  await assert.rejects(replica.get(f.state.actor, body.draftId), { code: 'FINANCE_DRAFT_GONE' })
  assert.deepEqual((await replica.list(f.state.actor, { limit: 25 })).drafts, [])
  assert.equal(await f.prisma.financeDraftEvent.count({ where: { draftId: body.draftId } }), 3)
  const events = await f.prisma.financeDraftEvent.findMany({ where: { draftId: body.draftId }, orderBy: { sequence: 'asc' } })
  assert.deepEqual(events.map(event => event.revision), [1, 2, 3])
  assert.ok(events.every(event => event.kind.startsWith('draft.') && event.knownAt.getTime() === event.effectiveAt.getTime()))
  await assert.rejects(f.prisma.financeDraft.update({ where: { id: body.draftId },
    data: { revision: 4, deletedAt: null } }))
  await assert.rejects(f.prisma.financeDraft.delete({ where: { id: body.draftId } }))
  await assert.rejects(f.prisma.financeDraftEvent.update({ where: { sequence: events[0]!.sequence }, data: { kind: 'invoice.issue' } }))
})

dbTest('save paused after CRM read loses to deletion or namespace retirement without a new receipt', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const first = f.request(); await f.drafts.save(f.state.actor, first)
  let entered = gate(); let finish = gate()
  const slow = createFinanceDraftService({ ...f.deps, clients: { resolve: async (actor, ref) => {
    const result = await f.service.resolve(actor, ref)
    entered.release(); await finish.promise
    return result
  } } })
  const staleSave = slow.save(f.state.actor, { ...first, key: randomUUID(), expectedRevision: 1 })
  await entered.promise
  await f.drafts.delete(f.state.actor, { contractVersion: 1, key: randomUUID(),
    draftId: first.draftId, expectedRevision: 1 })
  finish.release()
  await assert.rejects(staleSave, { code: 'FINANCE_DRAFT_GONE' })
  const second = f.request(); await f.drafts.save(f.state.actor, second)
  entered = gate(); finish = gate()
  const retiredSave = slow.save(f.state.actor, { ...second, key: randomUUID(), expectedRevision: 1 })
  await entered.promise
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { connectionRef: 'replacement' } })
  finish.release()
  await assert.rejects(retiredSave, { code: 'FINANCE_DRAFT_BINDING_CHANGED' })
  assert.equal((await f.drafts.get(f.state.actor, second.draftId)).revision, 1)
  assert.equal(await f.prisma.financeDraftOperation.count({ where: { draftId: second.draftId } }), 1)
})

dbTest('unknown linked effect permanently blocks deletion; receipt and event metadata cannot be erased', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request(); await f.drafts.save(f.state.actor, body)
  const operation = await f.prisma.financeDraftOperation.create({ data: { id: randomUUID(), organizationId: f.org.id,
    teamId: f.team.id, actorId: f.state.actor.actor.actorId,
    actorSubject: f.state.actor.actionContext.uoaIdentity!.subject,
    key: randomUUID(), contractVersion: 1, inputHash: 'a'.repeat(64), draftId: body.draftId,
    action: 'future-effect-fixture', outcome: 'unknown', revision: 1 } })
  await assert.rejects(f.drafts.delete(f.state.actor, { contractVersion: 1, key: randomUUID(),
    draftId: body.draftId, expectedRevision: 1 }), { code: 'FINANCE_DRAFT_EFFECT_UNRESOLVED' })
  await assert.rejects(f.prisma.$executeRaw(Prisma.sql`UPDATE finance_drafts SET deleted_at = now(), revision = 2
    WHERE id = ${body.draftId}::uuid`))
  await assert.rejects(f.prisma.financeDraftOperation.delete({ where: { id: operation.id } }))
  await assert.rejects(f.prisma.financeDraftOperation.update({ where: { id: operation.id }, data: { outcome: 'not_applied' } }))
  assert.equal((await f.drafts.get(f.state.actor, body.draftId)).revision, 1)
  // This table contains only native draft receipts in production; the sentinel above tests a future writer's barrier.
  assert.equal(await f.prisma.financeDraftEvent.count({ where: { draftId: body.draftId, kind: { not: 'draft.create' } } }), 0)
})

dbTest('grant retirement after CRM read refuses the pending native commit without a receipt', async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const entered = gate(); const finish = gate()
  const slow = createFinanceDraftService({ ...f.deps, clients: { resolve: async (actor, ref) => {
    const result = await f.service.resolve(actor, ref)
    entered.release(); await finish.promise
    return result
  } } })
  const body = f.request()
  const pending = slow.save(f.state.actor, body)
  await entered.promise
  await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'create')!.id },
    data: { effect: 'deny' } })
  finish.release()
  await assert.rejects(pending, { code: 'FINANCE_DRAFT_POLICY_DENIED' })
  assert.equal(await f.prisma.financeDraft.count({ where: { id: body.draftId } }), 0)
  assert.deepEqual(await f.drafts.receipt(f.state.actor, body.key), { receipt: null })
})
