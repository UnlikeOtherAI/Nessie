import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { createFinanceNativeAgentAdapter } from '../src/services/finance-native-agent/index.js'
import { financeNativeHash } from '../src/services/finance-native-core/commitment.js'
import { createNativeDisclosureFixture } from './finance-native-disclosure.fixture.js'
import type { BuiltinToolRuntimeContext } from '../../worker/src/run/tool-types.js'
import type { RunContext } from '../../worker/src/run/execute/types.js'

export const createNativeAgentFixture = async () => {
  const f = await createNativeDisclosureFixture()
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { toolPolicy: {
    native_disclosure_fixture: true, finance_native_read: true, finance_native_recover: true,
  } } })
  const adapter = createFinanceNativeAgentAdapter(f.prisma)
  const freshSink = () => {
    const sink = createConsumedSourceSink()
    sink.openRequestedReads({ messageId: f.message.id, userId: f.user.id,
      scopeKeys: new Set(['user:' + f.user.id]) })
    return sink
  }
  const context = (toolId = 'finance_native_read', sink = freshSink()): BuiltinToolRuntimeContext => ({
    actorContext: { ...f.actor, actionContext: { ...f.actor.actionContext, toolId } }, agentId: f.agent.id,
    channel: { id: f.channel.id, organizationId: f.org.id, teamId: f.team.id },
    run: { id: f.run.id, threadId: f.thread.id }, consumedSources: sink, prisma: f.prisma,
    financeNativeAgent: adapter,
  } as BuiltinToolRuntimeContext)
  const runContext = (ctx: BuiltinToolRuntimeContext): RunContext => ({ agent: { id: f.agent.id },
    channel: ctx.channel, run: ctx.run, consumedSources: ctx.consumedSources } as RunContext)
  const originalOperation = await f.prisma.financeNativeOperation.findFirstOrThrow({
    where: { ledgerId: f.ledgerId, action: 'issuer.configure' }, include: { event: true },
  })
  assert.ok(originalOperation.event)
  // Synthetic accepted operation for delivery proofs; no production-kernel or legal-issue claim.
  const appendAgentConfiguration = async () => f.prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-native:' + f.ledgerId},0))`
    const prior = await tx.financeNativeIssuerVersion.findFirstOrThrow({ where: { ledgerId: f.ledgerId },
      orderBy: { version: 'desc' } })
    const configuration = structuredClone(prior.configuration) as Record<string, unknown>
    configuration.reference = { organizationId: f.org.id, teamId: f.team.id, issuerId: f.issuerId,
      configurationVersion: prior.version + 1 }
    const id = randomUUID(), key = randomUUID(), inputHash = financeNativeHash(configuration)
    await tx.financeNativeOperation.create({ data: { id, key, ledgerId: f.ledgerId, action: 'issuer.configure',
      contractVersion: 1, inputHash, resultId: f.issuerId, humanSubject: f.user.uoaSub!, agentId: f.agent.id } })
    await tx.financeNativeIssuerVersion.create({ data: { ledgerId: f.ledgerId, issuerId: f.issuerId,
      version: prior.version + 1, configuration: configuration as Prisma.InputJsonValue,
      configurationHash: inputHash, operationId: id } })
    await tx.financeNativeEvent.create({ data: { ledgerId: f.ledgerId, sequence: 0n, operationId: id,
      kind: 'issuer.configure', entityId: f.issuerId, effectiveAt: new Date('2026-11-08T00:00:00Z') } })
    return tx.financeNativeOperation.findFirstOrThrow({ where: { id, ledgerId: f.ledgerId }, include: { event: true } })
  })
  return { ...f, adapter, context, freshSink, runContext, originalOperation, appendAgentConfiguration }
}
