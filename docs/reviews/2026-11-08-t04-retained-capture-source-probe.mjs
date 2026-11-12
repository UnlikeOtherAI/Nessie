import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import { SourceTextModule, SyntheticModule } from 'node:vm'

import { createSourceModuleLoader } from '../../executor/test/t3-session-client-connection/module-loader.mjs'
import { readRequestSource, scratch } from '../../executor/test/t3-session-requests/source-fixture.mjs'
import { applySessionEngineBoundaryPatches } from '../../executor/packaging/session-engine/patches.mjs'

// Exact-source review probe, not a package/build/production-admission gate.
// Prepare the existing isolated Effect fixture; run with --experimental-vm-modules.
const revision = 'e538dd9d4715c1bedbb81a5b365fa2342318b41f'
const repository = fileURLToPath(new URL('../../executor/', import.meta.url))
const historicalRuntime = '5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed'
const { original } = await readRequestSource()
const historicalManifest = execFileSync('git', ['--no-replace-objects', 'show',
  `${historicalRuntime}:patches/t3-session/requests/boundary-patches.json`], {
  cwd: repository, maxBuffer: 1024 * 1024,
})
assert.equal(createHash('sha256').update(historicalManifest).digest('hex'),
  '85f076324103220a4dce9358684899de8f6cfa3eb4121fcf88a6dd8bfdf13a04')
const snapshot = applySessionEngineBoundaryPatches(original, historicalManifest)
const loader = createSourceModuleLoader(snapshot, { dependencyDirectory: `${scratch}/dependencies` })
const RequestPrivacy = await loader.load('packages/shared/src/t3McpToolPresentation.ts')
const SourceContracts = await loader.load('packages/contracts/src/index.ts')
const Schema = await loader.external('effect/Schema')
const sourceHashes = {}
const source = path => {
  const bytes = execFileSync('git', ['--no-replace-objects', 'show', `${revision}:${path}`], {
    cwd: repository, maxBuffer: 1024 * 1024,
  })
  sourceHashes[path] = createHash('sha256').update(bytes).digest('hex')
  return stripTypeScriptTypes(bytes.toString(), { sourceUrl: path })
}
const namespaceModule = (id, values) => new SyntheticModule(Object.keys(values), function () {
  for (const [key, value] of Object.entries(values)) this.setExport(key, value)
}, { identifier: id })
const modules = new Map([
  ['@nessie/t3-session-source/engine', namespaceModule('actual-pinned-engine-exports', {
    RequestPrivacy, SourceContracts,
  })],
  ['effect/Schema', namespaceModule('actual-owned-effect-schema', Schema)],
])
modules.set('../state/sqlite.js', new SourceTextModule(source('src/t3-session/state/sqlite.ts')))
modules.set('./original-codecs.js', new SourceTextModule(source('src/t3-session/import/original-codecs.ts')))
const capture = new SourceTextModule(source('src/t3-session/import/privacy.ts'))
await capture.link(specifier => {
  const dependency = modules.get(specifier)
  assert.ok(dependency, `Unscheduled dependency: ${specifier}`)
  return dependency
})
await capture.evaluate()
const { CapturePrivacy } = capture.namespace
const at = '2020-01-01T00:00:00.000Z'
const canary = 'synthetic-masked-answer-雪'
const question = {
  id: 'question:masked', header: 'Credential', question: 'Synthetic masked field',
  options: [], isSecret: true, initialAnswer: canary,
}
const item = {
  id: 'item:masked', threadId: 'thread:one', runId: null, nodeId: null,
  providerThreadId: null, providerTurnId: null, nativeItemRef: null, parentItemId: null,
  ordinal: 1, status: 'completed', title: null, startedAt: null, completedAt: at,
  updatedAt: at, type: 'user_input_request', requestId: 'request:masked', questions: [question],
}
const request = {
  id: 'request:masked', nodeId: 'node:one', providerTurnId: null, nativeRequestRef: null,
  kind: 'user_input', status: 'resolved', responseCapability: { type: 'message' },
  createdAt: at, resolvedAt: at, answers: { 'question:masked': [canary] },
}
const questionTable = { name: 'orchestration_v2_projection_turn_items',
  codec: 'OrchestrationV2TurnItemJson', scope: 'thread_id' }
const requestTable = { name: 'orchestration_v2_projection_runtime_requests',
  codec: 'OrchestrationV2RuntimeRequestJson', scope: 'thread_id' }
const rows = new Map([
  [questionTable, [{ thread_id: item.threadId, payload_json: JSON.stringify(item) }]],
  [requestTable, [{ thread_id: item.threadId, payload_json: JSON.stringify(request) }]],
])
// These callbacks admit only this synthetic source. They prove no human authority.
const reads = { recheckSource: async () => {}, recheckThread: async () => {} }
const active = new CapturePrivacy()
await active.preflight({ tables: [...rows.keys()], rows: entry => rows.get(entry) }, reads)
const persistedQuestion = JSON.parse(active.row(questionTable, rows.get(questionTable)[0]).payload_json)
const persistedRequest = JSON.parse(active.row(requestTable, rows.get(requestTable)[0]).payload_json)
assert.equal(persistedQuestion.questions[0].isSecret, undefined)
assert.equal(persistedQuestion.questions[0].initialAnswer, canary)
assert.deepEqual(persistedRequest.answers['question:masked'], [canary])

// The existing projector correlates the same structural marker with later answers
// when it sees it. It separately omits initialAnswer from its sensitive fields.
const originalProjection = RequestPrivacy.createRequestPrivacyProjector()
const projectedQuestion = originalProjection(question)
const projectedAnswer = originalProjection({ answers: request.answers })
assert.equal(projectedQuestion.initialAnswer, canary)
assert.equal(projectedAnswer.answers['question:masked'], '[REDACTED]')
assert.equal(Schema.decodeUnknownSync(SourceContracts.OrchestrationV2UserInputQuestion)(question).isSecret, undefined)
console.log(JSON.stringify({
  revision, historicalRuntime, sourceHashes, observations: 6,
  observed: 'masked marker removed before correlation; resolved answer survives; initialAnswer is not projected',
  fullCaptureOrDatabaseExecuted: false, originalOwnerAdmissionEstablished: false,
}))
