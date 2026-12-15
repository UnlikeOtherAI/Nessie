import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createPolicyRule, deletePolicyRule, removePolicyBinding, updatePolicyRule } from
  '../src/services/policy-rules.js'
import { configureFinanceNativeIssuer, recoverFinanceNativeOperation } from
  '../src/services/finance-native-core/index.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { backendPid, fenceDbAvailable, fenceGate, fenceTransactionBoundary,
  waitForFenceBlocker, waitForFenceEntry } from './finance-native-commit-fence.fixture.js'

const dbTest = fenceDbAvailable ? test : test.skip
const requirement = { resourceType: 'finance_issuer', action: 'admin' } as const

for (const mutation of ['new-deny', 'delete-rule', 'delete-binding', 'conditional', 'move-rule'] as const)
  for (const winner of ['mutation', 'effect'] as const)
    dbTest('real kernel ' + winner + ' wins the final-read race with ' + mutation,
      { timeout: 25000 }, async t => {
      const f = await createFinanceNativeCoreFixture(); t.after(f.close)
      const grant = await f.prisma.policyRule.findFirstOrThrow({ where: { organizationId: f.org.id,
        resourceType: 'finance_issuer', action: 'admin' }, include: { bindings: true } })
      const mutate = async () => {
        if (mutation === 'new-deny') await createPolicyRule(f.prisma, { organizationId: f.org.id,
          scope: 'organization', scopeId: f.org.id, ...requirement, effect: 'deny',
          createdBy: f.actor.actor.actorId, bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
        if (mutation === 'delete-rule') await deletePolicyRule(f.prisma, grant.id, f.org.id)
        if (mutation === 'delete-binding')
          assert.equal(await removePolicyBinding(f.prisma, grant.bindings[0]!.id, f.org.id), true)
        if (mutation === 'conditional') await updatePolicyRule(f.prisma, grant.id, f.org.id,
          { conditions: { requiresApproval: true } })
        if (mutation === 'move-rule') await f.prisma.policyRule.update({ where: { id: grant.id },
          data: { scopeId: randomUUID() } })
      }
      const entered = fenceGate(), resume = fenceGate(), mutationDone = fenceGate()
      t.after(resume.release)
      let pid = 0, requests = 0
      const boundary = async (tx: Parameters<typeof backendPid>[0]) => {
        pid = await backendPid(tx); requests = f.human.state.signedRequests
        entered.release(); await resume.promise
      }
      const db = fenceTransactionBoundary(f.prisma, {
        ...(winner === 'mutation' ? { beforeWork: boundary } : { afterRead: boundary }),
        afterCommit: async () => { await mutationDone.promise },
      })
      const pending = configureFinanceNativeIssuer(db, f.actor, f.setup)
      const refused = assert.rejects(pending, { reason: mutation === 'conditional' ? 'approval_required' : 'policy_denied' })
      await waitForFenceEntry(entered, pending)
      if (winner === 'mutation') {
        try { await mutate() } finally { mutationDone.release(); resume.release() }
      } else {
        const change = mutate().finally(mutationDone.release)
        try { await waitForFenceBlocker(f.prisma, pid) } finally { resume.release() }
        await change
      }
      await refused
      assert.equal(f.human.state.signedRequests, requests, 'no remote refresh under locks or at protected output')
      const operations = await f.prisma.financeNativeOperation.findMany({
        where: { ledgerId: f.ledgerId, key: f.setup.key }, include: { event: true } })
      assert.equal(operations.length, winner === 'effect' ? 1 : 0)
      assert.equal(await f.prisma.financeNativeIssuer.count({ where: { ledgerId: f.ledgerId } }),
        winner === 'effect' ? 1 : 0)
      if (winner === 'effect') {
        assert.ok(operations[0]!.event, 'accepted receipt/event survives refused delivery')
        await f.grant({ resourceType: 'finance_issuer', action: 'view' })
        const recovered = await recoverFinanceNativeOperation(f.prisma, f.actor,
          { ledgerId: f.ledgerId, key: f.setup.key, action: 'issuer.configure' })
        assert.equal(recovered.receipt?.id, operations[0]!.id)
        assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
      }
    })

dbTest('a new deny binding is fenced even though it did not exist at the final policy read',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const deny = await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    ...requirement, effect: 'deny', createdBy: f.actor.actor.actorId })
  const entered = fenceGate(), resume = fenceGate(), changed = fenceGate(); let pid = 0
  t.after(resume.release)
  const db = fenceTransactionBoundary(f.prisma, { afterRead: async tx => {
    pid = await backendPid(tx); entered.release(); await resume.promise
  }, afterCommit: async () => { await changed.promise } })
  const pending = configureFinanceNativeIssuer(db, f.actor, f.setup)
  const refused = assert.rejects(pending, { reason: 'policy_denied' }); await waitForFenceEntry(entered, pending)
  const mutation = f.prisma.policyBinding.create({ data: { policyRuleId: deny.id,
    actorType: 'user', actorId: f.actor.actor.actorId } }).finally(changed.release)
  try { await waitForFenceBlocker(f.prisma, pid) } finally { resume.release() }
  await mutation; await refused
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
})

