import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { admitContextBlock, createContextManifest } from '@deep/agent'
import { authorizeNativeFinanceSource } from './finance-native-source.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { contextSourceReceiptHash, sourceReceiptFromSink } from './context-source-receipt.js'
import { receiptsForContextBlocks } from './context-source-dependencies.js'
import type { StoredContextView } from './context-state-store.js'
import type { AdmittedSourceVersion } from './disclosure-basis.js'
import type { RunContext } from './types.js'

const fixture = () => {
  const organizationId = randomUUID(), teamId = randomUUID(), channelId = randomUUID()
  const threadId = randomUUID(), runId = randomUUID(), agentId = randomUUID(), sponsorUserId = randomUUID()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: agentId },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), effectiveUserId: sponsorUserId,
      channelId, threadId, agentId, toolId: 'native_fixture' } })
  const sink = createConsumedSourceSink()
  const context = { agent: { id: agentId }, channel: { id: channelId, organizationId, teamId },
    run: { id: runId, threadId }, consumedSources: sink } as RunContext
  const source: AdmittedSourceVersion = { kind: 'finance_native', id: 'native-source', version: '1', hash: 'a'.repeat(64),
    financeNative: { contractVersion: 1, admissionId: randomUUID(),
      binding: { organizationId, teamId, sponsorUserId, runId, agentId, toolId: 'native_fixture',
        original: captureActorAuthorityReference(actor), destination: { kind: 'run_context', channelId, threadId } },
      requirement: { resourceType: 'finance_forecast', action: 'view' }, evidence: { kind: 'ledger_snapshot',
        ledgerId: randomUUID(), mode: 'current', throughSequence: '0', boundaryOperationId: null } } }
  return { actor, sink, context, source, sponsorUserId }
}

test('native source metadata survives receipts and exact transitive context dependencies without mutating history', () => {
  const f = fixture()
  f.sink.add({ scopeType: 'user', scopeId: f.sponsorUserId }); f.sink.recordAdmittedVersion!(f.source)
  const receipt = sourceReceiptFromSink('native', f.sink)
  const scope = { principal: f.sponsorUserId, team: f.context.channel.teamId, work: f.context.run.id }
  const span = { id: 'derived', version: '1', hash: 'b'.repeat(64) }
  const block = admitContextBlock({ id: 'native-result', kind: 'working', retention: 'protected', trust: 'derived',
    scope, sources: [span], messages: [{ role: 'user', content: 'Původní finanční snapshot' }] })
  const state: StoredContextView = { version: 1, sourceReceipts: [receipt],
    spanSources: [{ source: span, dependencies: [receipt.source], length: 10, evidenceRef: 'native-result' }],
    manifest: createContextManifest({ revision: 1, strategy: 'standard', policyRevision: 'standard:1', scope, blocks: [block] }) }
  assert.deepEqual(receiptsForContextBlocks(state, [block]), [receipt])
  f.source.financeNative!.binding.teamId = randomUUID()
  assert.equal(receipt.source.hash, contextSourceReceiptHash(receipt))
  assert.notEqual(receipt.versions[0]!.financeNative!.binding.teamId, f.source.financeNative!.binding.teamId)
  const changed = structuredClone(receipt)
  changed.versions[0]!.financeNative!.evidence = { kind: 'ledger_snapshot', ledgerId: randomUUID(),
    mode: 'historical', throughSequence: '0', boundaryOperationId: null }
  assert.notEqual(contextSourceReceiptHash(changed), receipt.source.hash)
})

test('serialized native source tags and retained context never manufacture the original consumed capability', async () => {
  const f = fixture()
  f.sink.add({ scopeType: 'user', scopeId: f.sponsorUserId }); f.sink.recordAdmittedVersion!(f.source)
  const noIo = new Proxy({}, { get: () => { throw new Error('Unproven context must refuse before I/O') } }) as never
  await assert.rejects(authorizeNativeFinanceSource({ prisma: noIo }, { actorContext: f.actor }, f.context,
    JSON.parse(JSON.stringify(f.source))), { reason: 'unrepresentable' })
  await assert.rejects(authorizeNativeFinanceSource({ prisma: noIo }, { actorContext: f.actor }, f.context,
    { ...f.source, financeNative: undefined }), /cannot be traced/)
})
