import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeAssociationFixture, associationGate, holdFinanceNativeAssociationLedger,
  waitForFinanceNativeAssociationWaiters } from './finance-native-association.fixture.js'
import { prepareFinanceNativeAssociationReview, remapFinanceNativeAssociation } from '../src/services/finance-native-association/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const financialSnapshot = async (f: Awaited<ReturnType<typeof createFinanceNativeAssociationFixture>>) => ({
  documents: await f.prisma.financeNativeDocument.findMany({ where: { ledgerId: f.ledgerId }, orderBy: { id: 'asc' } }),
  evidence: await f.prisma.financeNativeDocumentEvidence.findMany({ where: { ledgerId: f.ledgerId },
    orderBy: { documentId: 'asc' } }),
  components: await f.prisma.financeNativeDocumentComponent.findMany({ where: { ledgerId: f.ledgerId },
    orderBy: [{ documentId: 'asc' }, { lineId: 'asc' }, { kind: 'asc' }, { componentId: 'asc' }] }),
  settlements: await f.prisma.financeNativeSettlement.findMany({ where: { ledgerId: f.ledgerId }, orderBy: { id: 'asc' } }),
  allocations: await f.prisma.financeNativeAllocation.findMany({ where: { ledgerId: f.ledgerId }, orderBy: { id: 'asc' } }),
  reversals: await f.prisma.financeNativeAllocationReversal.findMany({ where: { ledgerId: f.ledgerId }, orderBy: { id: 'asc' } }),
  refunds: await f.prisma.financeNativeRefund.findMany({ where: { ledgerId: f.ledgerId }, orderBy: { id: 'asc' } }),
})

dbTest('assign alone appends reviewed invoice and credit linkages without moving economic eligibility or snapshots', async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  const credit = await f.credit(), settlement = await f.settlement()
  const before = await financialSnapshot(f)
  assert.equal(before.documents.length, 2); assert.equal(before.settlements.length, 1)
  const invoiceCommand = await f.command(), creditCommand = await f.command(1, 'record-3', credit.receipt.resultId)
  const invoice = await f.remap(invoiceCommand), corrected = await f.remap(creditCommand)
  assert.equal(invoice.receipt.action, 'association.remap'); assert.equal(invoice.replayed, false)
  const associations = await f.prisma.financeNativeAssociation.findMany({ where: { ledgerId: f.ledgerId },
    orderBy: [{ documentId: 'asc' }, { revision: 'asc' }] })
  assert.equal(associations.length, 4)
  for (const [command, result] of [[invoiceCommand, invoice], [creditCommand, corrected]] as const) {
    const row = associations.find(value => value.id === result.receipt.resultId)!
    assert.equal(row.revision, 2); assert.deepEqual(row.client, command.target)
    assert.equal(row.reason, command.reason); assert.equal(row.operationId, result.receipt.id)
    const operation = await f.prisma.financeNativeOperation.findFirstOrThrow({
      where: { ledgerId: f.ledgerId, id: result.receipt.id }, include: { event: true } })
    assert.equal(operation.event?.entityId, row.id)
    assert.equal(operation.event?.kind, 'association.remap')
    assert.equal(operation.humanSubject, f.actor.actionContext.uoaIdentity!.subject)
  }
  assert.deepEqual(await financialSnapshot(f), before)
  const cash = before.settlements.find(row => row.id === settlement.receipt.resultId)!
  assert.deepEqual(cash.economicDebtor, f.reference)
  assert.equal((cash.payer as { description: string }).description, 'Third-party payer')
  for (const row of before.documents) {
    assert.deepEqual(row.economicDebtor, f.reference)
    assert.equal(row.issuerId, cash.issuerId); assert.equal(row.currency, cash.currency)
    assert.notDeepEqual(row.economicDebtor, invoiceCommand.target)
  }
  const illegal = { ...invoiceCommand, key: randomUUID(), expectedRevision: 2,
    economicDebtor: invoiceCommand.target, transferCapacity: true }
  await assert.rejects(f.remap(illegal))
  await assert.rejects(f.remap({ ...invoiceCommand, key: randomUUID(), expectedRevision: 2,
    documentId: settlement.receipt.resultId }), { reason: 'scope_not_found' })
  assert.deepEqual(await financialSnapshot(f), before)
  assert.equal(await f.prisma.policyRule.count({ where: { organizationId: f.org.id,
    resourceType: 'finance_invoice', action: 'view' } }), 0, 'effect adds no independent view grant')
})

