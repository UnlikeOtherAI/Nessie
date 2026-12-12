import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { redactDetectedSecrets } from '@nessie/schemas'
import { nativeReadIssuerName } from './finance-native-read-evidence.fixture.js'
import { prepareDerivedActorHumanAuthority } from '@nessie/runtime'
import { consumeFinanceNativeSourceDelivery, financeNativeSourceBinding,
  revalidateConsumedFinanceNativeSource } from '@nessie/runtime/finance-native-source'
import { readFinanceNativeIssuer } from '../src/services/finance-native-core/index.js'
import { prepareFinanceNativeAccess } from '../src/services/finance-native-access.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { financeNativeReceipt } from '../src/services/finance-native-core/transaction.js'
import { prepareFinanceNativeCommittedSource,
  reopenFinanceNativeRetainedOperation } from '../src/services/finance-native-agent/index.js'
import { runFinanceNativeTool } from '../../worker/src/run/finance-native-tools.js'
import { authorizeNativeFinanceSource } from '../../worker/src/run/execute/finance-native-source.js'
import { authorizeContextSources } from '../../worker/src/run/execute/context-source-authority.js'
import type { ExecutionDependencies } from '../../worker/src/run/execute/types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { sourceReceiptFromSink } from '../../worker/src/run/execute/context-source-receipt.js'
import { coverProviderInputComponent, providerInputSourceReceiptsOf,
  finalizeProvenancedProviderInput } from '../../worker/src/run/execute/provenanced-provider-input.js'
import { nativeDisclosureDbAvailable } from './finance-native-disclosure.fixture.js'
import { createNativeAgentFixture } from './finance-native-agent.fixture.js'

const dbTest = nativeDisclosureDbAvailable ? test : test.skip
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}

dbTest('native tool admits a source; sink restart retires provider bytes and explicit fresh read recovers', async t => {
  const f = await createNativeAgentFixture(); t.after(f.close)
  const first = f.context()
  const query = { kind: 'issuer_configuration', ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 }
  const result = await runFinanceNativeTool('finance_native_read', query, first)
  assert.equal(result.success, true)
  assert.equal(JSON.parse(result.output).issuer.configuration.business.legalName, nativeReadIssuerName)
  const receipt = sourceReceiptFromSink('native-tool-result', first.consumedSources!)
  const message = coverProviderInputComponent({ role: 'tool' as const, content: result.output,
    toolCallId: randomUUID() }, 'tool_result', [receipt])
  assert.equal(finalizeProvenancedProviderInput([message]).kind, 'ready')
  const lostProcess = f.context()
  for (const scope of receipt.basis) lostProcess.consumedSources!.add(scope)
  for (const source of receipt.versions) lostProcess.consumedSources!.recordAdmittedVersion!(structuredClone(source))
  let providerCalls = 0
  const dispatch = async () => {
    await authorizeContextSources({ prisma: f.prisma } as ExecutionDependencies,
      { actorContext: lostProcess.actorContext } as RunExecuteJobPayload, f.runContext(lostProcess),
      [...providerInputSourceReceiptsOf(message)!])
    providerCalls++
  }
  await assert.rejects(dispatch(), { reason: 'unrepresentable' })
  assert.equal(providerCalls, 0, 'source tags never recreate the original process closure')
  const fresh = f.context()
  const reread = await runFinanceNativeTool('finance_native_read', query, fresh)
  assert.equal(reread.success, true)
  const next = fresh.consumedSources!.admittedVersions!()[0]!
  assert.notEqual(next.id, receipt.versions[0]!.id)
  await authorizeNativeFinanceSource({ prisma: f.prisma }, { actorContext: fresh.actorContext },
    f.runContext(fresh), next)
  await assert.rejects(dispatch(), { reason: 'unrepresentable' }, 'fresh read does not rehabilitate old bytes')
  assert.equal(receipt.versions.length, 1, 'failed source evidence remains retained')
})

for (const withdrawal of ['policy', 'tool', 'run', 'original'] as const)
  dbTest('held native output retires on ' + withdrawal + ' without protected diagnostics', { timeout: 20000 }, async t => {
    const f = await createNativeAgentFixture(); t.after(f.close)
    const context = f.context(), entered = gate(), resume = gate()
    context.financeNativeAgent = { ...f.adapter, prepareRead: async (...args) => {
      const p = await f.adapter.prepareRead(...args)
      return { ...p, read: async () => {
        const value = await p.read(); entered.release(); await resume.promise; return value
      } }
    } }
    const pending = runFinanceNativeTool('finance_native_read', { kind: 'issuer_configuration',
      ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 }, context)
    await entered.promise
    try {
      if (withdrawal === 'policy') await f.prisma.policyRule.delete({ where: { id: f.grants[2]!.id } })
      if (withdrawal === 'tool') await f.prisma.agent.update({ where: { id: f.agent.id }, data: { toolPolicy: {} } })
      if (withdrawal === 'run') await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
      if (withdrawal === 'original') await f.prisma.uoaAssuranceCredential.update({
        where: { id: f.human.identity.assuranceCredentialId }, data: { revokedAt: new Date() } })
    } finally { resume.release() }
    const result = await pending
    assert.equal(result.success, false)
    assert.equal(result.output.includes(nativeReadIssuerName), false)
    assert.equal(JSON.parse(result.output).outcome, 'not_asserted')
    assert.equal(context.consumedSources!.admittedVersions!().length, 1)
  })

