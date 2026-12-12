import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { LedgerAttribution, PinnedFetch } from '@nessie/runtime'
import { createToolGroupLedgerReceiptReader } from '../src/services/tool-group-ledger-receipt-reader.js'
import { classifyToolGroupUsageEvidenceSet, type ToolGroupUsageTarget } from '../src/services/tool-group-usage-evidence.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

const contract = 'ledger-operational-invocation-receipts-v1', sourceDomain = 'api.nessie.works'
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fixture = () => {
  const f = evaluationFixture(), calls: string[] = [], signed: LedgerAttribution[] = []
  const target: ToolGroupUsageTarget = { legacyTrialId: 'legacy-row',
    organizationId: f.actor.tenant.organizationId, teamId: f.actor.tenant.teamId!,
    createdByUserId: f.actor.actor.actorId, invocationId: 'invocation', usageEventId: 'usage-event',
    requestId: 'tool-group-exact', outerRequestId: 'outer-request', service: 'alibaba', model: 'qwen3.8-27b' }
  const identity = f.actor.actionContext.uoaIdentity!
  const payload = () => {
    const facts = { contract, requestId: target.requestId,
      scopeDigest: hash([contract, 'nessie', sourceDomain, target.requestId, identity.organizationId,
        identity.teamId, identity.subject, target.organizationId, target.teamId, target.createdByUserId]),
      bodyHashAlgorithm: 'json_stringify_utf8_sha256', complete: true, dispatches: [{
        dispatchId: 'pd_exact', service: target.service, model: target.model, endpoint: 'chat/completions',
        dispatchStatus: 'metered', callerBodySha256: 'a'.repeat(64), requestFingerprint: 'b'.repeat(64),
        providerRequestId: 'request-exact', providerResponseId: 'response-exact', originalReceiptId: 'le_pd_exact',
        correctionChainComplete: true, noProviderDispatch: false, receipts: [{ id: 'le_pd_exact',
          supersedesReceiptId: null, service: target.service, model: target.model, billingStatus: 'metered',
          costProvenance: 'provider_actual', inputTokens: 10, cachedInputTokens: 2, outputTokens: 4,
          rawActualCost: '0.000000000000000123' as string | null, currency: 'USD' }], complete: true,
      }] }
    return { ...facts, evidenceSha256: hash(facts), observedAt: new Date().toISOString() }
  }
  const reader = (fetchImpl: PinnedFetch) => createToolGroupLedgerReceiptReader({
    config: f.deps.config, actor: f.actor, sourceDomain, resolveHost: async () => ['1.1.1.1'],
    ledgerIdentity: { requestHeaders: async (attribution, options) => {
      assert.deepEqual(options, { requireUoaIdentity: true }); signed.push(attribution)
      return { 'X-Nessie-Context': 'synthetic-signed-context', 'X-UOA-Delegation': 'synthetic-delegation' }
    } }, fetchImpl: async (url, init) => {
      calls.push(url.toString()); assert.equal(init.method, 'GET')
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-key')
      return fetchImpl(url, init)
    },
  })!
  return { f, target, payload, reader, calls, signed }
}

test('the trusted reader uses one exact operational GET with a fresh per-turn signer and execution credential', async () => {
  const f = fixture()
  const result = await f.reader(async () => new Response(JSON.stringify(f.payload()))).read(f.target)
  assert.equal(f.calls.length, 1)
  assert.equal(new URL(f.calls[0]!).pathname, '/v1/operations/invocations/tool-group-exact/receipts')
  assert.equal(f.signed[0]!.requestId, f.target.requestId)
  assert.equal(f.signed[0]!.correlationId, f.f.actor.actionContext.requestId)
  assert.equal(result.evidence?.length, 1)
  assert.equal(result.evidence?.[0]?.invocationComplete, true)
  assert.equal(result.evidence?.[0]?.dispatchComplete, true)
  assert.equal(result.evidence?.[0]?.receipts[0]?.rawActualCost, '0.000000000000000123')
})

test('legitimate incomplete receipt sets preserve authoritative flags and cannot settle complete token usage', async () => {
  for (const incomplete of ['invocation', 'dispatch', 'actual-cost'] as const) {
    const f = fixture(), value = f.payload()
    if (incomplete !== 'dispatch') value.complete = false
    if (incomplete !== 'invocation') value.dispatches[0]!.complete = false
    if (incomplete === 'actual-cost') {
      value.dispatches[0]!.receipts[0]!.rawActualCost = null
    }
    value.evidenceSha256 = hash(Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== 'evidenceSha256' && key !== 'observedAt')))
    const result = await f.reader(async () => new Response(JSON.stringify(value))).read(f.target)
    assert.equal(result.evidence?.[0]?.invocationComplete, value.complete)
    assert.equal(result.evidence?.[0]?.dispatchComplete, value.dispatches[0]!.complete)
    const proof = classifyToolGroupUsageEvidenceSet(f.target, result.evidence)
    assert.equal(proof.resolution, 'unknown')
    assert.equal(proof.usage, null)
    assert.equal(proof.providerCost, null)
  }
})

test('wrong scope, changed request, tampered evidence and extra private fields cannot become trusted proof', async () => {
  for (const [mutate, rehash] of [
    [(value: Record<string, unknown>) => { value.scopeDigest = 'f'.repeat(64) }, true],
    [(value: Record<string, unknown>) => { value.requestId = 'wrong-request' }, true],
    [(value: Record<string, unknown>) => { value.evidenceSha256 = 'f'.repeat(64) }, false],
    [(value: Record<string, unknown>) => { value.headers = { authorization: 'forbidden-private-field' } }, true],
  ] as const) {
    const f = fixture(), value = f.payload()
    mutate(value)
    if (rehash) value.evidenceSha256 = hash(Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== 'evidenceSha256' && key !== 'observedAt')))
    await assert.rejects(f.reader(async () => new Response(JSON.stringify(value))).read(f.target),
      { code: 'EVALUATION_RECEIPT_READER_UNAVAILABLE' })
  }
})

test('missing receipts remain missing; provider errors and oversized bodies fail closed', async () => {
  const missing = fixture()
  assert.equal((await missing.reader(async () => new Response('', { status: 404 })).read(missing.target)).evidence, null)
  for (const response of [new Response('', { status: 503 }), new Response('x'.repeat(1_048_577))]) {
    const f = fixture()
    await assert.rejects(f.reader(async () => response).read(f.target), { code: 'EVALUATION_RECEIPT_READER_UNAVAILABLE' })
  }
})

test('another selected team is refused before signing or transport', async () => {
  const f = fixture()
  await assert.rejects(f.reader(async () => { throw new Error('Transport must not run') })
    .read({ ...f.target, teamId: 'another-team' }), { code: 'EVALUATION_RECEIPT_SCOPE_MISMATCH' })
  assert.equal(f.calls.length, 0); assert.equal(f.signed.length, 0)
})
