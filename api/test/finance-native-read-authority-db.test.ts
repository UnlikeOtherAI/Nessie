import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { createFinanceNativeReadService } from '../src/services/finance-native-read/index.js'
import { nativeReadDbAvailable, nativeReadFixture } from './finance-native-read.fixture.js'

const dbTest = nativeReadDbAvailable ? test : test.skip
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
dbTest('each included financial resource needs its own current view permission', async t => {
  const n = await nativeReadFixture(t), a = await n.invoice()
  await n.f.prisma.policyRule.delete({ where: { id: n.grants.get('finance_settlement')! } })
  assert.equal((await n.reads.getDocument(n.actor, { snapshot: n.snapshot, kind: 'invoice', documentId: a.id }))
    .document.value.id, a.id)
  await assert.rejects(n.reads.getInvoiceBalance(n.actor, { snapshot: n.snapshot, invoiceId: a.id }),
    { reason: 'policy_denied' })
  await assert.rejects(n.reads.listEvents(n.actor, { snapshot: n.snapshot }), { reason: 'policy_denied' })
  await assert.rejects(n.reads.getReceipt(n.actor, { snapshot: n.snapshot, key: a.receipt.key }),
    { reason: 'policy_denied' })
  const calls = n.f.calls.length
  n.f.state.mode = 'unavailable'
  await n.reads.getDocument(n.actor, { snapshot: n.snapshot, kind: 'invoice', documentId: a.id })
  assert.equal(n.f.calls.length, calls, 'current CRM outage is not replaced by a service account or document-name lookup')
})
for (const resource of ['custody', 'policy'] as const) dbTest('held native read cannot deliver after ' + resource + ' revocation',
  { timeout: 300_000 }, async t => {
    const n = await nativeReadFixture(t), a = await n.invoice()
    const entered = gate(), resume = gate()
    // Delay only after the actual SQL projection; canonical authority and data access remain real PostgreSQL calls.
    const db = new Proxy(n.f.prisma, { get(target, property, receiver) {
      if (property === '$transaction') return (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel }) =>
        target.$transaction(async tx => {
          const result = await work(tx); entered.release(); await resume.promise; return result
        },
          options)
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    } })
    const pending = createFinanceNativeReadService(db).getDocument(n.actor,
      { snapshot: n.snapshot, kind: 'invoice', documentId: a.id })
    const refused = assert.rejects(pending, { reason: resource === 'custody' ? 'authority_denied' : 'policy_denied' })
    await entered.promise
    try {
      if (resource === 'custody') await n.f.prisma.uoaAssuranceCredential.update({
        where: { id: n.f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
      else await n.f.prisma.policyRule.delete({ where: { id: n.grants.get('finance_invoice')! } })
    } finally { resume.release() }
    await refused
  })