dbTest('a new deny moved into the native action fences its newly applicable key', { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const deny = await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: 'finance_draft', action: 'create', effect: 'deny', createdBy: f.actor.actor.actorId,
    bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
  const entered = fenceGate(), resume = fenceGate(), changed = fenceGate(); let pid = 0
  t.after(resume.release)
  const db = fenceTransactionBoundary(f.prisma, { afterRead: async tx => {
    pid = await backendPid(tx); entered.release(); await resume.promise
  }, afterCommit: async () => { await changed.promise } })
  const pending = configureFinanceNativeIssuer(db, f.actor, f.setup)
  const refused = assert.rejects(pending, { reason: 'policy_denied' })
  await waitForFenceEntry(entered, pending)
  const mutation = f.prisma.policyRule.update({ where: { id: deny.id },
    data: { resourceType: 'finance_issuer', action: 'admin' } }).finally(changed.release)
  try { await waitForFenceBlocker(f.prisma, pid) } finally { resume.release() }
  await mutation; await refused
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
})

dbTest('rollback after final consumption releases the policy fence and retains no synthetic success',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const entered = fenceGate(), resume = fenceGate(); let pid = 0
  t.after(resume.release)
  const db = fenceTransactionBoundary(f.prisma, { afterRead: async tx => {
    pid = await backendPid(tx); entered.release(); await resume.promise
    throw Error('Injected precommit rollback')
  } })
  const pending = configureFinanceNativeIssuer(db, f.actor, f.setup)
  const refused = assert.rejects(pending)
  await waitForFenceEntry(entered, pending)
  const change = createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    ...requirement, effect: 'deny', createdBy: f.actor.actor.actorId,
    bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
  try { await waitForFenceBlocker(f.prisma, pid) } finally { resume.release() }
  await change; await refused
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 0)
  assert.equal(await f.prisma.financeNativeEvent.count({ where: { ledgerId: f.ledgerId } }), 0)
})

dbTest('canonical policy writer owns its fence first; the waiting real kernel rereads the committed deny',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const entered = fenceGate(), resume = fenceGate(); t.after(resume.release); let pid = 0
  const mutation = f.prisma.$transaction(async tx => {
    await createPolicyRule(tx, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
      ...requirement, effect: 'deny', createdBy: f.actor.actor.actorId,
      bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
    pid = await backendPid(tx); entered.release(); await resume.promise
  }, { timeout: 15000 })
  await waitForFenceEntry(entered, mutation)
  const refused = assert.rejects(f.configure(), { reason: 'policy_denied' })
  try { await waitForFenceBlocker(f.prisma, pid) } finally { resume.release() }
  await mutation; await refused
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 0)
})

dbTest('binding reparenting fences both its former rule and a newly applicable native deny',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const source = await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: 'finance_draft', action: 'edit', effect: 'allow', createdBy: f.actor.actor.actorId,
    bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
  const deny = await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    ...requirement, effect: 'deny', createdBy: f.actor.actor.actorId })
  const entered = fenceGate(), resume = fenceGate(), changed = fenceGate(); t.after(resume.release); let pid = 0
  const db = fenceTransactionBoundary(f.prisma, { afterRead: async tx => {
    pid = await backendPid(tx); entered.release(); await resume.promise
  }, afterCommit: async () => { await changed.promise } })
  const pending = configureFinanceNativeIssuer(db, f.actor, f.setup)
  const refused = assert.rejects(pending, { reason: 'policy_denied' })
  await waitForFenceEntry(entered, pending)
  const mutation = f.prisma.policyBinding.update({ where: { id: source.bindings[0]!.id },
    data: { policyRuleId: deny.id } }).finally(changed.release)
  try { await waitForFenceBlocker(f.prisma, pid) } finally { resume.release() }
  await mutation; await refused
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
})
