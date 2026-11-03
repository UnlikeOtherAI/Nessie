import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { readStreamCapped } from '../src/lib/markdown.js'

test('a capped read preserves an exact-limit file and drains an oversized source', async () => {
  assert.deepEqual(await readStreamCapped(Readable.from([Buffer.from('ab'), Buffer.from('cd')]), 4),
    Buffer.from('abcd'))
  let consumed = 0
  async function* chunks() {
    for (let index = 0; index < 8; index++) {
      consumed++
      yield Buffer.alloc(1024)
    }
  }
  assert.equal(await readStreamCapped(Readable.from(chunks()), 1024, { drain: true }), null)
  assert.equal(consumed, 8, 'the multipart parser must be allowed to reach the closing boundary')
  consumed = 0
  assert.equal(await readStreamCapped(Readable.from(chunks(), { highWaterMark: 1 }), 1024), null)
  assert.ok(consumed < 8, 'archive and storage reads still stop when their byte budget is exceeded')
})

test('an oversized multipart upload returns its refusal and the next upload still works', { timeout: 5000 }, async t => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(multipart, { limits: { fileSize: 1024 * 1024 } })
  app.post('/import', async (request, reply) => {
    const file = await request.file()
    assert.ok(file)
    const bytes = await readStreamCapped(file.file, 1024, { drain: true })
    if (!bytes) return reply.code(413).send({ error: 'FILE_TOO_LARGE' })
    return { bytes: bytes.length }
  })
  const upload = (size: number) => app.inject({
    method: 'POST', url: '/import',
    headers: { 'content-type': 'multipart/form-data; boundary=capped-upload' },
    payload: Buffer.concat([
      Buffer.from('--capped-upload\r\nContent-Disposition: form-data; name="file"; filename="source.xlsx"\r\n'
        + 'Content-Type: application/octet-stream\r\n\r\n'),
      Buffer.alloc(size, 97), Buffer.from('\r\n--capped-upload--\r\n'),
    ]),
  })
  const refused = await upload(256 * 1024)
  assert.equal(refused.statusCode, 413)
  assert.equal(refused.json().error, 'FILE_TOO_LARGE')
  const accepted = await upload(1024)
  assert.equal(accepted.statusCode, 200)
  assert.deepEqual(accepted.json(), { bytes: 1024 })
})