dbTest('canonical denied, deleted, sibling and mismatched-object targets refuse without a new operation', async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  for (const recordId of ['missing', 'hidden', 'foreign-object', 'merged']) await assert.rejects(f.review(1, recordId))
  const review = await f.review()
  const beforeCalls = f.calls.length
  await assert.rejects(prepareFinanceNativeAssociationReview(f.prisma, f.actor, { ...review.query,
    target: { ...review.query.target, teamId: f.sibling.id } }, f.runtime), { associationReason: 'target_not_found' })
  assert.equal(f.calls.length, beforeCalls, 'sibling scope is refused before provider I/O')
  const command = await f.command()
  f.state.mode = 'denied'
  await assert.rejects(f.remap(command), { associationReason: 'target_not_found' })
  f.state.mode = 'ready'
  f.hooks.beforeProviderCall = async (tool, args) => {
    if (tool === 'crm_record_get' && args.id === 'record-2')
      throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
  }
  await assert.rejects(f.remap(command), { associationReason: 'target_not_found' })
  f.hooks.beforeProviderCall = null
  const prepared = await f.prepare((await f.saveDraft()).command)
  const callsBeforeReview = f.calls.length
  await assert.rejects(f.review(1, 'record-2', prepared.receipt.resultId), { reason: 'scope_not_found' })
  assert.equal(f.calls.length, callsBeforeReview)
  await f.prisma.policyRule.delete({ where: { id: f.assign.id } })
  const calls = f.calls.length
  await assert.rejects(f.remap(command), { reason: 'policy_denied' })
  assert.equal(f.calls.length, calls, 'Finance denial is checked before CRM I/O')
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
    action: 'association.remap' } }), 0)
  const remaps = await f.prisma.financeNativeAssociation.count({
    where: { ledgerId: f.ledgerId, revision: { gt: 1 } },
  })
  assert.equal(remaps, 0)
})

dbTest('reviewed target changes require re-review; stale revisions cannot overwrite a newer remap', async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  const stale = await f.command()
  f.state.recordVersion++
  await assert.rejects(f.remap(stale), { associationReason: 'review_mismatch' })
  const first = await f.remap(await f.command())
  await assert.rejects(f.remap({ ...stale, key: randomUUID() }), { associationReason: 'stale_association' })
  const second = await f.remap(await f.command(2, 'record-3'))
  assert.notEqual(first.receipt.resultId, second.receipt.resultId)
  const rows = await f.prisma.financeNativeAssociation.findMany({ where: { ledgerId: f.ledgerId,
    documentId: f.documentId }, orderBy: { revision: 'asc' } })
  assert.deepEqual(rows.map(row => row.revision), [1, 2, 3])
  assert.equal((rows[2]!.client as { nativeRecordId: string }).nativeRecordId, 'record-3')
  const noAdmission = await f.command(3)
  await assert.rejects(remapFinanceNativeAssociation(f.prisma, f.actor, noAdmission),
    { associationReason: 'source_admission_unavailable' })
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
    key: noAdmission.key } }), 0)
})

dbTest('lost committed response recovers the exact original after newer remap and CRM outage without another association', async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  const command = await f.command()
  const loss = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => {
      const result = await target.$transaction(work, options)
      if ((result as { receipt?: { action: string } })?.receipt?.action === 'association.remap')
        throw Error('Simulated committed response loss')
      return result
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(remapFinanceNativeAssociation(loss, f.actor, command, f.runtime), { reason: 'transaction_failed' })
  const recovered = await f.remap(command)
  assert.equal(recovered.replayed, true)
  await f.remap(await f.command(2, 'record-3'))
  f.state.mode = 'unavailable'
  const calls = f.calls.length
  const replay = await remapFinanceNativeAssociation(f.prisma, f.actor, command)
  assert.deepEqual(replay, recovered)
  assert.equal(f.calls.length, calls)
  await assert.rejects(f.remap({ ...command, reason: 'Different intent' }), { reason: 'operation_collision' })
  await assert.rejects(f.remap({ ...command, key: f.setup.key }), { reason: 'operation_collision' })
  const rows = await f.prisma.financeNativeAssociation.findMany({ where: { ledgerId: f.ledgerId,
    documentId: f.documentId }, orderBy: { revision: 'asc' } })
  assert.equal(rows.length, 3)
  assert.equal((rows[2]!.client as { nativeRecordId: string }).nativeRecordId, 'record-3')
})

for (const sameKey of [true, false]) dbTest('actual overlapping remaps serialize ' + (sameKey ? 'one exact key' : 'two stale-revision keys'),
  { timeout: 180000 }, async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  const command = await f.command(), other = sameKey ? command : { ...command, key: randomUUID() }
  const providerBarrier = associationGate(), bothObserved = associationGate()
  let observed = 0
  f.hooks.beforeProviderCall = async tool => {
    if (tool !== 'crm_record_get') return
    observed++
    if (observed === 2) bothObserved.release()
    await providerBarrier.promise
  }
  const blocker = await holdFinanceNativeAssociationLedger(f.prisma, f.ledgerId)
  const first = f.remap(command), second = f.remap(other)
  const outcomes = Promise.allSettled([first, second])
  try {
    await bothObserved.promise
    assert.equal(observed, 2, 'both attempts reached the same provider boundary before either could commit')
    providerBarrier.release()
    await waitForFinanceNativeAssociationWaiters(f.prisma, blocker.pid, 2)
  } finally { providerBarrier.release(); await blocker.release() }
  const result = await outcomes
  if (sameKey) {
    assert.equal(result.filter(value => value.status === 'fulfilled').length, 2)
    const accepted = result.map(value => { assert.equal(value.status, 'fulfilled'); return value.value })
    assert.deepEqual(accepted[0]!.receipt, accepted[1]!.receipt)
    assert.equal(accepted.filter(value => value.replayed).length, 1)
  } else {
    assert.equal(result.filter(value => value.status === 'fulfilled').length, 1)
    const rejected = result.find(value => value.status === 'rejected')!
    assert.equal(rejected.reason.associationReason, 'stale_association')
  }
  assert.equal(await f.prisma.financeNativeAssociation.count({ where: { ledgerId: f.ledgerId } }), 2)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
    action: 'association.remap' } }), 1)
})

