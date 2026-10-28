import { createHash } from 'node:crypto'
import type { InvocationRecord } from '@nessie/runtime'
import { CASES } from './cases.js'
import { probeGroup, type ProbeInference } from './probe.js'
import { TOOL_GROUP_EVALUATION_SETTINGS, validateToolGroupTrialSelector,
  type ToolGroupTrialSelector } from './manifest.js'

export type ToolGroupInvocationReceipt = Omit<InvocationRecord, 'metadata'>
export type ToolGroupProviderFailure = { name: string; statusCode?: number; providerCode?: string }
export type ToolGroupInferenceEvent = {
  type: 'inference_started'; executionId: string; trialId: string; turn: number; requestId: string
} | {
  type: 'inference_finished'; executionId: string; trialId: string; turn: number; requestId: string
  receipts: ToolGroupInvocationReceipt[]; failure: ToolGroupProviderFailure | null
}
export type ToolGroupTrialResult = Omit<Awaited<ReturnType<typeof probeGroup>>, 'invocations'> & {
  selector: ToolGroupTrialSelector
  executionId: string
  configuredService: string
  configuredModel: string
  caseBankHash: string
  catalogueHash: string
  requestedSettings: typeof TOOL_GROUP_EVALUATION_SETTINGS
  invocations: ToolGroupInvocationReceipt[]
  fullWorkerLoop: 'NOT_RUN'
  realHandlerExecution: 'NOT_RUN'
  providerWireExposure: 'NOT_CAPTURED'
}

const receipt = (invocation: InvocationRecord): ToolGroupInvocationReceipt => ({
  invocationId: invocation.invocationId, requestId: invocation.requestId,
  ...(invocation.correlationId ? { correlationId: invocation.correlationId } : {}),
  provider: invocation.provider, model: invocation.model, operationType: invocation.operationType,
  usage: invocation.usage, latencyMs: invocation.latencyMs,
  ...(invocation.finishReason ? { finishReason: invocation.finishReason } : {}),
  ...(invocation.providerReportedCost ? { providerReportedCost: invocation.providerReportedCost } : {}),
})
const failure = (error: unknown): ToolGroupProviderFailure => {
  const value = error as { name?: unknown; statusCode?: unknown; providerCode?: unknown } | null
  return { name: typeof value?.name === 'string' ? value.name : 'Error',
    ...(typeof value?.statusCode === 'number' ? { statusCode: value.statusCode } : {}),
    ...(typeof value?.providerCode === 'string' ? { providerCode: value.providerCode } : {}) }
}
const failedReceipt = (error: unknown): ToolGroupInvocationReceipt[] => {
  const value = (error as { invocation?: InvocationRecord } | null)?.invocation
  return value?.invocationId && value.requestId && value.usage ? [receipt(value)] : []
}

/**
 * The authenticated caller must claim this selector durably before entering.
 * recordEvent must persist before resolving; any journal failure fences further inference.
 * The injected inference function supplies fresh authority, billing, usage and no-retry transport.
 */
export const evaluateToolGroupTrial = async (input: {
  selector: ToolGroupTrialSelector
  executionId: string
  infer: ProbeInference
  recordEvent: (event: ToolGroupInferenceEvent) => Promise<void>
}): Promise<ToolGroupTrialResult> => {
  const trial = validateToolGroupTrialSelector(input.selector)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.executionId)) {
    throw new Error('A server-owned persisted execution UUID is required.')
  }
  if (typeof input.infer !== 'function' || typeof input.recordEvent !== 'function') {
    throw new Error('An authorized inference adapter and durable event journal are required.')
  }
  const scenario = CASES.find(row => row.id === trial.caseId)!
  const variant = scenario.variants.find(row => row.id === trial.variantId)!
  let turn = 0
  let journalFailed = false
  let journalFailure: unknown
  const failedInvocations: ToolGroupInvocationReceipt[] = []
  const write = async (event: ToolGroupInferenceEvent) => {
    try { await input.recordEvent(event) } catch (error) {
      journalFailed = true
      journalFailure = error
      throw error
    }
  }
  const result = await probeGroup({ scenario, variant, expectedModel: trial.profile.modelName,
    maxTurns: TOOL_GROUP_EVALUATION_SETTINGS.maxTurns, infer: async request => {
      turn += 1
      const namespace = `${input.executionId}:${trial.trialId}:${turn}`
      const requestId = `tool-group-${createHash('sha256').update(namespace).digest('hex')}`
      const event = { executionId: input.executionId, trialId: trial.trialId, turn, requestId }
      await write({ ...event, type: 'inference_started' })
      let answer
      try { answer = await input.infer({ ...request, requestId }) } catch (error) {
        const receipts = failedReceipt(error)
        failedInvocations.push(...receipts)
        await write({ ...event, type: 'inference_finished', receipts, failure: failure(error) })
        throw error
      }
      await write({ ...event, type: 'inference_finished', receipts: answer.invocations.map(receipt), failure: null })
      return answer
    } })
  if (journalFailed) throw journalFailure
  return { ...result, selector: { ...input.selector }, executionId: input.executionId,
    configuredService: trial.profile.serviceId,
    configuredModel: trial.profile.modelName, caseBankHash: trial.caseBankHash, catalogueHash: trial.catalogueHash,
    requestedSettings: TOOL_GROUP_EVALUATION_SETTINGS,
    invocations: [...result.invocations.map(receipt), ...failedInvocations],
    fullWorkerLoop: 'NOT_RUN', realHandlerExecution: 'NOT_RUN', providerWireExposure: 'NOT_CAPTURED' }
}
