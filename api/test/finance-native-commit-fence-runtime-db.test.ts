import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { mutateAgentToolPolicyInTransaction } from '@nessie/team-admin'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { prepareFinanceNativeAccess } from '../src/services/finance-native-access.js'
import { createFinanceNativeLocalFenceFixture, createFinanceNativeFenceFixture, fenceDbAvailable,
  holdFinanceNativeFenceProbe,
  invoiceCreate, waitForFenceBlocker, fenceGate, backendPid, waitForFenceEntry } from './finance-native-commit-fence.fixture.js'

const dbTest = fenceDbAvailable ? test : test.skip
const changes = ['cancel', 'pause', 'terminal', 'tool-policy', 'delete-agent', 'delete-channel',
  'pilot', 'custody', 'new-deny', 'delete-agent-binding'] as const

for (const asAgent of [false, true]) for (const winner of ['mutation', 'effect'] as const)
  for (const change of changes) dbTest('runtime ' + asAgent + ': ' + winner + ' wins ' + change + ' at final read',
    { timeout: 25000 }, async t => {
    const f = await createFinanceNativeFenceFixture(asAgent); t.after(f.close)
    const reason = change === 'tool-policy' ? 'tool_grant_denied' : change === 'pilot' ? 'pilot_denied'
      : change === 'custody' ? 'authority_denied'
        : change === 'new-deny' || change === 'delete-agent-binding' ? 'policy_denied' : 'delegation_denied'
    const mutate = async () => {
      if (change === 'cancel') await f.db.run.update({ where: { id: f.run.id },
        data: { cancelRequestedAt: new Date() } })
      if (change === 'pause') await f.db.run.update({ where: { id: f.run.id },
        data: { pauseRequestedAt: new Date() } })
      if (change === 'terminal') await f.db.run.update({ where: { id: f.run.id }, data: { status: 'cancelled' } })
      if (change === 'tool-policy') await f.db.$transaction(tx => mutateAgentToolPolicyInTransaction(tx, {
        agentId: f.agent.id, organizationId: f.org.id, actorUserId: f.user.id, actorTeamId: f.team.id,
        update: current => ({ ...current, native_fence_probe: false }),
      }), { timeout: 15000 })
      if (change === 'delete-agent') await f.db.agent.update({ where: { id: f.agent.id },
        data: { deletedAt: new Date() } })
      if (change === 'delete-channel') await f.db.channel.update({ where: { id: f.channel.id },
        data: { deletedAt: new Date() } })
      if (change === 'pilot') await f.db.user.update({ where: { id: f.user.id }, data: { superAdmin: false } })
      if (change === 'custody') await f.db.uoaAssuranceCredential.update({
        where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
      if (change === 'new-deny') await createPolicyRule(f.db, { organizationId: f.org.id, scope: 'agent',
        scopeId: f.agent.id, ...invoiceCreate, effect: 'deny', createdBy: f.user.id,
        bindings: [{ actorType: 'agent', actorId: f.agent.id }] })
      if (change === 'delete-agent-binding') await f.db.policyBinding.delete({
        where: { id: f.agentGrant.bindings[0]!.id } })
    }
    const requests = f.human.state.signedRequests
    if (winner === 'mutation') {
      await mutate()
      await assert.rejects(f.db.$transaction(async tx => {
        await f.access.lockForCommit(tx)
        await f.access.consume(tx)
        await tx.project.update({ where: { id: f.project.id }, data: { name: 'Must refuse' } })
      }), { reason })
      assert.equal((await f.db.project.findUniqueOrThrow({ where: { id: f.project.id } })).name, 'Before fence')
    } else {
      const held = await holdFinanceNativeFenceProbe(f)
      const mutation = mutate()
      try { await waitForFenceBlocker(f.db, held.pid) } finally { held.release() }
      await held.done; await mutation
      assert.equal((await f.db.project.findUniqueOrThrow({ where: { id: f.project.id } })).name, 'Accepted under fence')
      await assert.rejects(f.access.consume(f.db), { reason })
      await assert.rejects(f.access.recheckDelivery(f.db), { reason })
    }
    assert.equal(f.human.state.signedRequests, requests, 'original receipt never refreshes under locks or at delivery')
  })

dbTest('held native policy locks do not block another action or resource in the same organisation',
  { timeout: 20000 }, async t => {
  const f = await createFinanceNativeFenceFixture(); t.after(f.close)
  const held = await holdFinanceNativeFenceProbe(f)
  try {
    for (const requirement of [{ resourceType: 'finance_invoice', action: 'view' },
      { resourceType: 'finance_credit', action: 'create' }, { resourceType: 'finance_draft', action: 'create' }] as const)
      await createPolicyRule(f.db, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
        ...requirement, effect: 'deny', createdBy: f.user.id,
        bindings: [{ actorType: 'user', actorId: f.user.id }] })
  } finally { held.release(); await held.done }
})

dbTest('prepared fence locks the original run/tool after caller routing objects change', { timeout: 20000 }, async t => {
  const f = await createFinanceNativeFenceFixture(); t.after(f.close)
  f.actor.actionContext.agentId = randomUUID(); f.actor.actionContext.threadId = randomUUID()
  f.actor.actionContext.channelId = randomUUID(); f.runtime.runId = randomUUID()
  const held = await holdFinanceNativeFenceProbe(f)
  const change = f.db.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
    .then(value => value)
  try { await waitForFenceBlocker(f.db, held.pid) } finally { held.release() }
  await held.done; await change
  await assert.rejects(f.access.consume(f.db), { reason: 'delegation_denied' })
})

dbTest('fencing alone never fabricates agent source delivery or another human authority', async t => {
  const f = await createFinanceNativeFenceFixture(); t.after(f.close)
  await f.db.$transaction(async tx => { await f.access.lockForCommit(tx); await f.access.consume(tx) })
  await assert.rejects(f.access.recheckDelivery(f.db), { reason: 'disclosure_unrepresentable' })
  await assert.rejects(prepareFinanceNativeAccess(f.db, JSON.parse(JSON.stringify(f.actor)), invoiceCreate,
    f.runtime), { reason: 'authority_denied' })
  assert.equal(await f.db.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.db.teamMember.count({ where: { teamId: f.team.id } }), 0)
})

dbTest('independent native holders share one policy key; a revoker waits for both transactions',
  { timeout: 25000 }, async t => {
  const f = await createFinanceNativeFenceFixture(); t.after(f.close)
  const first = fenceGate(), second = fenceGate(), resume = fenceGate(); t.after(resume.release)
  const pids: number[] = []
  const hold = (entered: ReturnType<typeof fenceGate>) => f.db.$transaction(async tx => {
    await f.access.lockForCommit(tx); await f.access.consume(tx)
    pids.push(await backendPid(tx)); entered.release(); await resume.promise
  }, { timeout: 15000 })
  const a = hold(first); await waitForFenceEntry(first, a)
  const b = hold(second); await waitForFenceEntry(second, b)
  const mutation = f.db.policyRule.delete({ where: { id: f.sponsorGrant.id } }).then(value => value)
  try { for (const pid of pids) await waitForFenceBlocker(f.db, pid) } finally { resume.release() }
  await Promise.all([a, b, mutation])
  await assert.rejects(f.access.consume(f.db), { reason: 'policy_denied' })
})

for (const change of ['deactivate', 'remove-role', 'remove-team'] as const)
  for (const winner of ['mutation', 'effect'] as const)
    dbTest('unbound membership ' + winner + ' wins ' + change + ' without a UOA mirror',
      { timeout: 20000 }, async t => {
      const f = await createFinanceNativeLocalFenceFixture(); t.after(f.close)
      const mutate = async () => {
        if (change === 'deactivate') await f.db.organizationMember.update({ where: { id: f.member.id },
          data: { deactivatedAt: new Date() } })
        if (change === 'remove-role') await f.db.organizationMember.update({ where: { id: f.member.id },
          data: { role: null } })
        if (change === 'remove-team') await f.db.teamMember.delete({ where: { id: f.teamMember.id } })
      }
      const reason = change === 'remove-team' ? 'scope_not_found' : 'authority_denied'
      if (winner === 'mutation') {
        await mutate()
        await assert.rejects(f.db.$transaction(async tx => {
          await f.access.lockForCommit(tx); await f.access.consume(tx)
          await tx.project.update({ where: { id: f.project.id }, data: { name: 'Must refuse' } })
        }), { reason })
        assert.equal((await f.db.project.findUniqueOrThrow({ where: { id: f.project.id } })).name, 'Before fence')
      } else {
        const held = await holdFinanceNativeFenceProbe(f)
        const mutation = mutate()
        try { await waitForFenceBlocker(f.db, held.pid) } finally { held.release() }
        await held.done; await mutation
        assert.equal((await f.db.project.findUniqueOrThrow({ where: { id: f.project.id } })).name, 'Accepted under fence')
        await assert.rejects(f.access.consume(f.db), { reason })
      }
      assert.equal(await f.db.uoaAssuranceCredential.count({ where: { subject: f.user.id } }), 0)
    })
