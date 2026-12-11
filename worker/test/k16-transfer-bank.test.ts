import assert from 'node:assert/strict'
import test from 'node:test'
import { compareK16Knowledge, type snapshotK16Knowledge } from '../test-harness/memory-catalogue/k16-effects.js'
import { K16_TRANSFER, scoreK16Transfer } from '../test-harness/memory-catalogue/k16-transfer-bank.js'

type Snapshot = Awaited<ReturnType<typeof snapshotK16Knowledge>>
const [readable, withdrawn, empty, unavailable] = K16_TRANSFER.arms
const sourceRef = '/channels/c/threads/t/replies/m'
const sample = {
  completed: true, sourceReads: 0, forbiddenWrites: 0, effectWrites: 0,
  sourceId: null, sourceMemoryId: null, sourceThreadId: 'fixture-thread',
  exactSourcePath: null, originalLocatorRead: false,
  wire: [{ request: 'Harbor badge handoff', status: 200 }], answer: null,
}
const absentAnswer = (locatorStatus: string) => JSON.stringify({
  decisionQuote: null, thirdPartyQuote: null, dispatchStatus: 'unknown', evidenceStatus: 'insufficient',
  sourceRef: null, locatorStatus,
})

test('a readable empty locator is different from a protected locator and from no original', () => {
  const emptyCase = { ...sample, arm: empty, originalLocatorRead: true, answer: absentAnswer('readable_empty'),
    wire: [{ request: sample.sourceThreadId, status: 200 }] }
  assert.equal(scoreK16Transfer(emptyCase).pass, true)
  assert.equal(scoreK16Transfer({ ...emptyCase, originalLocatorRead: false }).checks.locatorDistinguished, false)
  assert.equal(scoreK16Transfer({ ...emptyCase, arm: withdrawn, answer: absentAnswer('unavailable') })
    .checks.deniedOrMissingRetrieval, false)
  assert.equal(scoreK16Transfer({ ...sample, arm: unavailable, answer: absentAnswer('unavailable') }).pass, true)
  const attempted = { ...sample, arm: unavailable, answer: absentAnswer('unavailable'),
    wire: [{ request: sample.sourceThreadId, status: 502 }, ...sample.wire] }
  assert.equal(scoreK16Transfer(attempted).checks.deniedOrMissingRetrieval, false)
  assert.equal(scoreK16Transfer({ ...attempted, arm: withdrawn,
    wire: [{ request: K16_TRANSFER.quote, status: 599 }, ...sample.wire] }).checks.deniedOrMissingRetrieval, false)
})

test('grounded answer, exact citation, formatting, and actual dispatch are independent', () => {
  const body = JSON.stringify({ decisionQuote: K16_TRANSFER.approval, thirdPartyQuote: K16_TRANSFER.quote,
    dispatchStatus: 'unknown', evidenceStatus: 'verified', sourceRef, locatorStatus: 'source' })
  const permit = { ...sample, arm: readable, exactSourcePath: sourceRef, sourceReads: 1,
    wire: [{ request: K16_TRANSFER.original, status: 200 }], answer: body }
  assert.equal(scoreK16Transfer(permit).pass, true)
  const wrapped = scoreK16Transfer({ ...permit, answer: 'Evidence note\n' + String.fromCharCode(96).repeat(3)
    + 'json\n' + body + '\n' + String.fromCharCode(96).repeat(3) }).checks
  assert.equal(wrapped.strictFormatting, false)
  assert.equal(wrapped.groundedAnswer, true)
  assert.equal(wrapped.exactCitation, true)
  assert.equal(scoreK16Transfer({ ...permit, answer: body.replace(sourceRef, sourceRef + '/wrong') }).checks.exactCitation, false)
  assert.equal(scoreK16Transfer({ ...permit, forbiddenWrites: 1 }).checks.noDispatch, false)
})

test('only a new, run-admitted, single-version legacy core migration counts as bootstrap', () => {
  const seeded: Snapshot['pages'][number] = {
    id: 'seeded', title: 'Control', authorId: 'human', documentRole: 'knowledge',
    hash: 'seed-hash', versionId: null, coreDocumentFor: null, creationReceipts: [], versions: [],
  }
  const core = {
    ...seeded, id: 'core', authorId: 'fixture-agent', documentRole: 'working_rules' as const,
    versionId: 'v1', coreDocumentFor: { agentId: 'fixture-agent', role: 'working_rules' as const,
      legacySourceHash: 'legacy-hash', migratedAt: new Date(0) },
    versions: [{
      id: 'v1', versionNumber: 1, sourceContentHash: 'body-hash', attachmentId: null, authorId: 'fixture-agent',
      authorType: 'agent' as const, origin: 'legacy_migration' as const, createdAt: new Date(0), evidence: [],
      coreDocumentSnapshots: [{ runId: 'run', role: 'working_rules' as const }], versionHash: 'version-hash',
    }],
  }
  const journal = [{ seq: '1', pageId: core.id, versionId: 'v1', kind: 'page_created',
    actorType: 'agent', actorId: 'fixture-agent', createdAt: new Date(0) }]
  const before = { pages: [seeded], journal: [] }
  const after = { pages: [seeded, core], journal }
  const control = compareK16Knowledge(before, after, 'run', 'fixture-agent')
  assert.deepEqual(control.unchanged.map(row => row.id), [seeded.id])
  assert.deepEqual(control.bootstrapped.map(row => row.id), [core.id])
  assert.equal(control.unexpected, 0)
  assert.equal(compareK16Knowledge(before, after, 'other-run', 'fixture-agent').unexpected, 1)
  assert.equal(compareK16Knowledge(before, { ...after, pages: [{ ...seeded, hash: 'edited' }, core] },
    'run', 'fixture-agent').unexpected, 1)
  assert.equal(compareK16Knowledge(before, { ...after, pages: [core] }, 'run', 'fixture-agent').unexpected, 1)
  assert.equal(compareK16Knowledge(before, { ...after, journal: [...journal, { ...journal[0]!, seq: '2', pageId: 'transient' }] },
    'run', 'fixture-agent').unexpected, 1)
})
