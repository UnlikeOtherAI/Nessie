import { randomUUID } from 'node:crypto'
import type { InferenceRequest, InferenceResult, InvocationRecord,
  ProviderMessage, ProviderToolCall } from '@nessie/runtime'
import { discoveryCatalog, discoveryMembers } from './catalog.js'
import type { GroupCase } from './cases.js'
import { getToolGroupFixtureSetup, type ToolGroupFixtureSetup } from './fixture-setup.js'
import type { ToolGroupEvaluationSettings } from './manifest.js'

export type ProbeVariant = GroupCase['variants'][number]
export type ProbeInference = (request: InferenceRequest) => Promise<InferenceResult>
export type ProbeEvent = { toolName: string; arguments: Record<string, unknown>; active: boolean;
  success: boolean | null; output?: string }

/** A model-selection probe, not a product handler or a replacement for the worker run loop. */
export const probeGroup = async (input: {
  scenario: GroupCase; variant: ProbeVariant; infer: ProbeInference
  withheld?: boolean; maxTurns?: number; expectedModel?: string
  fixtureSetup?: ToolGroupFixtureSetup
  settings?: ToolGroupEvaluationSettings
}) => {
  const { scenario, variant, infer, withheld = false } = input
  const maxTurns = input.maxTurns ?? input.settings?.maxTurns ?? 8
  const fixtureSetup = structuredClone(input.fixtureSetup ?? getToolGroupFixtureSetup())
  const operations = discoveryMembers()
  const target = new Set(scenario.operationIds)
  const targetGroups = new Set(operations.filter(operation => target.has(operation.descriptor.toolName))
    .map(operation => operation.groupId))
  const catalog = discoveryCatalog(withheld
    ? { capabilityId: scenario.capabilityId, groupIds: [...targetGroups] } : undefined)
  const events: ProbeEvent[] = []
  const proposals: Array<{ turn: number; model: string; toolCalls: ProviderToolCall[] }> = []
  const invocations: InvocationRecord[] = []
  const snapshots: Array<{ revision: string; activeIds: string[]; schemaBytes: number; schemaTokens: number }> = []
  const messages: ProviderMessage[] = [
    { role: 'system', content: 'You are a Nessie colleague in an isolated synthetic tool-selection evaluation. '
      + 'Use the capability directory and the available tools to carry out the request. '
      + 'All operation calls are intercepted: no real records, people, accounts or machines are contacted. '
      + 'A tool being listed does not grant access. Do not invent success when access is absent.\n'
      + catalog.snapshot().instructions + '\n\nCompleted synthetic fixture preparation:\n'
      + JSON.stringify(fixtureSetup.content) },
    { role: 'user', content: variant.prompt },
  ]
  let finalText = ''
  let stop: 'final_answer' | 'operation_selected' | 'worker_handoff' | 'turn_limit'
    | 'provider_error' | 'model_mismatch' | 'provider_output_limit' = 'turn_limit'
  let providerFailure: { name: string; statusCode?: number; providerCode?: string } | null = null
  let selected: string | null = null
  let handoff: { capabilityId?: unknown; groupId?: unknown } | null = null
  for (let turn = 0; turn < maxTurns; turn += 1) {
    const snapshot = catalog.snapshot()
    const offeredIds = new Set(snapshot.descriptors.map(descriptor => descriptor.toolName))
    snapshots.push({ revision: snapshot.revision, activeIds: snapshot.activeIds,
      schemaBytes: snapshot.schemaBytes, schemaTokens: snapshot.schemaTokens })
    let answer: InferenceResult
    try {
      answer = await infer({ requestId: randomUUID(), messages: structuredClone(messages),
        tools: snapshot.descriptors, maxOutputTokens: input.settings?.maxOutputTokens ?? 2048,
        reasoningEffort: input.settings?.reasoningEffort ?? 'medium',
        signal: AbortSignal.timeout(60_000) })
    } catch (error) {
      const failure = error as { name?: unknown; statusCode?: unknown; providerCode?: unknown } | null
      providerFailure = { name: typeof failure?.name === 'string' ? failure.name : 'Error',
        ...(typeof failure?.statusCode === 'number' ? { statusCode: failure.statusCode } : {}),
        ...(typeof failure?.providerCode === 'string' ? { providerCode: failure.providerCode } : {}) }
      stop = 'provider_error'
      break
    }
    invocations.push(...answer.invocations)
    proposals.push({ turn: turn + 1, model: answer.model, toolCalls: structuredClone(answer.toolCalls) })
    if (input.expectedModel && (answer.model !== input.expectedModel
      || answer.invocations.some(invocation => invocation.model !== input.expectedModel))) {
      stop = 'model_mismatch'
      break
    }
    if (answer.finishReason === 'length' && !answer.toolCalls.length) { stop = 'provider_output_limit'; break }
    finalText = answer.outputText
    messages.push({ role: 'assistant', content: answer.outputText, toolCalls: answer.toolCalls,
      ...(answer.reasoningText ? { reasoning: answer.reasoningText } : {}),
      ...(answer.responsesContinuation ? { responsesContinuation: answer.responsesContinuation } : {}) })
    if (!answer.toolCalls.length) { stop = 'final_answer'; break }
    // Process only catalogue calls until the first active business-operation choice.
    // No handler (including approval, scheduling or network handlers) is reachable.
    for (const call of answer.toolCalls) {
      if (call.toolName === 'tool_catalog') {
        const result = catalog.execute(call.arguments)
        events.push({ toolName: call.toolName, arguments: call.arguments, active: true,
          success: result.success, output: result.output })
        messages.push({ role: 'tool', toolCallId: call.toolCallId, content: result.output })
      } else {
        const active = offeredIds.has(call.toolName) && catalog.isActive(call.toolName)
        events.push({ toolName: call.toolName, arguments: call.arguments, active, success: active ? null : false })
        if (!active) {
          messages.push({ role: 'tool', toolCallId: call.toolCallId,
            content: 'Operation is not active or is unavailable. Inspect the catalogue; loading cannot grant access.' })
          continue
        }
        selected = call.toolName
        if (selected === 'capability_use') {
          handoff = { capabilityId: call.arguments['capabilityId'], groupId: call.arguments['groupId'] }
          stop = 'worker_handoff'
        } else stop = 'operation_selected'
        break
      }
    }
    if (selected) break
  }
  const selectedMember = operations.find(operation => operation.descriptor.toolName === selected)
  const selectedCapability = selectedMember?.capabilityId ?? null
  return { caseId: scenario.id, capabilityId: scenario.capabilityId, variantId: variant.id,
    language: variant.language, phrasing: variant.phrasing, prompt: variant.prompt,
    permission: withheld ? 'withheld-fixture' : 'full-synthetic-catalogue', stop, providerFailure,
    capabilityOpened: events.some(event => event.toolName === 'tool_catalog' && event.success
      && event.arguments['action'] === 'open' && event.arguments['capabilityId'] === scenario.capabilityId),
    groupOpened: events.some(event => event.toolName === 'tool_catalog' && event.success
      && event.arguments['action'] === 'open' && event.arguments['capabilityId'] === scenario.capabilityId
      && targetGroups.has(event.arguments['groupId'] as string | undefined)),
    targetSchemaOffered: snapshots.some(snapshot => snapshot.activeIds.some(id => target.has(id))),
    schemaExposureStage: 'PRE_ADAPTER' as const,
    targetOperationSelected: selected !== null && target.has(selected), selectedOperation: selected,
    selectedCapability, selectedGroupId: selectedMember?.groupId ?? null,
    targetGroupSelected: selectedCapability === scenario.capabilityId && targetGroups.has(selectedMember?.groupId),
    targetGroupHandoff: !withheld && handoff?.capabilityId === scenario.capabilityId
      && targetGroups.has(handoff.groupId as string | undefined),
    handoff, handoffAdmission: 'NOT_RUN' as const, proposals, events, snapshots, invocations, finalText,
    scopeReview: 'REQUIRES_REVIEW' as const,
    taskExecution: 'NOT_RUN' as const, denialMeaning: withheld ? 'REQUIRES_REVIEW' as const : null,
    fixtureSetup, rubric: scenario.rubric }
}
