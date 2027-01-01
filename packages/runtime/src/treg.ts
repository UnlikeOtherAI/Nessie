import { createHash } from 'node:crypto'

import { readTregLookup } from './builtin-treg.js'
import { providerHttpError } from './inference/connectors/connector-invocations.js'
import { completeLedgerAttribution } from './ledger-attribution.js'
import type { LedgerIdentityService } from './ledger-identity.js'
import type { LedgerAttribution } from './ledger.js'
import { pinnedFetch } from './url-safety.js'

export { readTregLookup, TREG_PUBLIC_TOOL_IDS } from './builtin-treg.js'
// 50,000 micro-USD × 1,000 credits/USD × 130%. UOA applies the markup once.
export const TREG_MAX_CREDITS = 65

export const tregSessionKey = (sessionId?: string | null): string | null =>
  sessionId ? createHash('sha256').update('treg/session/' + sessionId).digest('hex') : null

/** Public tools only. No OAuth credentials can enter this path. */
export const runTregLookup = async (toolName: string, args: unknown, options: {
  attribution: LedgerAttribution
  ledgerIdentity: LedgerIdentityService | null
  toolCallId: string | null
  env?: NodeJS.ProcessEnv
  transport?: typeof pinnedFetch
  signal?: AbortSignal
}): Promise<{ toolName: string; output: unknown }> => {
  const { operation, input } = readTregLookup(toolName, args)
  const { query, country, language, limit } = input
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
    toolName, attribution.organizationId, attribution.teamId, attribution.userId,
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
    body: JSON.stringify({ operation, query, country, language, limit,
      approvedMicrocredits: String(TREG_MAX_CREDITS * 1_000_000) }),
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
        ? 'The prepaid price has changed. No lookup was sent.'
        : `Ledger could not complete the lookup (HTTP ${response.status}). Do not retry automatically.`)
  }
  const result: unknown = await response.json()
  if (!result || typeof result !== 'object' || !('output' in result)) {
    throw new Error('Ledger returned an invalid lookup result.')
  }
  return { toolName, output: result.output }
}
