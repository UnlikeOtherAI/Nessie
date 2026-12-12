import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ModelConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { attributionFromActorContext, isLedgerEndpoint, safeFetch, type LedgerIdentityService,
  type PinnedFetch, type ResolveHost } from '@nessie/runtime'
import { ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'
import type { ToolGroupUsageEvidenceReader } from './tool-group-usage-reconciliation.js'

const contract = 'ledger-operational-invocation-receipts-v1'
const id = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const receipt = z.object({ id, supersedesReceiptId: id.nullable(),
  service: z.string().max(256), model: z.string().max(256),
  billingStatus: z.string().max(64), costProvenance: z.string().max(64), inputTokens: count,
  cachedInputTokens: count, outputTokens: count,
  rawActualCost: z.string().regex(/^(?:0|[1-9][0-9]{0,37})(?:\.[0-9]{1,18})?$/).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable() }).strict()
const dispatch = z.object({ dispatchId: id, service: z.string().max(256), model: z.string().max(256),
  endpoint: z.string().max(256), dispatchStatus: z.string().max(64), callerBodySha256: digest.nullable(),
  requestFingerprint: z.string().max(512), providerRequestId: z.string().max(200).nullable(),
  providerResponseId: z.string().max(200).nullable(), originalReceiptId: id.nullable(),
  correctionChainComplete: z.boolean(), noProviderDispatch: z.boolean(), receipts: z.array(receipt).max(32),
  complete: z.boolean() }).strict()
const responseSchema = z.object({ contract: z.literal(contract), requestId: id, scopeDigest: digest,
  bodyHashAlgorithm: z.literal('json_stringify_utf8_sha256'), complete: z.boolean(),
  dispatches: z.array(dispatch).min(1).max(32), evidenceSha256: digest,
  observedAt: z.string().datetime() }).strict()

const unavailable = () => new ToolGroupEvaluationError('EVALUATION_RECEIPT_READER_UNAVAILABLE',
  'Authoritative operational receipts could not be read.', 503)

const boundedJson = async (response: Response): Promise<unknown> => {
  if (!response.body) throw unavailable()
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > 1_048_576) { await reader.cancel(); throw unavailable() }
      chunks.push(next.value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } finally { reader.releaseLock() }
}

/** Existing execution credential and fresh original requester authority; no financial reader role. */
export const createToolGroupLedgerReceiptReader = (input: {
  config: ModelConfig; ledgerIdentity: LedgerIdentityService | null; actor: AuthorizedActionContext
  fetchImpl?: PinnedFetch; resolveHost?: ResolveHost
  sourceDomain?: string
}): ToolGroupUsageEvidenceReader | null => {
  const sourceDomain = input.sourceDomain ?? process.env.UOA_DOMAIN?.trim()
  if (!input.config.apiKey || !input.ledgerIdentity || !isLedgerEndpoint(input.config.baseUrl)
    || !sourceDomain || !/^[A-Za-z0-9.-]+(?::[0-9]+)?$/.test(sourceDomain)) return null
  const modelUrl = new URL(input.config.baseUrl!)
  if (modelUrl.username || modelUrl.password || modelUrl.protocol !== 'https:') return null
  return { source: 'ledger_operational_receipt_v1', read: async target => {
    const identity = input.actor.actionContext.uoaIdentity
    if (!identity || target.organizationId !== input.actor.tenant.organizationId
      || target.teamId !== input.actor.tenant.teamId || target.createdByUserId !== input.actor.actor.actorId) {
      throw new ToolGroupEvaluationError('EVALUATION_RECEIPT_SCOPE_MISMATCH',
        'The saved receipt is outside your selected team.', 403)
    }
    const attribution = { ...attributionFromActorContext(input.actor, { systemComponent: 'tool-group-evaluation' }),
      requestId: target.requestId, correlationId: input.actor.actionContext.requestId }
    const headers = await input.ledgerIdentity!.requestHeaders(attribution, { requireUoaIdentity: true })
    const url = new URL(`/v1/operations/invocations/${encodeURIComponent(target.requestId)}/receipts`, modelUrl.origin)
    let response: Response
    try {
      response = await safeFetch(url.toString(), { method: 'GET', headers: {
        ...headers, Authorization: `Bearer ${input.config.apiKey}`,
        Accept: 'application/json', 'Cache-Control': 'no-store',
      }, signal: AbortSignal.timeout(10_000) }, {
        fetchImpl: input.fetchImpl, resolveHost: input.resolveHost, maxRedirects: 0,
      })
    } catch { throw unavailable() }
    if (response.status === 404) { await response.body?.cancel(); return { evidence: null, observedAt: new Date() } }
    if (!response.ok) { await response.body?.cancel(); throw unavailable() }
    let value: z.infer<typeof responseSchema>
    try {
      const raw = await boundedJson(response)
      value = responseSchema.parse(raw)
      const { evidenceSha256 } = raw as Record<string, unknown>
      const facts = Object.fromEntries(Object.entries(raw as Record<string, unknown>)
        .filter(([key]) => key !== 'evidenceSha256' && key !== 'observedAt'))
      if (createHash('sha256').update(JSON.stringify(facts)).digest('hex') !== evidenceSha256) throw unavailable()
    } catch { throw unavailable() }
    const expectedScope = createHash('sha256').update(JSON.stringify([
      contract, 'nessie', sourceDomain, target.requestId,
      identity.organizationId, identity.teamId, identity.subject, target.organizationId, target.teamId,
      target.createdByUserId,
    ])).digest('hex')
    if (value.requestId !== target.requestId || value.scopeDigest !== expectedScope
      || new Set(value.dispatches.map(item => item.dispatchId)).size !== value.dispatches.length) throw unavailable()
    return { observedAt: new Date(value.observedAt), evidence: value.dispatches.map(item => ({
      ...item, requestId: value.requestId, organizationId: target.organizationId,
      teamId: target.teamId, createdByUserId: target.createdByUserId,
      invocationComplete: value.complete, dispatchComplete: item.complete,
    })) }
  } }
}
