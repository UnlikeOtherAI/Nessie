import assert from 'node:assert/strict'
import test from 'node:test'
import { PERSON_MESSAGE_AUTHORSHIP, type BrowserTargetReference } from '@nessie/schemas'
import { assertSelectedBrowserDispatch, browserSelectionFromMetadata } from './browser-selection.js'

const kelpie: BrowserTargetReference = { provider: 'kelpie', installationId: 'aaaaaaaa-0000-4000-8000-000000000001' }
const chrome: BrowserTargetReference = { provider: 'executor', executorId: 'bbbbbbbb-0000-4000-8000-000000000001', handle: 'chrome' }
test('exact person selection refuses provider, computer, handle, cloud and VM substitutions', () => {
  for (const selected of [kelpie, chrome]) {
    assert.doesNotThrow(() => assertSelectedBrowserDispatch(selected, selected))
    for (const target of [selected.provider === 'kelpie' ? chrome : kelpie,
      { provider: 'cloud' as const }, { provider: 'executor_vm' as const }]) {
      assert.throws(() => assertSelectedBrowserDispatch(selected, target), /another browser/)
    }
  }
  assert.throws(() => assertSelectedBrowserDispatch(chrome, { ...chrome, handle: 'edge' }), /another browser/)
  assert.throws(() => assertSelectedBrowserDispatch(chrome, { ...chrome,
    executorId: 'cccccccc-0000-4000-8000-000000000001' }), /another browser/)
  assert.doesNotThrow(() => assertSelectedBrowserDispatch(undefined, { provider: 'cloud' }))
})
test('only server-stamped person metadata supplies a reference, with bounded legacy read', () => {
  assert.equal(browserSelectionFromMetadata({ browserTarget: chrome }), undefined)
  assert.deepEqual(browserSelectionFromMetadata({ authorship: PERSON_MESSAGE_AUTHORSHIP,
    browserTarget: chrome }), chrome)
  assert.throws(() => browserSelectionFromMetadata({ authorship: PERSON_MESSAGE_AUTHORSHIP,
    browserTarget: { ...chrome, endpoint: 'ws://private.test' } }), /invalid/)
  const legacy = browserSelectionFromMetadata({ authorship: PERSON_MESSAGE_AUTHORSHIP,
    kelpieDeviceId: kelpie.installationId })
  assert.throws(() => assertSelectedBrowserDispatch(legacy, chrome), /another browser/)
  assert.doesNotThrow(() => assertSelectedBrowserDispatch(legacy, { ...kelpie, deviceId: kelpie.installationId }))
  assert.equal(browserSelectionFromMetadata({ content: 'Use Chrome, použij Kelpie pls' }), undefined)
})
