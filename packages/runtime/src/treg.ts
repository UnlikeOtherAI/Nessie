import { createHash } from 'node:crypto'

import { z } from 'zod'
import { providerHttpError } from './inference/connectors/connector-invocations.js'
import { completeLedgerAttribution } from './ledger-attribution.js'
import type { LedgerIdentityService } from './ledger-identity.js'
import type { LedgerAttribution } from './ledger.js'
import { pinnedFetch } from './url-safety.js'

export { RESEARCH_SEARCH, ResearchSearch } from './builtin-treg.js'

const selected = z.object({
  operation: z.string().max(180).regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  ceilingMicro: z.number().int().min(0).max(999_999_999),
})
export const ResearchCall = selected.extend({
  parameters: z.record(z.unknown()),
  reason: z.string().trim().min(1).max(240),
}).strict()
export type ResearchCall = z.infer<typeof ResearchCall>
export const ResearchMatches = z.object({
  tools: z.array(selected.omit({ operation: true }).extend({
    id: selected.shape.operation,
    summary: z.string().min(1).max(360),
    inputSchema: z.object({
      type: z.literal('object'), properties: z.record(z.unknown()), required: z.array(z.string()),
      additionalProperties: z.literal(false),
    }),
  })).max(5),
  nextOffset: z.number().int().min(0).max(99).nullable(),
})
export type ResearchMatch = z.infer<typeof ResearchMatches>['tools'][number]

// UOA rates the actual receipt. This is only the maximum a person approves.
export const researchMicrocredits = (ceilingMicro: number) => ceilingMicro * 1300
export const researchCredits = (ceilingMicro: number) => researchMicrocredits(ceilingMicro) / 1_000_000

export const tregSessionKey = (sessionId?: string | null): string | null =>
  sessionId ? createHash('sha256').update('treg/session/' + sessionId).digest('hex') : null

/** Public tools only. No OAuth credentials can enter this path. */
export const runTregLookup = async (
  request: { action: 'search'; query: string; offset?: number } | ResearchCall,
  options: {
  attribution: LedgerAttribution
  ledgerIdentity: LedgerIdentityService | null
  toolCallId: string | null
  env?: NodeJS.ProcessEnv
  transport?: typeof pinnedFetch
  signal?: AbortSignal
}): Promise<unknown> => {
  const search = 'action' in request
  const body = search ? { action: 'search', query: request.query, offset: request.offset } : {
    operation: request.operation, revision: request.revision, parameters: request.parameters,
    approvedMicrocredits: String(researchMicrocredits(request.ceilingMicro)),
  }
  const env = options.env ?? process.env
  const token = env.LEDGER_PROXY_TOKEN?.trim()
  const base = env.LEDGER_PUBLIC_URL?.trim()
  if (!token || !base || !options.ledgerIdentity || !options.toolCallId?.trim()) {
    throw new Error('A paid lookup requires a configured Ledger identity and a signed tool call.')
  }
  const endpoint = new URL('/v1/treg/lookup', base)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('A paid lookup requires an HTTPS Ledger endpoint.')
  }
  const attribution = completeLedgerAttribution(options.attribution)
  const key = createHash('sha256').update(JSON.stringify([
    search ? 'search' : request.operation, attribution.organizationId, attribution.teamId, attribution.userId,
    attribution.agentId, attribution.runId, options.toolCallId,
  ])).digest('hex')
  const signed = new Headers(await options.ledgerIdentity.requestHeaders(
    { ...attribution, toolCallId: key }, { toolCallId: key, requireUoaIdentity: true },
  ))
  const context = signed.get('x-nessie-context')
  const delegation = signed.get('x-uoa-delegation')
  if (!context || !delegation) throw new Error('A paid lookup requires signed Nessie and UOA identities.')
  const response = await (options.transport ?? pinnedFetch)(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      'X-Nessie-Context': context,
      'X-UOA-Delegation': delegation,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(210_000), ...(options.signal ? [options.signal] : [])]),
  })
  if (!response.ok) {
    if (response.status === 402) {
      throw await providerHttpError({ ledgerRouted: true, operation: 'lookup', provider: 'treg', response })
    }
    await response.body?.cancel()
    throw new Error(response.status === 409
      ? 'This lookup was already submitted. Do not repeat it.'
      : response.status === 412
        ? 'The tool or its price changed. Search again. No lookup was sent.'
        : `Ledger could not complete the lookup (HTTP ${response.status}). Do not retry automatically.`)
  }
  const result: unknown = await response.json()
  if (!result || typeof result !== 'object' || !('output' in result)) {
    throw new Error('Ledger returned an invalid lookup result.')
  }
  return result.output
}
