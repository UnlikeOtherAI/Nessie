import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCreditFixture } from './finance-native-credit-db.fixture.js'
import { configureFinanceNativeIssuer, executeFinanceNativeMutation, recoverFinanceNativeOperation }
  from '../src/services/finance-native-core/index.js'
import { issueFinanceNativeCredit, prepareNumberedFinanceCredit, readFinanceNativeCreditReview } from '../src/services/finance-native-credit/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip

dbTest('new public credits refuse missing lifecycle admission atomically and preserve the exact reviewed intent', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  const command = f.command(), original = structuredClone(command)
  await assert.rejects(issueFinanceNativeCredit(f.prisma, f.actor, command),
    { reason: 'rules_refused', blocker: 'legal_lifecycle_unavailable' })
  assert.deepEqual(command, original)
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId, kind: 'credit' } }), 0)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
  assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({
    where: { id: f.creditSeries.seriesId } })).nextNumber, 1n)
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const review = await readFinanceNativeCreditReview(f.prisma, f.actor, { ledgerId: f.ledgerId,
    originalInvoiceId: f.invoice.receipt.resultId })
  assert.equal(review.issueReadiness, 'unavailable'); assert.equal(review.customerAvailability, 'not_asserted')
  assert.equal(review.expectedCorrectionSequence, '0'); assert.equal(review.priorCredits[0]?.netAmount, '0.00')
  const runtime = { crm: f.serviceDeps, files: f.files }
  const prepared = await prepareNumberedFinanceCredit(f.prisma, f.actor, command, runtime)
  assert.equal(prepared.receipt.action, 'credit.prepare')
  assert.deepEqual(await prepareNumberedFinanceCredit(f.prisma, f.actor, command),
    { replayed: true, receipt: prepared.receipt })
  const after = await readFinanceNativeCreditReview(f.prisma, f.actor, { ledgerId: f.ledgerId,
    originalInvoiceId: f.invoice.receipt.resultId })
  assert.deepEqual(after.priorCredits,review.priorCredits)
  assert.equal(after.expectedCorrectionSequence, '0')
  const id = randomUUID(), sourceKey = randomUUID()
  await assert.rejects(f.prisma.$transaction(async tx => {
    const op = await tx.financeNativeOperation.create({data:{ id:randomUUID(),ledgerId:f.ledgerId,
      key:randomUUID(),contractVersion:1,inputHash:prepared.receipt.inputHash,
      humanSubject:prepared.receipt.actor.humanSubject,action:'refund.record',resultId:id }})
    await tx.financeNativeRefund.create({ data: { id, operationId:op.id, ledgerId:f.ledgerId,
      creditId:prepared.receipt.resultId,currency:'GBP',amount:'0.01',refundedDate:new Date('2026-11-10'),
      sourceKey,evidence:{kind:'manual',sourceKey,reference:'Refund fixture',attachmentId:null} } })
    await tx.financeNativeEvent.create({data:{ledgerId:f.ledgerId,sequence:0n,operationId:op.id,
      kind:op.action,entityId:id,effectiveAt:new Date(0)}})
  }), /23514|query returned no rows|P0002|capacity/i)
  assert.equal(await f.prisma.financeNativeRefund.count({ where: { ledgerId:f.ledgerId, id } }), 0)
})

