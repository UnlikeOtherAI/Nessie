import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries, readFinanceNativeIssuer,
  readFinanceNativeSeries, recoverFinanceNativeOperation } from '../src/services/finance-native-core/index.js'
import { lockFinanceNativeLedger } from '../src/services/finance-native-core/transaction.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release } }
const waitForBlockers = async (db: PrismaClient, holder: number, expected: number) => {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM pg_stat_activity
      WHERE ${holder}::integer = ANY(pg_blocking_pids(pid)) AND wait_event_type = 'Lock'`
    if (Number(rows[0]?.count) >= expected) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Expected actual PostgreSQL advisory-lock overlap')
}
const hold = async (db: PrismaClient, ledgerId: string) => {
  const entered = gate(), resume = gate(); let pid = 0
  const done = db.$transaction(async tx => {
    await lockFinanceNativeLedger(tx, ledgerId)
    pid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    entered.release(); await resume.promise
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
  await entered.promise
  return { pid, release: async () => { resume.release(); await done } }
}

dbTest('issuer admin works without view; partial facts survive, versions append and old keys replay before stale checks', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const partial = { ...f.setup, configuration: { ...f.configuration, issuingCountryCode: null,
    defaultCurrencyCode: null, business: { registrations: [], taxRegistrations: [] } }, commercialProfile: null }
  const first = await f.configure(partial)
  await assert.rejects(readFinanceNativeIssuer(f.prisma, f.actor, { ledgerId: f.ledgerId }), { reason: 'policy_denied' })
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const stored = await readFinanceNativeIssuer(f.prisma, f.actor, { ledgerId: f.ledgerId })
  assert.equal(stored?.commercialProfile, null); assert.equal(stored?.configuration.issuingCountryCode, null)
  assert.equal(stored?.configuration.defaultCurrencyCode, null); assert.equal(stored?.issueReadiness, 'unavailable')
  const second = { ...f.setup, key: randomUUID(), expectedConfigurationVersion: 1,
    configuration: { ...f.configuration, reference: { ...f.configuration.reference, configurationVersion: 2 } } }
  await f.configure(second)
  assert.deepEqual(await f.configure(partial), { receipt: first.receipt, replayed: true })
  await assert.rejects(f.configure({ ...partial, key: randomUUID() }), { reason: 'stale_issuer' })
  await assert.rejects(f.configure({ ...partial, commercialProfile: {} }), { reason: 'operation_collision' })
  assert.equal((await readFinanceNativeIssuer(f.prisma, f.actor, { ledgerId: f.ledgerId, version: 1 }))
    ?.configuration.reference.configurationVersion, 1)
})

dbTest('two actual waiters using one series key commit once; a cross-action collision cannot reuse it',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
  const blocker = await hold(f.prisma, f.ledgerId)
  const first = createFinanceNativeSeries(f.prisma, f.actor, f.series)
  const second = createFinanceNativeSeries(f.prisma, f.actor, f.series)
  try { await waitForBlockers(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
  const results = await Promise.all([first, second])
  assert.deepEqual(results[0].receipt, results[1].receipt)
  assert.equal(results.filter(value => value.replayed).length, 1)
  await assert.rejects(f.configure({ ...f.setup, key: f.series.key }), { reason: 'operation_collision' })
  assert.equal(await f.prisma.financeNativeSeries.count({ where: { ledgerId: f.ledgerId } }), 1)
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const series = await readFinanceNativeSeries(f.prisma, f.actor, { ledgerId: f.ledgerId, seriesId: f.series.seriesId })
  assert.equal(series?.nextNumber, '1')
  await assert.rejects(createFinanceNativeSeries(f.prisma, f.actor, { ...f.series, key: randomUUID(),
    seriesId: randomUUID() }), { reason: 'series_conflict' })
  await assert.rejects(createFinanceNativeSeries(f.prisma, f.actor, { ...f.series, key: randomUUID(),
    seriesId: randomUUID(), prefix: 'UNSUPPORTED/', numberingPolicy: { id: 'made-up', version: '1' } }),
  { reason: 'unsupported_numbering' })
})

for (const failure of ['withdrawal', 'expiry', 'policy'] as const)
  dbTest('original ' + failure + ' while waiting refuses before series effects', { timeout: 20000 }, async t => {
    const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
    const blocker = await hold(f.prisma, f.ledgerId)
    const pending = createFinanceNativeSeries(f.prisma, f.actor, f.series)
    const refused = assert.rejects(pending, { reason: failure === 'expiry' ? 'authority_unavailable'
      : failure === 'policy' ? 'policy_denied' : 'authority_denied' })
    let requests = 0
    try {
      await waitForBlockers(f.prisma, blocker.pid, 1); requests = f.human.state.signedRequests
      if (failure === 'expiry') f.human.state.now = Date.now() + 120000
      else if (failure === 'withdrawal') await f.prisma.uoaAssuranceCredential.update({
        where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
      else await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id, resourceType: 'finance_issuer' } })
    } finally { await blocker.release() }
    await refused
    assert.equal(f.human.state.signedRequests, requests, 'the original is not refreshed under locks or at output')
    assert.equal(await f.prisma.financeNativeSeries.count({ where: { ledgerId: f.ledgerId } }), 0)
    assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: f.series.key } }), 0)
  })

dbTest('commit/response loss retains the original receipt and sequence, recovered by exact retry', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const transportLoss = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (work: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options: { isolationLevel: 'ReadCommitted'; maxWait: number; timeout: number }) => {
      await target.$transaction(work, options)
      throw Error('Simulated committed response loss')
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  await assert.rejects(configureFinanceNativeIssuer(transportLoss, f.actor, f.setup), { reason: 'transaction_failed' })
  const replay = await f.configure()
  assert.equal(replay.replayed, true); assert.equal(replay.receipt.sequence, '1')
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
})

dbTest('a fresh successor recovers with current view but cannot impersonate or resubmit the original key', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); const original = await f.configure()
  const user = await f.prisma.user.create({ data: { uoaSub: 'successor-' + randomUUID(), superAdmin: true } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: f.actor.tenant, actionContext: { uoaIdentity: { subject: user.uoaSub!, tokenVersion: 1,
      organizationId: f.org.externalOrgId!, teamId: f.team.externalTeamId! } } })
  const human = await createFinanceHumanAuthority(f.prisma, source, [f.team.externalTeamId!]); t.after(human.close)
  const successor = await human.admit()
  await f.grant({ resourceType: 'finance_issuer', action: 'view' }, user.id)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  const result = await recoverFinanceNativeOperation(f.prisma, successor,
    { ledgerId: f.ledgerId, key: f.setup.key, action: 'issuer.configure' })
  assert.deepEqual(result.receipt, original.receipt); assert.equal(result.customerAvailability, 'not_asserted')
  await f.grant({ resourceType: 'finance_issuer', action: 'admin' }, user.id)
  await assert.rejects(configureFinanceNativeIssuer(f.prisma, successor, f.setup), { reason: 'operation_collision' })
  await assert.rejects(f.configure(), { reason: 'authority_denied' })
})

dbTest('selected-team reads/writes refuse foreign ledgers and conditional policy never becomes a role bypass', async t => {
  const f = await createFinanceNativeCoreFixture(); const foreign = await createFinanceNativeCoreFixture()
  t.after(f.close); t.after(foreign.close); await foreign.configure()
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  await assert.rejects(readFinanceNativeIssuer(f.prisma, f.actor, { ledgerId: foreign.ledgerId }), { reason: 'scope_not_found' })
  await assert.rejects(f.configure({ ...f.setup, ledgerId: foreign.ledgerId }), { reason: 'scope_not_found' })
  await assert.rejects(recoverFinanceNativeOperation(f.prisma, f.actor,
    { ledgerId: foreign.ledgerId, key: foreign.setup.key, action: 'issuer.configure' }), { reason: 'scope_not_found' })
  await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id, resourceType: 'finance_issuer', action: 'admin' } })
  await f.grant({ resourceType: 'finance_issuer', action: 'admin' }, f.actor.actor.actorId, { requiresApproval: true })
  await assert.rejects(f.configure(), { reason: 'approval_required' })
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 0)
})

dbTest('a currently admitted sibling-team administrator cannot read/write another selected team ledger', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
  const source = AuthorizedActionContextSchema.parse({ actor: f.actor.actor,
    tenant: { organizationId: f.org.id, teamId: f.sibling.id }, actionContext: { uoaIdentity: {
      subject: f.actor.actionContext.uoaIdentity!.subject, tokenVersion: 1,
      organizationId: f.org.externalOrgId!, teamId: f.sibling.externalTeamId! } } })
  const human = await createFinanceHumanAuthority(f.prisma, source, [f.team.externalTeamId!, f.sibling.externalTeamId!])
  t.after(human.close); const sibling = await human.admit()
  for (const action of ['view', 'admin'] as const) await createPolicyRule(f.prisma, { organizationId: f.org.id,
    scope: 'team', scopeId: f.sibling.id, resourceType: 'finance_issuer', action, effect: 'allow',
    createdBy: f.actor.actor.actorId, bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
  await assert.rejects(readFinanceNativeIssuer(f.prisma, sibling, { ledgerId: f.ledgerId }), { reason: 'scope_not_found' })
  await assert.rejects(configureFinanceNativeIssuer(f.prisma, sibling, { ...f.setup, key: randomUUID(),
    configuration: { ...f.configuration, reference: { ...f.configuration.reference, teamId: f.sibling.id } } }),
  { reason: 'scope_not_found' })
  assert.equal(await f.prisma.financeNativeLedger.count({ where: { organizationId: f.org.id,
    teamId: f.sibling.id } }), 0)
})

// UUID spellings preserve distinct exact intent hashes while sharing the database ledger lock.
dbTest('case-variant UUID intents are actual waiters on the same lock and cannot bypass exact-key collision',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
  const blocker = await hold(f.prisma, f.ledgerId)
  const lower = createFinanceNativeSeries(f.prisma, f.actor, f.series)
  const upper = createFinanceNativeSeries(f.prisma, f.actor, { ...f.series, ledgerId: f.ledgerId.toUpperCase() })
  const results = Promise.allSettled([lower, upper])
  try { await waitForBlockers(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
  const settled = await results
  assert.equal(settled.filter(value => value.status === 'fulfilled').length, 1)
  const rejected = settled.find(value => value.status === 'rejected')
  assert.equal(rejected?.reason.reason, 'operation_collision')
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId, key: f.series.key } }), 1)
})
