import assert from 'node:assert/strict'
import test from 'node:test'
import { RETAINED_IMPORT_TOOL_OPERATIONS, type RetainedImportToolMethod } from '@nessie/schemas'
import { registerSiteAgentCapabilities } from '@nessie/site-agent-browser'
import { siteAgentCapabilities } from '../../packages/site-agent-browser/src/capability-registry'
import { createRetainedImportTransport } from '../src/facades/executors/retained-import-transport'
import { createRetainedImportSiteAgentCapabilities } from '../src/facades/executors/retained-import-site-agent'
import { retainedImportToolFixture, retainedToolIds as ids } from './support/retained-import-tool-fixture'

const fixture = () => {
  const api = retainedImportToolFixture()
  let active = true, blocked = false
  const definitions = createRetainedImportSiteAgentCapabilities({ executorId: ids.executor,
    transport: createRetainedImportTransport(api.api, ids.executor), active: () => active,
    blocked: () => blocked, changed: () => undefined })
  const document = new EventTarget() as Document
  const dispose = registerSiteAgentCapabilities({ ownerDocument: document } as HTMLElement, definitions)
  const invoke = async (
    method: RetainedImportToolMethod, input: Record<string, unknown>, signal?: AbortSignal,
  ) => {
    const name = RETAINED_IMPORT_TOOL_OPERATIONS.find(row => row.method === method)!.name
    const registered = siteAgentCapabilities(document)[0]!
    const definition = registered.definitions.find(row => row.name === name)!
    return await definition.execute(input, { signal: signal ? AbortSignal.any([registered.signal, signal])
      : registered.signal }) as Record<string, unknown>
  }
  return { ...api, definitions, dispose, invoke, retire: () => { active = false },
    disable: () => { blocked = true } }
}

test('registered discovery and review use the shared transport and withhold human/proof material', async () => {
  const f = fixture()
  try {
    assert.equal(f.definitions.length, 8)
    for (const [method, input] of [
      ['discover', { executorId: ids.executor }], ['readIssuer', { enrollmentId: ids.enrollment }],
      ['listGrants', { executorId: ids.executor }], ['readGrant', { grantId: ids.grant }],
    ] as const) {
      const result = await f.invoke(method, input)
      assert.equal(result.status, 'observed')
      const text = JSON.stringify(result)
      for (const forbidden of ['nonce', 'publicKey', 'recipient', 'uoa-subject-do-not-export', 'nativeSignature']) {
        assert.equal(text.includes(forbidden), false, forbidden)
      }
    }
    assert.ok(f.calls.some(call => call.path === `/api/v1/executors/retained-t3-import/issuer-enrollments/${ids.enrollment}`))
    assert.equal(f.calls.every(call => call.method === 'GET'), true)
  } finally { f.dispose() }
})

test('requests preserve IDs and ordered selection; exact retries reconcile without replacement IDs', async () => {
  const f = fixture()
  try {
    const enrollment = { requestId: ids.request, offerId: ids.offer }
    assert.equal((await f.invoke('requestIssuer', enrollment)).status, 'observed')
    f.lose()
    const lost = await f.invoke('requestImport', f.request)
    assert.equal(lost.status, 'outcome_unknown')
    assert.equal(lost.requestId, ids.request)
    const retry = await f.invoke('requestImport', f.request)
    assert.equal(retry.status, 'observed')
    const posts = f.calls.filter(call => call.path.endsWith('/challenges'))
    assert.equal(posts.length, 2)
    assert.deepEqual(posts.map(call => call.body), [f.request, f.request])
    assert.ok(JSON.stringify(retry).includes('original-b'))
    const changed = await f.invoke('requestImport', { ...f.request,
      selection: { ...f.request.selection, threadIds: ['original-a', 'original-b'] } })
    assert.equal(changed.reason, 'request_id_conflict')
    assert.equal(f.calls.filter(call => call.path.endsWith('/challenges')).length, 2)
  } finally { f.dispose() }
})

test('issuer and grant revoke reconcile the exact canonical target after an uncertain response', async () => {
  for (const [method, input] of [
    ['revokeIssuer', { enrollmentId: ids.enrollment }], ['revokeGrant', { grantId: ids.grant }],
  ] as const) {
    const f = fixture()
    try {
      f.lose()
      assert.equal((await f.invoke(method, input)).status, 'outcome_unknown')
      assert.equal((await f.invoke(method, input)).status, 'observed')
      const deletes = f.calls.filter(call => call.method === 'DELETE')
      assert.equal(deletes.length, 2)
      assert.equal(deletes[0]!.path, deletes[1]!.path)
    } finally { f.dispose() }
  }
})

test('canonical denial, cross-computer IDs and pending human approval cannot become tool authority', async () => {
  const f = fixture()
  try {
    assert.equal((await f.invoke('discover', { executorId: ids.other })).reason, 'computer_changed')
    assert.equal(f.calls.length, 0)
    f.pendingHuman()
    assert.equal((await f.invoke('requestImport', f.request)).reason, 'issuer_not_active')
    f.deny()
    assert.equal((await f.invoke('revokeIssuer', { enrollmentId: ids.enrollment })).status, 'refused')
    assert.equal(f.calls.some(call => call.method !== 'GET'), false)
  } finally { f.dispose() }
})

