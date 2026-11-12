import type { ProviderToolCall } from '@nessie/runtime'
import { createToolExecutionRecorder, type RecordedToolResult } from './loop-resume.js'
import type { ExecutedToolResult } from './tool-batch.js'
import { summarizeToolInput } from './tool-util.js'

/** Handler-established facts: tool text and model claims cannot set these. */
export type KnowledgeDiscovery =
  | { kind: 'search'; matches: number }
  | { kind: 'read' }
  | { kind: 'write' }
  | { kind: 'deferred' }

export type DiscoveryVerdict = {
  decision: 'continue' | 'redirect' | 'stop'
  reason: string
  nextStep?: string
}
export type DiscoveryReviewEvidence = {
  emptySearches: number
  discoveryCalls: number
  recent: Array<{ tool: string; input: string; result: string }>
  proposed: Array<{ tool: string; arguments: Record<string, unknown> }>
}
export type DiscoveryContinuationState = {
  ignoredThrough?: string
  anchor?: string
  lastWrite?: string
  reviews: number
  allowedThrough: number
  stopped?: string
  /** Saved before dispatch so a resumed batch reuses its judgement. */
  pending?: { ids: string[]; refused?: string }
}
export const DISCOVERY_SAFETY_CEILING = 24
const REVIEW_ALLOWANCE = 4
const MAX_REVIEWS = 4
const broad = (name: string): boolean => name === 'kb_search' || name === 'kb_list'

/** Discovery refusals and dispatched tools share one operation-identity recorder. */
export const recordDiscoveredToolExecutions = (
  input: Parameters<typeof createToolExecutionRecorder>[0],
  discovery: Pick<ReturnType<typeof createDiscoveryContinuation>, 'deferred'>,
) => {
  const { executeTool, prepareTool } = input
  return createToolExecutionRecorder({ ...input,
    executeTool: (name, args, id, signal) =>
      Promise.resolve(discovery.deferred(name, args, id) ?? executeTool(name, args, id, signal)),
    ...(prepareTool ? { prepareTool: async (name, args, id) => {
      const deferred = discovery.deferred(name, args, id)
      return deferred ? { kind: 'execute' as const, execute: async () => deferred } : prepareTool(name, args, id)
    } } : {}),
  })
}

export const createDiscoveryContinuation = (
  restored?: DiscoveryContinuationState,
  normalize: (name: string) => string = name => name,
) => {
  let state: DiscoveryContinuationState = structuredClone(restored ?? { reviews: 0, allowedThrough: 0 })
  const reset = (records: Record<string, RecordedToolResult>): void => {
    state = { ignoredThrough: Object.keys(records).at(-1), reviews: 0, allowedThrough: 0 }
  }
  const assess = async (
    calls: ProviderToolCall[],
    records: Record<string, RecordedToolResult>,
    review: (evidence: DiscoveryReviewEvidence) => Promise<DiscoveryVerdict | null>,
  ): Promise<void> => {
    const ids = calls.map(call => call.toolCallId)
    if (state.pending?.ids.join('\0') === ids.join('\0')) return
    state.pending = { ids }
    let entries = Object.entries(records)
    if (state.ignoredThrough) {
      const index = entries.findIndex(([id]) => id === state.ignoredThrough)
      if (index >= 0) entries = entries.slice(index + 1)
    }
    let anchor: string | undefined
    let lastWrite: string | undefined
    let misses = 0
    let count = 0
    for (const [id, result] of entries) {
      const fact = result.knowledgeDiscovery
      if (normalize(result.toolName) === 'kb_document_compose') lastWrite = id
      if (result.success && (fact?.kind === 'read' || fact?.kind === 'write' || fact?.kind === 'search' && fact.matches > 0)) {
        anchor = id
        misses = 0
        count = 0
      } else if (fact?.kind !== 'deferred') {
        if (result.success && fact?.kind === 'search' && fact.matches === 0) misses += 1
        if (misses > 0 && broad(normalize(result.toolName))) count += 1
      }
    }
    if (anchor !== state.anchor) {
      state = { ignoredThrough: state.ignoredThrough, anchor, reviews: 0, allowedThrough: 0, pending: { ids } }
    }
    if (lastWrite !== state.lastWrite) {
      // An attempted write changes the recovery question, even if its outcome
      // is uncertain. Keep the discovery count/review allowance, but reconsider
      // a cached stop against the new evidence instead of blocking read-back.
      state.lastWrite = lastWrite
      delete state.stopped
      state.allowedThrough = 0
    }
    const proposed = calls.filter(call => !records[call.toolCallId] && broad(normalize(call.toolName)))
    if (!proposed.length || !misses) return
    if (state.stopped) { state.pending!.refused = state.stopped; return }
    if (count + proposed.length > DISCOVERY_SAFETY_CEILING) {
      state.pending!.refused = 'The safety ceiling for discovery without a document lead was reached. '
        + 'Use an exact reference or explain the searched scopes and ask for a location. '
        + 'Exact reads and other authorised work remain available.'
      return
    }
    // Ordinary lookup has no extra call. Review needs two misses, or
    // prolonged listing after one miss. Limit reviewer overhead as well.
    if ((misses < 2 && count < 4) || count < state.allowedThrough || state.reviews >= MAX_REVIEWS) return
    const verdict = await review({
      emptySearches: misses, discoveryCalls: count,
      recent: entries.slice(-10).map(([, result]) => ({
        tool: normalize(result.toolName), input: result.inputSummary.slice(0, 300),
        result: result.output.slice(0, 700),
      })),
      proposed: proposed.map(call => ({ tool: normalize(call.toolName), arguments: call.arguments })),
    })
    state.reviews += 1
    state.allowedThrough = count + REVIEW_ALLOWANCE
    if (!verdict || verdict.decision === 'continue') return
    const reason = 'Not executed: the discovery review rejected this proposed search/list batch. '
      + verdict.reason + (verdict.nextStep ? ' Suggested next step: ' + verdict.nextStep : '')
      + ' Exact reads and other authorised work remain available. A search miss is not proof of global absence.'
    state.pending!.refused = reason
    if (verdict.decision === 'stop') state.stopped = reason
    else state.allowedThrough = count
  }
  return {
    assess, reset,
    snapshot: (): DiscoveryContinuationState => structuredClone(state),
    deferred: (name: string, args: Record<string, unknown>, id: string): ExecutedToolResult | null =>
      broad(normalize(name)) && state.pending?.ids.includes(id) && state.pending.refused
        ? { inputSummary: summarizeToolInput(args), output: state.pending.refused,
          success: false, correctable: true, knowledgeDiscovery: { kind: 'deferred' }, toolName: name }
        : null,
  }
}
