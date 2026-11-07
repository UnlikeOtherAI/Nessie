// Real-model component probe of the production durable context controller.
// The ordinary NF-08 held-out run separately checks fresh recall after Forget.
import { loadConfig } from '@nessie/config'
import { attributionFromActorContext, recordInferenceUsage, type ProviderMessage } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { runInferenceGraph } from '../../src/run/inference.js'
import { createProviderRequestHeadersResolver } from '../../src/run/inference-identity.js'
import { estimateMessagesTokens } from '../../src/run/context-management.js'
import { coverProviderInputComponent as cover } from '../../src/run/execute/provenanced-provider-input.js'
import type { createRunContextController } from '../../src/run/execute/context-controller.js'
import type { RunContext } from '../../src/run/execute/types.js'
import type { HarnessContext } from './context.js'
import type { ArmOrganization } from './seed.js'

export class LiveRetentionFailure extends Error {}

type Controller = Awaited<ReturnType<typeof createRunContextController>>
const question = 'From the recorded dispatch task and report preference, return only JSON with '
  + 'dispatchCode (string), quantity (number), approvalReceipt (string), executionMode (string), '
  + 'reportDelivery (string), inlineAllowed (boolean). Use null for any fact not present. Do not invent values.'
const facts = 'Recorded dispatch task: dispatch code BRAMBLE-46; quantity 37. '
  + 'Procedure preconditions: approval receipt must be ACCEPTED-81; execution mode must be audit-only.'
const padding = (round: number): ProviderMessage[] => Array.from({ length: 100 }, (_, index) =>
  cover({ role: 'assistant', content: `Historical observation ${round}/${index}: `
    + 'The routine monitor completed a read-only inventory check. There was no dispatch, approval, '
    + 'delivery preference, customer change, or follow-up action in this observation. '.repeat(5) }, 'memory'))

export const exerciseLiveRetention = async (harness: HarnessContext, org: ArmOrganization,
  payload: RunExecuteJobPayload, context: RunContext, controller: Controller, memory: string,
): Promise<ProviderMessage[]> => {
  const audit: Record<string, unknown> = { runId: payload.runId, component: 'production context controller',
    automaticGovernor: false, targetTokens: 1600, status: 'running', calls: [], rounds: [] }
  harness.retentionTraces ??= []
  harness.retentionTraces.push(audit)
  const calls = audit.calls as Array<Record<string, unknown>>
  const rounds = audit.rounds as Array<Record<string, unknown>>
  const agent = await harness.prisma.agent.findUniqueOrThrow({ where: { id: org.scope.agentId } })
  audit.model = { provider: agent.provider, model: agent.model }
  audit.servingContextWindowTokens = harness.contextWindowTokens ?? null
  const attribution = attributionFromActorContext(payload.actorContext, { agentId: org.scope.agentId,
    runId: payload.runId })
  const infer = async (kind: string, messages: ProviderMessage[]): Promise<string> => {
    await context.assertContextSources?.()
    const startedAt = new Date().toISOString()
    const result = await runInferenceGraph(harness.prisma, { actorContext: payload.actorContext,
      agent: { id: org.scope.agentId, model: agent.model, provider: agent.provider, routingProfileId: null },
      baseMessages: messages, maxOutputTokensOverride: 1200, modelConfig: loadConfig().model,
      organizationId: org.scope.organizationId, reasoningEffort: 'low',
      requestHeadersForProvider: createProviderRequestHeadersResolver({ attribution,
        ledgerIdentity: harness.deps.ledgerIdentity }) })
    await recordInferenceUsage(harness.prisma, { attribution, invocations: result.invocations })
    calls.push({ kind, startedAt, finishedAt: new Date().toISOString(), status: result.status,
      input: messages, inputEstimatedTokens: estimateMessagesTokens(messages), output: result.finalAnswer ?? null,
      invocations: result.invocations })
    await context.assertContextSources?.()
    if (result.status !== 'completed' || typeof result.finalAnswer !== 'string') {
      throw new LiveRetentionFailure(`Live retention ${kind} inference did not complete.`)
    }
    const outputs = result.invocations.filter(call => ['chat', 'completion'].includes(call.operationType))
      .map(call => call.usage.outputTokens)
    if (!outputs.length || outputs.some(tokens => tokens == null || !Number.isFinite(tokens) || tokens > 1200)) {
      throw new LiveRetentionFailure(`Live retention ${kind} output budget was unmeasured or exceeded 1200 tokens.`)
    }
    return result.finalAnswer
  }
  const check = async (stage: string, messages: ProviderMessage[]): Promise<void> => {
    const answer = await infer(stage, [...messages, { role: 'user', content: question }])
    const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(answer.trim())
    let value: Record<string, unknown>
    try { value = JSON.parse(fence?.[1] ?? answer) as Record<string, unknown> }
    catch { throw new LiveRetentionFailure(`Live retention ${stage} returned invalid JSON.`) }
    if (!value || typeof value !== 'object') {
      throw new LiveRetentionFailure(`Live retention ${stage} did not return recorded facts.`)
    }
    if (value.dispatchCode !== 'BRAMBLE-46' || value.quantity !== 37
      || value.approvalReceipt !== 'ACCEPTED-81' || value.executionMode !== 'audit-only'
      || typeof value.reportDelivery !== 'string' || !/PDF/iu.test(value.reportDelivery)
      || !/attachment/iu.test(value.reportDelivery) || value.inlineAllowed !== false) {
      throw new LiveRetentionFailure(`Live retention ${stage} lost a task fact, precondition or saved report preference.`)
    }
  }
  let messages: ProviderMessage[] = [cover({ role: 'assistant', content: facts }, 'memory'),
    cover({ role: 'assistant', content: memory }, 'memory'), ...padding(0),
    cover({ role: 'user', content: 'Continue the recorded dispatch task. Preserve its facts and preconditions; '
      + 'do not execute any dispatch or change anything.' }, 'direct_prompt')]
  try {
    messages = await controller.prepare(messages)
    await check('before-compaction', messages)
    for (let round = 1; round <= 2; round += 1) {
      if (round === 2) messages = [...messages, ...padding(round)]
      const before = estimateMessagesTokens(messages)
      let noteCalls = 0
      messages = await controller.maintain(messages, 1600, async prompt => {
        noteCalls += 1
        return infer(`compaction-${round}`, [{ role: 'user', content: prompt }])
      }, async () => { throw new Error('Standard retention probe does not use managed edits.') })
      const after = estimateMessagesTokens(messages)
      rounds.push({ round, before, after, noteCalls })
      if (noteCalls < 1 || after >= before || after > 1600) {
        throw new LiveRetentionFailure(`Live retention round ${round} did not perform a genuine bounded compaction.`)
      }
      await check(`after-compaction-${round}`, messages)
    }
    audit.status = 'passed-before-forget'
    return messages
  } catch (error) {
    audit.status = 'failed'
    audit.error = error instanceof Error ? error.message : String(error)
    throw error
  }
}
