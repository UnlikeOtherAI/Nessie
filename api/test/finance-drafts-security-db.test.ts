import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { createFinanceDraftFixture } from './finance-drafts-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceDraftService } from '../src/services/finance-drafts/service.js'
import { lockFinanceDraftTeam } from '../src/services/finance-drafts/receipts.js'
import { retireArchivedTeamAccess } from '../src/services/team-archive.js'
import { createPolicyRule } from '../src/services/policy-rules.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const pauseDraftLoad = (prisma: PrismaClient) => {
  const entering = gate(), resume = gate()
  let once = true
  const db = new Proxy(prisma, { get(target, property) {
    if (property === 'financeDraft') return new Proxy(target.financeDraft, { get(delegate, method) {
      const value = Reflect.get(delegate, method)
      if (method === 'findFirst') return async (...args: unknown[]) => {
        if (once) { once = false; entering.release(); await resume.promise }
        return Reflect.apply(value, delegate, args)
      }
      return typeof value === 'function' ? value.bind(delegate) : value
    } })
    const value = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  return { db, entering, resume }
}

dbTest('original carrier and canonical roles govern draft reads; serialized claims cannot replace them', { timeout: 20000 }, async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request(); await f.drafts.save(f.state.actor, body)
  await assert.rejects(f.drafts.get(JSON.parse(JSON.stringify(f.state.actor)), body.draftId),
    { code: 'FINANCE_DRAFT_AUTHORITY_DENIED' })
  await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id, resourceType: 'finance_draft' } })
  await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: 'finance_draft', action: 'view', effect: 'allow', createdBy: f.state.actor.actor.actorId,
    bindings: [{ actorType: 'role', actorId: 'owner' }] })
  f.state.actor.actor.roles = ['owner']
  await assert.rejects(f.drafts.get(f.state.actor, body.draftId), { code: 'FINANCE_DRAFT_POLICY_DENIED' })
  f.human.state.role = 'owner'; f.state.actor = await f.human.admit()
  assert.equal((await f.drafts.get(f.state.actor, body.draftId)).revision, 1)
})
dbTest('archive withdrawal after CRM I/O prevents the pending native commit', { timeout: 20000 }, async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const entering = gate(), resume = gate(), body = f.request()
  const slow = createFinanceDraftService({ ...f.deps, clients: { resolve: async (actor, ref) => {
    const result = await f.service.resolve(actor, ref)
    entering.release(); await resume.promise; return result
  } } })
  const pending = assert.rejects(slow.save(f.state.actor, body), { code: 'FINANCE_DRAFT_AUTHORITY_DENIED' })
  await entering.promise
  try { await retireArchivedTeamAccess(f.prisma, { externalOrgId: f.org.externalOrgId!,
    externalTeamId: f.team.externalTeamId! }) } finally { resume.release() }
  await pending
  assert.equal(await f.prisma.financeDraft.count({ where: { id: body.draftId } }), 0)
  assert.equal(await f.prisma.financeDraftOperation.count({ where: { draftId: body.draftId } }), 0)
  assert.equal(await f.prisma.financeDraftEvent.count({ where: { draftId: body.draftId } }), 0)
})
dbTest('a delete held beyond its original authority deadline cannot write', { timeout: 20000 }, async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request(); await f.drafts.save(f.state.actor, body)
  const held = gate(), resume = gate(), entering = gate()
  const holder = f.prisma.$transaction(async tx => {
    await lockFinanceDraftTeam(tx, f.org.id, f.team.id); held.release(); await resume.promise
  }, { timeout: 15000 })
  await held.promise
  const db = new Proxy(f.prisma, { get(target, property) {
    if (property === '$transaction') return (...args: unknown[]) => {
      entering.release(); return Reflect.apply(target.$transaction, target, args)
    }
    const value = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  const replica = createFinanceDraftService({ ...f.deps, prisma: db })
  const pending = assert.rejects(replica.delete(f.state.actor, { contractVersion: 1, key: randomUUID(),
    draftId: body.draftId, expectedRevision: 1 }), { code: 'FINANCE_DRAFT_AUTHORITY_UNAVAILABLE' })
  await entering.promise
  f.human.state.now = Date.now() + 120000
  resume.release(); await holder; await pending
  f.human.state.now = null
  assert.equal((await f.prisma.financeDraft.findUniqueOrThrow({ where: { id: body.draftId } })).revision, 1)
  assert.equal(await f.prisma.financeDraftOperation.count({ where: { draftId: body.draftId } }), 1)
})
dbTest('protected tombstone errors reauthorize after their row read', { timeout: 20000 }, async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request(); await f.drafts.save(f.state.actor, body)
  await f.drafts.delete(f.state.actor, { contractVersion: 1, key: randomUUID(),
    draftId: body.draftId, expectedRevision: 1 })
  const held = pauseDraftLoad(f.prisma)
  const replica = createFinanceDraftService({ ...f.deps, prisma: held.db })
  const pending = assert.rejects(replica.get(f.state.actor, body.draftId), (error: unknown) => {
    const failure = error as { code: string; details?: unknown }
    assert.equal(failure.code, 'FINANCE_DRAFT_POLICY_DENIED'); assert.equal(failure.details, undefined); return true
  })
  await held.entering.promise
  try { await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
    data: { effect: 'deny' } }) } finally { held.resume.release() }
  await pending
})
dbTest('final refusal disposes a FileService stream before handoff', { timeout: 20000 }, async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const file = await f.linkedFile(), body = f.request()
  body.content.evidence = [{ attachmentId: file.attachment.id, purpose: 'supporting' }]
  await f.drafts.save(f.state.actor, body)
  const stream = Readable.from(['bytes that must not be delivered'])
  const fileService = { openStream: async () => {
    await f.prisma.policyRule.update({ where: { id: f.grants.find(rule => rule.action === 'view')!.id },
      data: { effect: 'deny' } })
    return { attachment: file.attachment, stream }
  } } as unknown as FileService
  const replica = createFinanceDraftService({ ...f.deps, fileService })
  await assert.rejects(replica.file(f.state.actor, body.draftId, file.attachment.id), { code: 'FINANCE_DRAFT_POLICY_DENIED' })
  assert.equal(stream.destroyed, true)
})
dbTest('exact create/save/delete retry reconciles an operation committed after its empty preflight lookup', { timeout: 20000 }, async t => {
  const f = await createFinanceDraftFixture(); t.after(f.close)
  const body = f.request()
  for (const [action, request] of [
    ['save', body], ['save', { ...body, key: randomUUID(), expectedRevision: 1 }],
    ['delete', { contractVersion: 1 as const, key: randomUUID(), draftId: body.draftId, expectedRevision: 2 }],
  ] as const) {
    const held = pauseDraftLoad(f.prisma), replica = createFinanceDraftService({ ...f.deps, prisma: held.db })
    const attempt = action === 'save' ? replica.save(f.state.actor, request as typeof body)
      : replica.delete(f.state.actor, request)
    await held.entering.promise
    let receipt
    try { receipt = action === 'save' ? await f.drafts.save(f.state.actor, request as typeof body)
      : await f.drafts.delete(f.state.actor, request) } finally { held.resume.release() }
    assert.deepEqual((await attempt).receipt, receipt.receipt)
    assert.equal((await f.drafts.receipt(f.state.actor, request.key)).receipt?.operationId, receipt.receipt.operationId)
  }
  assert.equal(await f.prisma.financeDraftOperation.count({ where: { draftId: body.draftId } }), 3)
  assert.equal(await f.prisma.financeDraftEvent.count({ where: { draftId: body.draftId } }), 3)
})