for (const country of ['GB', 'CZ'] as const)
  dbTest(country + ' finalized partial and final correction retain original evidence, debtor and holds', async t => {
    const f = await createFinanceNativeCreditFixture(country); t.after(f.close)
    const first = f.command('10.00')
    const a = await f.recordCredit(first)
    const second = { ...f.command('90.00'), expectedCorrectionSequence: a.receipt.sequence }
    const b = await f.recordCredit(second)
    const original = await f.prisma.financeNativeDocument.findFirstOrThrow({
      where: { id: f.invoice.receipt.resultId }, include: { legalEvidence: true } })
    const credit = await f.prisma.financeNativeDocument.findFirstOrThrow({ where: { id: b.receipt.resultId },
      include: { legalEvidence: true, components: true } })
    assert.deepEqual(credit.economicDebtor, original.economicDebtor)
    assert.equal(credit.debtorBindingId, original.debtorBindingId)
    assert.equal(credit.legalEvidence?.legalHold, true)
    assert.equal(credit.legalEvidence?.minimumRetainThrough.toISOString().slice(0, 10),
      country === 'GB' ? '2032-12-31' : '2036-11-30')
    const retained = credit.legalEvidence!.rules as { input: { original: unknown }; result: {
      taxRecognitionPeriodPending: boolean; recognition: string } }
    assert.deepEqual(retained.input.original, (original.legalEvidence!.rules as { input: unknown }).input)
    assert.equal(retained.result.taxRecognitionPeriodPending, true)
    assert.equal(retained.result.recognition,
      country === 'GB' ? 'requires_refund_or_offset' : 'requires_recipient_availability_efforts')
    assert.deepEqual((await f.lifecycle.finalize(f.actor, a.command)).receipt, a.receipt)
    await assert.rejects(f.recordCredit({ ...second, key: randomUUID() }), { reason: 'stale_correction' })
    await assert.rejects(f.recordCredit({ ...first, correction: { ...first.correction, legalHold: true } }),
      { reason: 'operation_collision' })
    await assert.rejects(f.recordCredit({ ...f.command('0.01'), expectedCorrectionSequence: b.receipt.sequence }),
      { reason: 'rules_refused' })
    await f.grant({ resourceType: 'finance_invoice', action: 'view' })
    const review = await readFinanceNativeCreditReview(f.prisma, f.actor, { ledgerId: f.ledgerId,
      originalInvoiceId: original.id })
    assert.equal(review.priorCredits[0]?.netAmount, '100.00')
    assert.equal(review.priorCredits[0]?.taxComponents[0]?.amount, country === 'GB' ? '20.00' : '21.00')
    assert.equal(await f.prisma.financeNativeAllocation.count({ where: { ledgerId: f.ledgerId } }), 0)
    assert.equal(await f.prisma.financeNativeRefund.count({ where: { ledgerId: f.ledgerId } }), 0)
  })

dbTest('current issuer CAS/VAT status is required while original immutable contact and policies survive', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  const command = f.command()
  const configuration = { ...f.configuration, reference: { ...f.configuration.reference, configurationVersion: 2 } }
  await configureFinanceNativeIssuer(f.prisma, f.actor, { ...f.setup, key: randomUUID(),
    expectedConfigurationVersion: 1, configuration,
    commercialProfile: { ...f.commercialProfile, issuerContact: 'changed@fixture.invalid' } })
  await assert.rejects(f.recordCredit(command), { reason: 'stale_issuer' })
  const corrected = { ...command, issuer: configuration.reference }
  const result = await f.recordCredit(corrected)
  const evidence = await f.prisma.financeNativeDocumentEvidence.findFirstOrThrow({
    where: { documentId: result.receipt.resultId } })
  assert.equal((evidence.rules as { input: { original: { facts: { issuerContact: string } } } })
    .input.original.facts.issuerContact, 'accounts@fixture.invalid')
  await configureFinanceNativeIssuer(f.prisma, f.actor, { ...f.setup, key: randomUUID(),
    expectedConfigurationVersion: 2,
    configuration: { ...configuration, reference: { ...configuration.reference, configurationVersion: 3 } },
    commercialProfile: { ...f.commercialProfile, vatStatus: 'unknown' } })
  assert.deepEqual((await f.lifecycle.finalize(f.actor, result.command)).receipt, result.receipt)
  await assert.rejects(f.recordCredit({ ...f.command(),
    issuer: { ...configuration.reference, configurationVersion: 3 },
    expectedCorrectionSequence: result.receipt.sequence }), { reason: 'rules_refused' })
})

dbTest('committed response loss recovers the original receipt before current issuer/domain checks', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  const command = f.command()
  const lost = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options: { isolationLevel: 'ReadCommitted'; maxWait: number; timeout: number }) => {
      await target.$transaction(work, options); throw Error('Synthetic committed response loss')
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(executeFinanceNativeMutation(lost, f.actor, command, f.writer), { reason: 'transaction_failed' })
  const recovered = await prepareNumberedFinanceCredit(f.prisma, f.actor, command)
  assert.equal(recovered.replayed, true)
  await f.grant({ resourceType: 'finance_credit', action: 'view' })
  assert.deepEqual((await recoverFinanceNativeOperation(f.prisma, f.actor,
    { ledgerId: f.ledgerId, key: command.key, action: 'credit.prepare' })).receipt, recovered.receipt)
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId, kind: 'credit' } }), 1)
})

