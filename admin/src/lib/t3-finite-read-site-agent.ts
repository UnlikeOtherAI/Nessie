import * as Schema from 'effect/Schema'
import { ApiClientError } from '@nessie/client-core'
import {
  executorT3ToolOperations, executorT3ToolInputSchema, decodeExecutorT3ToolInput, executorT3RpcInputPolicy,
} from '@nessie/schemas/t3-session'
import {
  T3FiniteReadMethodSchema, T3FiniteReadBodySchema, T3FiniteReadResultSchema, type T3FiniteReadBody,
} from '@nessie/schemas/t3-session/finite-read'
import { validateSiteAgentCapabilityInput, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import type { T3FiniteReadTransport } from '../facades/executors/t3-session/finite-read'

type Page = Readonly<{
  executorId: string
  environmentId: string
  /** Actual original-host lifetime, retired on route/source/account/closure. Not a bootstrap signal. */
  signal: AbortSignal
}>
class Refusal extends Error { constructor(readonly reason: string) { super(reason) } }
const refuse = (reason: string): never => { throw new Refusal(reason) }
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** Consumer definitions only. The owning detail must supply its actual live scope before registration.
 * No readiness or authority is inferred from IDs, bootstrap material or this static method inventory.
 */
export const createT3FiniteReadSiteAgentCapabilities = (
  transport: T3FiniteReadTransport, page: Page,
): SiteAgentCapabilityDefinition[] => {
  const { executorId, environmentId, signal: hostSignal } = page
  return executorT3ToolOperations()
  .filter(operation => operation.kind === 'finite' && operation.receipt === 'none'
    && T3FiniteReadMethodSchema.safeParse(operation.method).success)
  .map(operation => {
    const originalSchema = executorT3ToolInputSchema(operation)
    // The original input codec stays intact. This doorway carries no command receipt ID.
    const inputSchema = { ...originalSchema, allOf: [
      ...(Array.isArray(originalSchema.allOf) ? originalSchema.allOf : []),
      { not: { required: ['commandId'] } },
    ] }
    return {
      name: operation.name,
      description: `Read T3 ${operation.method} through the current computer/environment's canonical finite handler. `
        + 'Use original identifiers and input. Every target requires current server admission. '
        + 'No commandId or mutation is accepted. Retry is a fresh read, never command replay. '
        + 'Oversized results are unavailable; no history, group or original ID is silently truncated.',
      inputSchema,
      annotations: { ...operation.annotations, consequentialHint: false, untrustedContentHint: true },
      execute: async (raw, { signal: caller }) => {
        const signal = AbortSignal.any([hostSignal, caller])
        const current = () => { if (signal.aborted) refuse('page_retired') }
        try {
          current()
          if (bytes(raw) > 16_000 || !validateSiteAgentCapabilityInput(inputSchema, raw)) refuse('invalid_arguments')
          const decoded = decodeExecutorT3ToolInput(operation, raw)
          // The shared decoded-input policy is the only receipt/admission classifier.
          if (executorT3RpcInputPolicy(decoded).receipt !== 'none' || decoded.commandId !== undefined) {
            refuse('operation_unavailable')
          }
          if (decoded.executorId !== executorId || decoded.environmentId !== environmentId) {
            refuse('page_target_changed')
          }
          const { method, ...originalInput } = decoded
          // Decode/encode with the same original codec. Never serialize decoded Effect values as wire JSON.
          const encoded = Schema.encodeSync(Schema.toCodecJson(operation.inputCodec))(originalInput) as {
            environmentId: string; input: unknown
          }
          // Method membership and its original codec above restore this heterogeneous union correlation.
          const body = T3FiniteReadBodySchema.parse({ environmentId: encoded.environmentId,
            method, input: encoded.input }) as T3FiniteReadBody
          current()
          const result = T3FiniteReadResultSchema.parse(await transport.read(body, { signal }))
          current()
          const value = { status: result.isError ? 'unavailable' : 'observed', source: 't3',
            operation: operation.method, kind: 'finite', retry: 'read_again', result }
          if (bytes(value) > 24_000) refuse('result_exceeds_page_limit')
          return value
        } catch (error) {
          return { status: 'unavailable', source: 't3', operation: operation.method, retry: 'read_again',
            reason: signal.aborted ? 'page_retired' : error instanceof Refusal ? error.reason
              : error instanceof ApiClientError && [401, 403].includes(error.status) ? 'read_denied'
                : 'finite_read_unavailable' }
        }
      },
    }
  })
}
