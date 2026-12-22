import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  documentAfterSignal, isCancelledNativeLoad, isMainDocumentHttpError, nativeRetryDelay, reduceNativeLoadState,
} from './native-load-recovery'

test('the active document may report its first valid route after the watchdog expires', () => {
  const slow = documentAfterSignal('loading', 'timeout')
  assert.equal(slow, 'timed-out')
  assert.equal(documentAfterSignal(slow, 'route'), 'booted')
  assert.equal(documentAfterSignal('booted', 'timeout'), 'booted')
  const failed = documentAfterSignal(slow, 'error')
  assert.equal(documentAfterSignal(failed, 'route'), 'failed')
  assert.equal(documentAfterSignal('replaced', 'route'), 'replaced')
})

test('failure stays recoverable through load start/end until the admin boots', () => {
  const failed = reduceNativeLoadState('loading', 'fail')
  assert.equal(failed, 'unavailable')
  const retry = reduceNativeLoadState(failed, 'retry')
  assert.equal(retry, 'retrying')
  assert.equal(reduceNativeLoadState(retry, 'start'), 'retrying')
  assert.equal(reduceNativeLoadState(retry, 'fail'), 'unavailable')
  assert.equal(reduceNativeLoadState(retry, 'boot'), 'ready')
})

test('a later navigation failure also exposes recovery after a successful boot', () => {
  assert.equal(reduceNativeLoadState('ready', 'start'), 'loading')
  assert.equal(reduceNativeLoadState('ready', 'retry'), 'loading')
  assert.equal(reduceNativeLoadState('ready', 'fail'), 'unavailable')
})

test('the app asks again by itself, soon after a failure and later for a page that is only slow', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(attempt => nativeRetryDelay('failed', attempt)),
    [2_000, 4_000, 8_000, 16_000, 30_000, 30_000])
  assert.deepEqual([0, 1, 2, 9].map(attempt => nativeRetryDelay('timed-out', attempt)),
    [60_000, 120_000, 240_000, 240_000])
})

test('subresource HTTP failures never replace the main document', () => {
  const page = 'https://app.nessie.works/channels?__boot=2'
  assert.equal(isMainDocumentHttpError(page, page), true)
  assert.equal(isMainDocumentHttpError(`${page}#message`, page), true)
  assert.equal(isMainDocumentHttpError('https://app.nessie.works/assets/chunk.js', page), false)
  assert.equal(isMainDocumentHttpError('https://api.nessie.works/channels', page), false)
  assert.equal(isMainDocumentHttpError(page, null), false)
})

test('offline, DNS and timeout failures are distinct from cancelled WebKit navigation', () => {
  for (const code of [-1009, -1003, -1001, -2]) assert.equal(isCancelledNativeLoad(code), false)
  assert.equal(isCancelledNativeLoad(-999), true)
})