dbTest('component failure rolls back document, receipt, evidence, event and number together', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  const command = f.command()
  const writer = { ...f.writer, prepare: async (context: Parameters<typeof f.writer.prepare>[0],
    parsed: Parameters<typeof f.writer.prepare>[1]) => {
    const tx = new Proxy(context.tx, { get(target, key) {
      if (key === 'financeNativeDocumentComponent') return { create: async () => { throw Error('Synthetic write failure') } }
      const value = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    return f.writer.prepare({ ...context, tx }, parsed)
  } }
  await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, command, writer), { reason: 'transaction_failed' })
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId, kind: 'credit' } }), 0)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } }), 0)
  assert.equal((await f.prisma.financeNativeSeries.findFirstOrThrow({
    where: { id: f.creditSeries.seriesId } })).nextNumber, 1n)
  assert.equal((await f.recordCredit(command)).replayed, false)
})

dbTest('review enforces invoice view, selected ledger and the original invoice kind', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  const query = { ledgerId: f.ledgerId, originalInvoiceId: f.invoice.receipt.resultId }
  await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id, scopeId: f.team.id,
    resourceType: 'finance_invoice', action: 'view' } })
  await assert.rejects(readFinanceNativeCreditReview(f.prisma, f.actor, query), { reason: 'policy_denied' })
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  await assert.rejects(readFinanceNativeCreditReview(f.prisma, f.actor, { ...query, ledgerId: randomUUID() }),
    { reason: 'scope_not_found' })
  const credit = await f.recordCredit(f.command())
  await assert.rejects(readFinanceNativeCreditReview(f.prisma, f.actor, { ...query,
    originalInvoiceId: credit.receipt.resultId }), { reason: 'scope_not_found' })
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(readFinanceNativeCreditReview(f.prisma, f.actor, query), { reason: 'authority_denied' })
})

dbTest('SQL rejects corrupted credit preparations without resealing evidence', async t => {
  const f = await createFinanceNativeCreditFixture(); t.after(f.close)
  for (const corruption of ['description', 'quantity', 'tax', 'calculation', 'duplicate'] as const)
    await t.test(corruption, async () => {
      const command = f.command()
      const writer = { ...f.writer, prepare: async (context: Parameters<typeof f.writer.prepare>[0],
        parsed: Parameters<typeof f.writer.prepare>[1]) => {
        const tx = new Proxy(context.tx, { get(target, key) {
          if (key === 'financeNativeDocument') {
            const documents = target.financeNativeDocument
            return { ...documents, create: async (args: Parameters<typeof documents.create>[0]) => {
              const content = structuredClone(args.data.content) as { lines: Array<{ lineId: string;
                description: { value: string }; quantity: { value: string };
                tax: { value: { components: Array<{ ratePercent: string }> } } }> }
              const calculation = structuredClone(args.data.calculation) as Record<string, Prisma.InputJsonValue>
              if (corruption === 'description') content.lines[0]!.description.value = 'Substituted credit content'
              if (corruption === 'quantity') content.lines[0]!.quantity.value = '999'
              if (corruption === 'tax') content.lines[0]!.tax.value.components[0]!.ratePercent = '0'
              if (corruption === 'calculation') calculation['currency'] = 'CZK'
              if (corruption === 'duplicate') content.lines.push(structuredClone(content.lines[0]!))
              return documents.create({ ...args, data: { ...args.data, content, calculation } })
            } }
          }
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        } })
        return f.writer.prepare({ ...context, tx }, parsed)
      } }
      await assert.rejects(executeFinanceNativeMutation(f.prisma, f.actor, command, writer), { reason: 'transaction_failed' })
      assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId, kind: 'credit' } }), 0)
      const effects = await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: command.key } })
      assert.equal(effects, 0)
      const series = await f.prisma.financeNativeSeries.findFirstOrThrow({ where: { id: f.creditSeries.seriesId } })
      assert.equal(series.nextNumber, 1n)
    })
})
