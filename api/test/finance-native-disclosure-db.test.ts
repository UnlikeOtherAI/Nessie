import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { consumeFinanceNativeSourceDelivery, financeNativeSourceBinding,
  revalidateConsumedFinanceNativeSource } from '@nessie/runtime/finance-native-source'
import { prepareFinanceNativeSourceRead, withFinanceNativeRead } from '../src/services/finance-native-access.js'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createNativeDisclosureFixture, nativeDisclosureDbAvailable } from './finance-native-disclosure.fixture.js'

const dbTest = nativeDisclosureDbAvailable ? test : test.skip
const snapshot = (f: Awaited<ReturnType<typeof createNativeDisclosureFixture>>, mode: 'current' | 'historical' = 'current') =>
  ({ kind: 'ledger_snapshot' as const, ledgerId: f.ledgerId, mode, throughSequence: f.watermark })
const prepare = (f: Awaited<ReturnType<typeof createNativeDisclosureFixture>>, mode: 'current' | 'historical' = 'current') =>
  prepareFinanceNativeSourceRead(f.prisma, f.actor, 'finance_forecast', snapshot(f, mode), f.runtime)
const admit = async (f: Awaited<ReturnType<typeof createNativeDisclosureFixture>>,
  prepared: Awaited<ReturnType<typeof prepare>>, sink = f.sink) => consumeFinanceNativeSourceDelivery(
  f.prisma, prepared.delivery, sink, financeNativeSourceBinding(f.actor, f.run.id))
const reordered = (value: unknown): unknown => Array.isArray(value) ? value.map(reordered)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse()
    .map(([key, child]) => [key, reordered(child)])) : value
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

dbTest('canonical native read needs a real consumed source; no JSON receipt, empty sink or team stamp admits output', async t => {
  const f = await createNativeDisclosureFixture(); t.after(f.close)
  const p = await prepare(f)
  await assert.rejects(p.access.recheckDelivery(f.prisma), { reason: 'disclosure_unrepresentable' })
  for (const delivery of [{} as never, JSON.parse(JSON.stringify(p.delivery))])
    await assert.rejects(consumeFinanceNativeSourceDelivery(f.prisma, delivery, f.sink,
      financeNativeSourceBinding(f.actor, f.run.id)), { reason: 'unrepresentable' })
  const fake = { ...f.sink }
  await assert.rejects(consumeFinanceNativeSourceDelivery(f.prisma, p.delivery, fake,
    financeNativeSourceBinding(f.actor, f.run.id)), { reason: 'unrepresentable' })
  const real = await prepare(f), version = await admit(f, real)
  assert.equal(version.kind, 'finance_native')
  assert.deepEqual(f.sink.list(), [{ scopeType: 'user', scopeId: f.user.id }])
  await real.access.recheckDelivery(f.prisma, real.delivery)
  assert.equal(await withFinanceNativeRead(f.prisma, f.actor, 'finance_forecast', async () => 'protected aggregate',
    { ...f.runtime, sourceDelivery: real.delivery }, snapshot(f)), 'protected aggregate')
  await assert.rejects(withFinanceNativeRead(f.prisma, f.actor, 'finance_issuer', async () => 'wrong source',
    { ...f.runtime, sourceDelivery: real.delivery }, snapshot(f)), { reason: 'mismatch' })
  await f.prisma.user.update({ where: { id: f.user.id }, data: { superAdmin: false } })
  await assert.rejects(prepare(f), { reason: 'pilot_denied' })
})

for (const changed of ['team', 'organization', 'principal', 'destination', 'thread', 'run', 'tool'] as const)
  dbTest('native source refuses exact ' + changed + ' mismatch', async t => {
    const f = await createNativeDisclosureFixture(); t.after(f.close)
    const p = await prepare(f), binding = financeNativeSourceBinding(f.actor, f.run.id)
    if (changed === 'team') binding.teamId = randomUUID()
    if (changed === 'organization') binding.organizationId = randomUUID()
    if (changed === 'principal') binding.sponsorUserId = randomUUID()
    if (changed === 'destination') binding.destination.channelId = randomUUID()
    if (changed === 'thread') binding.destination.threadId = randomUUID()
    if (changed === 'run') binding.runId = randomUUID()
    if (changed === 'tool') binding.toolId = 'foreign-tool'
    await assert.rejects(consumeFinanceNativeSourceDelivery(f.prisma, p.delivery, f.sink, binding), { reason: 'mismatch' })
    await assert.rejects(admit(f, p), { reason: 'retired' })
  })

dbTest('unattended shared destination and invented requester cannot borrow the saved sponsor', async t => {
  const f = await createNativeDisclosureFixture(); t.after(f.close)
  const unattended = createConsumedSourceSink()
  unattended.add({ scopeType: 'team', scopeId: f.team.id })
  await assert.rejects(admit(f, await prepare(f), unattended), { reason: 'destination_denied' })
  await assert.rejects(admit(f, await prepare(f), f.sink.assembled()), { reason: 'destination_denied' })
  for (const request of [{ messageId: randomUUID(), userId: f.user.id },
    { messageId: f.message.id, userId: randomUUID() }]) {
    const sink = createConsumedSourceSink()
    sink.openRequestedReads({ ...request, scopeKeys: new Set(['user:' + request.userId]) })
    await assert.rejects(admit(f, await prepare(f), sink), { reason: 'destination_denied' })
  }
})

