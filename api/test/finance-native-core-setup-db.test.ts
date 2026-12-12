import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { holdNativeTeamSetup, waitForNativeBlockers } from './finance-native-race-barrier.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { configureFinanceNativeIssuer, reconcileFinanceNativeSetup, financeNativeInputCommitment } from '../src/services/finance-native-core/index.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
dbTest('different first-setup namespaces retain one identity and prove only the losing original rejected', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const other = { ...f.setup, key: randomUUID(), ledgerId: randomUUID(), configuration: { ...f.configuration,
    reference: { ...f.configuration.reference, issuerId: randomUUID() } } }
  assert.equal((await reconcileFinanceNativeSetup(f.prisma, f.actor, other)).status, 'unresolved')
  const attempts = [f.setup, other]
  const blocker = await holdNativeTeamSetup(f.prisma, f.org.id, f.team.id)
  const pending = Promise.allSettled(attempts.map(command => configureFinanceNativeIssuer(f.prisma, f.actor, command)))
  try { await waitForNativeBlockers(f.prisma, blocker.pid, 2) } finally { await blocker.release() }
  const results = await pending
  assert.equal(results.filter(value => value.status === 'fulfilled').length, 1)
  const winner = results.findIndex(value => value.status === 'fulfilled'), loser = 1 - winner
  const failure = results[loser]!
  assert.equal(failure.status, 'rejected')
  if (failure.status === 'rejected') assert.equal(failure.reason.reason, 'setup_namespace_conflict')
  const original = attempts[loser]!
  const proof = await reconcileFinanceNativeSetup(f.prisma, f.actor, original)
  assert.equal(proof.status, 'namespace_rejected')
  assert.deepEqual(proof.original, { ledgerId: original.ledgerId, key: original.key,
    inputHash: financeNativeInputCommitment('issuer.configure', original) })
  if (proof.status === 'namespace_rejected') {
    assert.equal(proof.canonical.ledgerId, attempts[winner]!.ledgerId)
    assert.equal(proof.canonical.issuerId, attempts[winner]!.configuration.reference.issuerId)
  }
  assert.equal((await reconcileFinanceNativeSetup(f.prisma, f.actor, attempts[winner])).status, 'unresolved')
  assert.equal(await f.prisma.financeNativeLedger.count({ where: { organizationId: f.org.id, teamId: f.team.id } }), 1)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: original.ledgerId } }), 0)
  assert.deepEqual(original, attempts[loser], 'reconciliation never rewrites the retained original')
})

dbTest('setup proof is current admin-only, scoped, and a same-ledger different first issuer can rebase', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
  const loser = { ...f.setup, key: randomUUID(), configuration: { ...f.configuration,
    reference: { ...f.configuration.reference, issuerId: randomUUID() } } }
  assert.equal((await reconcileFinanceNativeSetup(f.prisma, f.actor, loser)).status, 'namespace_rejected')
  await assert.rejects(reconcileFinanceNativeSetup(f.prisma, f.actor, { ...loser,
    configuration: { ...loser.configuration,
    reference: { ...loser.configuration.reference, teamId: f.sibling.id } } }), { reason: 'scope_not_found' })
  await f.prisma.policyRule.deleteMany({ where: { organizationId: f.org.id,
    resourceType: 'finance_issuer', action: 'admin' } })
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  await assert.rejects(reconcileFinanceNativeSetup(f.prisma, f.actor, loser), { reason: 'policy_denied' })
})
