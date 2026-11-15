import assert from 'node:assert/strict'
import test from 'node:test'
import catalogue from '../../../native/dictation/catalog.json'
import { bundledMobileModel, fitsMemory, mobileModel, selectMobileModel } from './dictation-catalogue'

test('phone selects its qualified format from the same logical model as desktop', () => {
  const selected = selectMobileModel(catalogue)
  assert.equal(selected.id, 'local-english-v1')
  assert.equal(selected.files.length, 6)
  assert.deepEqual(selected, bundledMobileModel)
})
test('rejects wrong formats, untrusted URLs, duplicate files and invalid hashes', () => {
  const original = { ...bundledMobileModel, runtime: 'sherpa-onnx', format: 'onnx' }
  for (const change of [{ runtime: 'transcribe-cpp' }, { revision: 'main' }, { minimumMemoryBytes: 1 }]) {
    assert.throws(() => mobileModel({ ...original, ...change }))
  }
  for (const change of [{ url: 'https://example.com/encoder.int8.onnx' }, { sha256: 'bad' }, { bytes: -1 }]) {
    const copy = structuredClone(original)
    Object.assign(copy.files[0], change)
    assert.throws(() => mobileModel(copy))
  }
  const copy = structuredClone(original)
  copy.files[1] = copy.files[0]
  assert.throws(() => mobileModel(copy))
})

test('an 8 GB phone qualifies for an 8 GiB minimum and a 6 GB phone does not', () => {
  // iPhone 15 Pro reports about 7.5 GiB; the Android probe phone reported 5.6 GiB.
  assert.equal(fitsMemory(7.5 * 2 ** 30, 8 * 2 ** 30), true)
  assert.equal(fitsMemory(5.6 * 2 ** 30, 8 * 2 ** 30), false)
})