dbTest('response-loss recovery reads the original receipt without executing another attempt', async t => {
  const f = await createNativeAgentFixture(); t.after(f.close)
  const query = { ledgerId: f.ledgerId, key: f.originalOperation.key, action: 'issuer.configure' }
  const before = await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } })
  for (let i = 0; i < 2; i++) {
    const context = f.context('finance_native_recover')
    const result = await runFinanceNativeTool('finance_native_recover', query, context)
    assert.equal(result.success, true)
    const receipt = financeNativeReceipt(f.originalOperation)
    const evidence = context.consumedSources?.admittedVersions?.()[0]?.financeNative?.evidence
    assert.ok(evidence?.kind === 'operation_receipt')
    assert.deepEqual(evidence.receipt, receipt)
    assert.deepEqual(JSON.parse(result.output).receipt, JSON.parse(redactDetectedSecrets(JSON.stringify(receipt))))
    assert.equal(JSON.parse(result.output).customerAvailability, 'not_asserted')
  }
  const missing = await runFinanceNativeTool('finance_native_recover', { ...query, key: randomUUID() },
    f.context('finance_native_recover'))
  assert.equal(missing.success, false, 'absent source never proves retrying an effect is safe')
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), before)
})

dbTest('original output uses its action; a retained card independently needs current view', async t => {
  const f = await createNativeAgentFixture(); t.after(f.close)
  for (const [actorType, actorId] of [['user', f.user.id], ['agent', f.agent.id]] as const)
    await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
      resourceType: 'finance_issuer', action: 'admin', effect: 'allow', createdBy: f.user.id,
      bindings: [{ actorType, actorId }] })
  const operation = await f.appendAgentConfiguration(), receipt = financeNativeReceipt(operation)
  const context = f.context('finance_native_recover'), actor = context.actorContext
  const access = await prepareFinanceNativeAccess(f.prisma, actor, { resourceType: 'finance_issuer', action: 'admin' }, f.runtime)
  await f.prisma.policyRule.deleteMany({ where: { id: { in: f.grants.slice(2).map(rule => rule.id) } } })
  const delivery = await prepareFinanceNativeCommittedSource(f.prisma, actor, receipt, access, f.runtime)
  const source = await consumeFinanceNativeSourceDelivery(f.prisma, delivery, context.consumedSources!,
    financeNativeSourceBinding(actor, f.run.id))
  assert.deepEqual(source.financeNative!.requirement, { resourceType: 'finance_issuer', action: 'admin' })
  await access.recheckDelivery(f.prisma, delivery)
  await assert.rejects(prepareFinanceNativeCommittedSource(f.prisma, actor,
    { ...receipt, inputHash: 'f'.repeat(64) }, access, f.runtime), /MISMATCH/)
  const query = { ledgerId: receipt.ledgerId, key: receipt.key, action: receipt.action }
  const person = await prepareDerivedActorHumanAuthority(f.actor, { ...f.actor,
    actor: { actorType: 'user', actorId: f.user.id }, actionContext: { ...f.actor.actionContext,
      agentId: undefined, toolId: undefined, channelId: undefined, threadId: undefined } })
  assert.ok(person.actorContext)
  await assert.rejects(reopenFinanceNativeRetainedOperation(f.prisma, person.actorContext, query), { reason: 'policy_denied' })
  await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.team.id,
    resourceType: 'finance_issuer', action: 'view', effect: 'allow', createdBy: f.user.id,
    bindings: [{ actorType: 'user', actorId: f.user.id }] })
  assert.deepEqual((await reopenFinanceNativeRetainedOperation(f.prisma, person.actorContext, query)).receipt, receipt)
  const fresh = f.freshSink()
  fresh.addAll(context.consumedSources!.list()); fresh.recordAdmittedVersion!(structuredClone(source))
  await assert.rejects(revalidateConsumedFinanceNativeSource(f.prisma, fresh, source,
    financeNativeSourceBinding(actor, f.run.id)), { reason: 'unrepresentable' })
})

dbTest('consumed issuer-v1 source refuses v2, latest and another ledger while retaining the admitted old version', async t => {
  const f = await createNativeAgentFixture(); t.after(f.close)
  const context = f.context()
  const prepared = await f.adapter.prepareRead(context.actorContext, { kind: 'issuer_configuration',
    ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 }, f.runtime)
  await consumeFinanceNativeSourceDelivery(f.prisma, prepared.delivery, context.consumedSources!,
    financeNativeSourceBinding(context.actorContext, f.run.id))
  const runtime = { ...f.runtime, sourceDelivery: prepared.delivery }
  await f.appendConfiguration()
  for (const query of [{ ledgerId: f.ledgerId }, { ledgerId: f.ledgerId, issuerId: f.issuerId, version: 2 },
    { ledgerId: randomUUID(), issuerId: f.issuerId, version: 1 }])
    await assert.rejects(readFinanceNativeIssuer(f.prisma, context.actorContext, query, runtime),
      { reason: 'disclosure_unrepresentable' })
  const old = await readFinanceNativeIssuer(f.prisma, context.actorContext,
    { ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 }, runtime)
  assert.equal(old?.configuration.reference.configurationVersion, 1)
})