dbTest('current snapshots retire on generation change; explicit historical snapshot and configuration remain historical', async t => {
  const f = await createNativeDisclosureFixture(); t.after(f.close)
  const current = await prepare(f), historical = await prepare(f, 'historical')
  await admit(f, current); const version = await admit(f, historical)
  const config = await prepareFinanceNativeSourceRead(f.prisma, f.actor, 'finance_issuer', {
    kind: 'issuer_configuration', ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 }, f.runtime)
  await admit(f, config)
  const later = await f.appendConfiguration()
  assert.notEqual(later, f.watermark)
  await assert.rejects(current.access.recheckDelivery(f.prisma, current.delivery), { reason: 'source_changed' })
  await historical.access.recheckDelivery(f.prisma, historical.delivery)
  await config.access.recheckDelivery(f.prisma, config.delivery)
  assert.equal(version.financeNative?.evidence.kind, 'ledger_snapshot')
  await revalidateConsumedFinanceNativeSource(f.prisma, f.sink, reordered(version) as typeof version,
    financeNativeSourceBinding(f.actor, f.run.id))
})

for (const outcome of ['success', 'error'] as const)
  for (const withdrawal of ['original', 'policy', 'generation', 'expiry'] as const)
    dbTest('late protected ' + outcome + ' retires after ' + withdrawal, { timeout: 20000 }, async t => {
      const f = await createNativeDisclosureFixture(); t.after(f.close)
      const p = await prepare(f); await admit(f, p)
      const entered = gate(), resume = gate()
      const pending = withFinanceNativeRead(f.prisma, f.actor, 'finance_forecast', async () => {
        entered.release(); await resume.promise
        if (outcome === 'error') throw new Error('protected calculation diagnostic')
        return 'protected amount'
      }, { ...f.runtime, sourceDelivery: p.delivery }, snapshot(f))
      const refused = assert.rejects(pending, error => error instanceof Error
        && !error.message.includes('protected calculation diagnostic'))
      await entered.promise
      const requests = f.human.state.signedRequests
      try {
        if (withdrawal === 'original') await f.prisma.uoaAssuranceCredential.update({
          where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
        if (withdrawal === 'policy') await f.prisma.policyRule.delete({ where: { id: f.grants[0]!.id } })
        if (withdrawal === 'generation') await f.appendConfiguration()
        if (withdrawal === 'expiry') f.human.state.now = Date.now() + 120000
      } finally { resume.release() }
      await refused
      assert.equal(f.human.state.signedRequests, requests, 'held output never renews the original receipt')
      assert.equal(f.sink.admittedVersions!().length, 1, 'retirement preserves the original observation evidence')
      f.human.state.now = null
      await assert.rejects(p.access.recheckDelivery(f.prisma, p.delivery), { reason: 'disclosure_unrepresentable' })
    })

dbTest('retained reopening cannot use a fresh sink, changed bytes or a healthy successor credential', async t => {
  const f = await createNativeDisclosureFixture(); t.after(f.close)
  const p = await prepare(f), version = await admit(f, p)
  const freshSink = createConsumedSourceSink()
  freshSink.addAll(f.sink.list()); freshSink.recordAdmittedVersion!(JSON.parse(JSON.stringify(version)))
  await assert.rejects(revalidateConsumedFinanceNativeSource(f.prisma, freshSink, version,
    financeNativeSourceBinding(f.actor, f.run.id)), { reason: 'unrepresentable' })
  await assert.rejects(revalidateConsumedFinanceNativeSource(f.prisma, f.sink, { ...version, hash: 'a'.repeat(64) },
    financeNativeSourceBinding(f.actor, f.run.id)), { reason: 'unrepresentable' })
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  const later = await createFinanceHumanAuthority(f.prisma, { ...f.source,
    actor: { actorType: 'user', actorId: f.user.id }, actionContext: { requestId: randomUUID(),
      uoaIdentity: f.source.actionContext.uoaIdentity } }, [f.team.externalTeamId!])
  try {
    assert.equal(await withFinanceNativeRead(f.prisma, await later.admit(), 'finance_forecast', async () => 'new read'), 'new read')
    await assert.rejects(revalidateConsumedFinanceNativeSource(f.prisma, f.sink, version,
      financeNativeSourceBinding(f.actor, f.run.id)), { reason: 'authority_denied' })
  } finally { await later.close() }
})


dbTest('selected-team withdrawal expires retained context and refuses a new admission without a local membership mirror', async t => {
  const f = await createNativeDisclosureFixture(); t.after(f.close)
  const p = await prepare(f), version = await admit(f, p)
  f.human.state.teamIds = []
  f.human.state.now = Date.now() + 120000
  await assert.rejects(revalidateConsumedFinanceNativeSource(f.prisma, f.sink, version,
    financeNativeSourceBinding(f.actor, f.run.id)), { reason: 'authority_unavailable' })
  f.human.state.now = null
  await assert.rejects(f.human.admit())
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id, userId: f.user.id } }), 0)
})


dbTest('native policy refusal preserves the exact immutable source operation, event and issuer evidence', async t => {
  const f = await createNativeDisclosureFixture(); t.after(f.close)
  const read = () => f.prisma.$queryRaw<Array<{ receipt: unknown; event: unknown; issuer: unknown }>>`
    SELECT to_jsonb(o) receipt,to_jsonb(e) event,to_jsonb(v) issuer FROM finance_native_operations o
      JOIN finance_native_events e ON e.ledger_id=o.ledger_id AND e.operation_id=o.id
      JOIN finance_native_issuer_versions v ON v.ledger_id=o.ledger_id AND v.operation_id=o.id
      WHERE o.ledger_id=${f.ledgerId}::uuid ORDER BY e.sequence`
  const before = await read(), p = await prepare(f)
  await admit(f, p)
  await f.prisma.policyRule.delete({ where: { id: f.grants[0]!.id } })
  await assert.rejects(p.access.recheckDelivery(f.prisma, p.delivery), { reason: 'policy_denied' })
  assert.deepEqual(await read(), before)
  assert.equal(f.sink.admittedVersions!().length, 1, 'denied delivery retains the original source observation')
})