test('page/team revocation before dispatch denies and after dispatch withholds the late response', async () => {
  const f = fixture()
  try {
    f.retire()
    assert.equal((await f.invoke('requestImport', f.request)).reason, 'page_retired')
    assert.equal(f.calls.length, 0)
  } finally { f.dispose() }
  const g = fixture()
  try {
    g.afterMutation(g.retire)
    const result = await g.invoke('requestImport', g.request)
    assert.equal(result.status, 'outcome_unknown')
    assert.equal(result.value, undefined)
    assert.equal(result.grantId, undefined)
    assert.equal(result.requestId, ids.request)
  } finally { g.dispose() }
})

test('a returned foreign-computer grant cannot be revoked from this computer page', async () => {
  const f = fixture()
  try {
    f.grant.challenge.executorId = ids.other
    assert.equal((await f.invoke('revokeGrant', { grantId: ids.grant })).status, 'refused')
    assert.equal(f.calls.some(call => call.method === 'DELETE'), false)
  } finally { f.dispose() }
})

test('disabled current panel mutations refuse without blocking safe status reads', async () => {
  const f = fixture()
  try {
    f.disable()
    assert.equal((await f.invoke('requestImport', f.request)).reason, 'control_disabled')
    assert.equal((await f.invoke('readGrant', { grantId: ids.grant })).status, 'observed')
    assert.equal(f.calls.some(call => call.method !== 'GET'), false)
  } finally { f.dispose() }
})

test('a changed source or ordered selection in a mutation response cannot be reported as success', async () => {
  const f = fixture()
  try {
    f.challenge.selection = { ...f.request.selection, threadIds: ['original-a', 'original-b'] }
    assert.equal((await f.invoke('requestImport', f.request)).status, 'outcome_unknown')
  } finally { f.dispose() }
  const g = fixture()
  try {
    g.review.challenge.databaseIdentity = 'replacement-database'
    assert.equal((await g.invoke('requestIssuer', { offerId: ids.offer, requestId: ids.request })).status,
      'outcome_unknown')
  } finally { g.dispose() }
})

test('page retirement during the transport internal preflight prevents every canonical mutation', async () => {
  for (const method of ['requestIssuer', 'requestImport', 'revokeIssuer', 'revokeGrant'] as const) {
    const f = fixture()
    try {
      let reads = 0
      f.beforeRead(() => { if (++reads === 2) f.dispose() })
      const input = method === 'requestIssuer' ? { offerId: ids.offer, requestId: ids.request }
        : method === 'requestImport' ? f.request : method === 'revokeIssuer'
          ? { enrollmentId: ids.enrollment } : { grantId: ids.grant }
      const result = await f.invoke(method, input)
      assert.notEqual(result.status, 'observed')
      assert.equal(f.calls.some(call => call.method !== 'GET'), false, method)
    } finally { f.dispose() }
  }
})

test('call cancellation is forwarded to POST and DELETE and remains unknown after dispatch', async () => {
  for (const method of ['requestIssuer', 'requestImport', 'revokeIssuer', 'revokeGrant'] as const) {
    const f = fixture()
    const call = new AbortController()
    try {
      f.afterMutation(() => call.abort())
      const input = method === 'requestIssuer' ? { offerId: ids.offer, requestId: ids.request }
        : method === 'requestImport' ? f.request : method === 'revokeIssuer'
          ? { enrollmentId: ids.enrollment } : { grantId: ids.grant }
      const result = await f.invoke(method, input, call.signal)
      assert.equal(result.status, 'outcome_unknown', method)
      assert.equal(result.value, undefined)
      assert.equal(f.calls.filter(row => row.method !== 'GET').length, 1)
      assert.equal(f.mutationSignals.length, 1)
      assert.equal(f.mutationSignals[0]!.aborted, true)
    } finally { f.dispose() }
  }
})

test('the shared registered table has no human action and rejects extra approval or source metadata', async () => {
  const f = fixture()
  try {
    assert.deepEqual(RETAINED_IMPORT_TOOL_OPERATIONS.map(row => row.method).sort(), [
      'discover', 'listGrants', 'readGrant', 'readIssuer',
      'requestImport', 'requestIssuer', 'revokeGrant', 'revokeIssuer',
    ])
    for (const extra of [{ ssoVerification: { code: '123456' } }, { humanConfirmed: true },
      { captureGeneration: 'invented' }, { source: f.challenge }, { nativeSignature: 'invented' }]) {
      assert.equal((await f.invoke('requestImport', { ...f.request, ...extra })).reason, 'invalid_arguments')
    }
    assert.equal(f.calls.length, 0)
  } finally { f.dispose() }
})
