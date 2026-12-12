import type { InvocationUsage, NormalizedFinishReason } from './types.js'

export const SYNTHETIC_PROTOCOL_BANK_SHA256 =
  '4df203d7b7495206eb7d955fcaa0d1e780503c8c86e295f57f50f35aa474a5b0' as const

export type ProviderProtocolCaptureEvent =
  | {
    type: 'tool_fragment'
    sequence: number
    index: number
    idPresent: boolean
    toolName?: string
    argumentsPresent: boolean
    argumentBytes: number
    argumentFragment?: string
    omitted: boolean
  }
  | {
    type: 'terminal'
    sequence: number
    transport: 'stream' | 'nonstream'
    done: boolean
    finishReason?: NormalizedFinishReason
    usage: InvocationUsage
    outcome: 'complete' | 'provider_error' | 'protocol_error' | 'transport_error' | 'incomplete_transport'
    errorCode?: string
    captureComplete: boolean
    omittedEvents: number
  }

/** Local, code-owned diagnostic opt-in. Never accepted from provider/request metadata or sent on the wire. */
export type ProviderProtocolCapture = {
  scope: 'agent-reliability-synthetic-bank-v1'
  bankSha256: string
  /** Only names belonging to the fixed fictional bank may be listed. */
  toolNames: readonly string[]
  onEvent: (event: ProviderProtocolCaptureEvent) => void
}

export const createProviderProtocolCapture = (config: ProviderProtocolCapture | undefined) => {
  const enabled = config?.scope === 'agent-reliability-synthetic-bank-v1'
    && /^[a-f0-9]{64}$/i.test(config.bankSha256)
  const allowed = new Set(enabled ? config.toolNames.slice(0, 64).filter(name => name.length <= 128) : [])
  let sequence = 0
  let capturedBytes = 0
  let omittedEvents = 0
  let complete = true
  let terminal = false
  const emit = (event: ProviderProtocolCaptureEvent): void => {
    if (!enabled) return
    try { config.onEvent(event) } catch { complete = false }
  }

  return {
    fragment(input: {
      index: number; idPresent: boolean; name: string; argumentsPresent: boolean; argument: unknown
    }): void {
      if (!enabled || terminal) return
      if (sequence >= 256) { omittedEvents += 1; complete = false; return }
      const argumentBytes = typeof input.argument === 'string' ? Buffer.byteLength(input.argument, 'utf8') : 0
      const admitted = allowed.has(input.name)
      const omitted = !admitted || typeof input.argument !== 'string' && input.argumentsPresent
        || argumentBytes > 8_192 || capturedBytes + argumentBytes > 65_536
      if (omitted) complete = false
      else capturedBytes += argumentBytes
      emit({ type: 'tool_fragment', sequence: sequence++, index: input.index,
        idPresent: input.idPresent, ...(admitted ? { toolName: input.name } : {}),
        argumentsPresent: input.argumentsPresent, argumentBytes,
        ...(!omitted && typeof input.argument === 'string' ? { argumentFragment: input.argument } : {}), omitted })
    },
    terminal(input: Omit<Extract<ProviderProtocolCaptureEvent, { type: 'terminal' }>,
      'type' | 'sequence' | 'captureComplete' | 'omittedEvents'>): void {
      if (terminal) return
      terminal = true
      emit({ type: 'terminal', sequence: sequence++, ...input, captureComplete: complete, omittedEvents })
    },
  }
}

export type ProviderProtocolRecorder = ReturnType<typeof createProviderProtocolCapture>
