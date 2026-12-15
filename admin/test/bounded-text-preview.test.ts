import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readTextPreview } from '../src/lib/bounded-text-preview'

test('a large text preview cancels the file stream after its displayed prefix', async () => {
  let cancelled = false
  let reads = 0
  const response = new Response(new ReadableStream({
    pull(controller) {
      reads += 1
      assert.ok(reads < 4, 'must not buffer the rest of the file')
      controller.enqueue(new TextEncoder().encode('abcdefgh'))
    },
    cancel() { cancelled = true },
  }, { highWaterMark: 0 }))
  assert.deepEqual(await readTextPreview(response, 12), { text: 'abcdefghabcd', truncated: true })
  assert.equal(cancelled, true)
  assert.equal(reads, 2)
})

test('a preview at its exact byte limit is complete, with Unicode split across chunks', async () => {
  const bytes = new TextEncoder().encode('A🙂ž')
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 3))
      controller.enqueue(bytes.subarray(3))
      controller.close()
    },
  }))
  assert.deepEqual(await readTextPreview(response, bytes.byteLength), { text: 'A🙂ž', truncated: false })
})

test('truncation never draws half a UTF-8 character', async () => {
  assert.deepEqual(await readTextPreview(new Response('A🙂z'), 3), { text: 'A', truncated: true })
})

test('failed file responses remain failures and empty files still preview', async () => {
  await assert.rejects(readTextPreview(new Response('Denied', { status: 403 }), 32), /403/)
  assert.deepEqual(await readTextPreview(new Response(null), 32), { text: '', truncated: false })
})
