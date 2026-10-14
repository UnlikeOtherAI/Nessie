import assert from 'node:assert/strict'
import test from 'node:test'
import { pageCreationContentHash, readPageCreationRecovery } from '../src/facades/knowledge/page-creation-recovery-state'

const key = '11111111-1111-4111-8111-111111111111'
const pageId = '22222222-2222-4222-8222-222222222222'

test('recovery references retain the exact original input and reject corrupt references without a new key', () => {
  const originalInput = { title: 'Čaj 🍵', body: 'Original words', parentPageId: null }
  assert.equal(readPageCreationRecovery(undefined), undefined)
  assert.deepEqual(readPageCreationRecovery({ key, originalInput }), { key, originalInput })
  for (const value of [null, { key }, { key, originalInput: null }, { key: 'invalid', originalInput }]) {
    assert.throws(() => readPageCreationRecovery(value))
  }
})

test('content recovery hashes are deterministic over wire JSON and keep location separate from version writes', async () => {
  const original = { title: 'Čaj 🍵', body: '<p>Unsent words</p>', metadata: { b: { y: 2, x: 1 }, a: true } }
  const reordered = { metadata: { a: true, b: { x: 1, y: 2 } }, body: original.body, title: original.title }
  const hash = await pageCreationContentHash(original)
  assert.match(hash, /^[a-f0-9]{64}$/)
  assert.equal(await pageCreationContentHash(reordered), hash)
  const moved = { ...original, parentPageId: pageId, position: 5, summary: undefined }
  assert.equal(await pageCreationContentHash(moved), hash)
  assert.notEqual(await pageCreationContentHash({ ...original, body: '<p>Later human edit</p>' }), hash)
  assert.notEqual(await pageCreationContentHash({ ...original, title: 'Other title' }), hash)
})