for (const failure of ['retired_binding', 'authority_changed', 'policy', 'custody'] as const)
  dbTest('held remap rechecks ' + failure + ' after the ledger wait', { timeout: 180000 }, async t => {
    const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
    const command = await f.command()
    const observed = associationGate(), proceed = associationGate()
    f.hooks.beforeProviderCall = async tool => {
      if (tool === 'crm_record_get') { observed.release(); await proceed.promise }
    }
    const pending = f.remap(command)
    const refused = assert.rejects(pending, failure === 'policy' ? { reason: 'policy_denied' }
      : failure === 'custody' ? { reason: 'authority_denied' } : { associationReason: 'target_changed' })
    await Promise.race([observed.promise, pending])
    const blocker = await holdFinanceNativeAssociationLedger(f.prisma, f.ledgerId).finally(proceed.release)
    try {
      await waitForFinanceNativeAssociationWaiters(f.prisma, blocker.pid, 1)
      if (failure === 'retired_binding') await f.prisma.financeClientBinding.update({
        where: { id: f.reference.authorityBindingId }, data: { retiredAt: new Date() } })
      else if (failure === 'authority_changed') await f.prisma.commsCrmAuthority.update({
        where: { id: f.authority.id }, data: { updatedAt: new Date('2026-11-09T12:00:00.000Z') } })
      else if (failure === 'policy') await f.prisma.policyRule.delete({ where: { id: f.assign.id } })
      else await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
        data: { revokedAt: new Date() } })
    } finally { await blocker.release() }
    await refused
    assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
    assert.equal(await f.prisma.financeNativeAssociation.count({ where: { ledgerId: f.ledgerId } }), 1)
  })

dbTest('copied actor claims cannot reach CRM and another currently authorised human cannot replay original attribution', async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  const command = await f.command()
  const copied = AuthorizedActionContextSchema.parse(f.actor)
  const calls = f.calls.length
  await assert.rejects(remapFinanceNativeAssociation(f.prisma, copied, command, f.runtime))
  assert.equal(f.calls.length, calls)
  const original = await f.remap(command)
  const user = await f.prisma.user.create({ data: { uoaSub: 'association-successor-' + randomUUID(), superAdmin: true } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: f.actor.tenant, actionContext: { requestId: randomUUID(), uoaIdentity: {
      subject: user.uoaSub!, tokenVersion: 1,
      organizationId: f.org.externalOrgId!, teamId: f.team.externalTeamId! } } })
  const human = await createFinanceHumanAuthority(f.prisma, source, [f.team.externalTeamId!]); t.after(human.close)
  const successor = await human.admit()
  await f.grant({ resourceType: 'finance_invoice', action: 'assign' }, user.id)
  await assert.rejects(remapFinanceNativeAssociation(f.prisma, successor, command), { reason: 'operation_collision' })
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId,
    key: command.key, id: original.receipt.id } }), 1)
  assert.equal(await f.prisma.financeNativeAssociation.count({ where: { ledgerId: f.ledgerId } }), 2)
})

dbTest('protected output refusal after commit preserves the accepted remap and original receipt', async t => {
  const f = await createFinanceNativeAssociationFixture(); t.after(f.close)
  const command = await f.command()
  const revokedOutput = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options: object) => {
      const result = await target.$transaction(work, options)
      if ((result as { receipt?: { action: string } })?.receipt?.action === 'association.remap')
        await target.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
          data: { revokedAt: new Date() } })
      return result
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(remapFinanceNativeAssociation(revokedOutput, f.actor, command, f.runtime),
    { reason: 'authority_denied' })
  const accepted = await f.prisma.financeNativeOperation.findFirstOrThrow({ where: { ledgerId: f.ledgerId,
    key: command.key }, include: { event: true, association: true } })
  assert.equal(accepted.action, 'association.remap')
  assert.equal(accepted.event?.entityId, accepted.resultId)
  assert.equal(accepted.association?.revision, 2)
  await assert.rejects(f.remap(command), { reason: 'authority_denied' })
  assert.equal(await f.prisma.financeNativeAssociation.count({ where: { ledgerId: f.ledgerId } }), 2)
})
