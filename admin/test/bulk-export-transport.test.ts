import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readExportBytes, saveDownloadBlob } from '../src/lib/uploads'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'

const admit = () => {
  activateTeamContent({ apiOrigin: '', userId: 'synthetic', organizationId: 'org', teamId: crypto.randomUUID() })
  return readTeamContentContext()
}

test('archive reads authenticate and enforce remaining bytes for chunked responses', async t => {
  const context = admit()
  t.after(retireTeamContent)
  let cancelled = false
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic')
    assert.equal(init.signal, context.signal)
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(8)) },
      cancel() { cancelled = true },
    }))
  })
  await assert.rejects(readExportBytes('/api/bytes', 'synthetic', 4, context), RangeError)
  assert.equal(cancelled, true)
})

test('oversized content-length refuses without consuming the body', async t => {
  const context = admit()
  t.after(retireTeamContent)
  t.mock.method(globalThis, 'fetch', async () => new Response('synthetic', { headers: { 'content-length': '100' } }))
  await assert.rejects(readExportBytes('/api/bytes', null, 4, context), RangeError)
})

test('team retirement refuses late bytes and generated archive saves', async t => {
  const context = admit()
  t.after(retireTeamContent)
  t.mock.method(globalThis, 'fetch', async () => {
    retireTeamContent()
    return new Response('synthetic')
  })
  await assert.rejects(readExportBytes('/api/bytes', null, 100, context), { name: 'AbortError' })
  await assert.rejects(saveDownloadBlob(new Blob(['synthetic']), 'Documents.zip', context), { name: 'AbortError' })
})
