import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createNativeFileExporter, fileExportResultScript, isFileExportMessage, isNativeFileExportSource,
  type FileExportMessage, type FileExportResult, type NativeExportFile,
} from './native-file-export'

const begin: FileExportMessage = {
  type: 'nessie:file-export', action: 'begin', id: 'request-1', step: 0,
  filename: 'code.ts', mimeType: 'text/plain', size: 4,
}
const fixture = (deliver?: NativeExportFile['deliver']) => {
  const results: FileExportResult[] = []
  const chunks: string[] = []
  let removed = 0
  let delivered = 0
  const exporter = createNativeFileExporter(async (_id, filename, mimeType) => {
    assert.equal(filename, 'code.ts')
    assert.equal(mimeType, 'text/plain')
    return {
      append: (base64) => chunks.push(base64),
      remove: () => { removed++ },
      deliver: deliver ?? (async () => { delivered++ }),
    }
  }, (result) => results.push(result))
  return { ...exporter, results, chunks, removed: () => removed, delivered: () => delivered }
}
const send = (action: FileExportMessage['action'], step: number, extra = {}): FileExportMessage =>
  ({ type: 'nessie:file-export', id: begin.id, action, step, ...extra })

test('exports binary bytes in order with filename and MIME, acknowledges real completion and removes cache', async () => {
  const f = fixture()
  await f.receive(begin)
  await f.receive(send('chunk', 1, { base64: 'AP+AQQ==' }))
  await f.receive(send('finish', 2))
  assert.deepEqual(f.chunks, ['AP+AQQ=='])
  assert.equal(f.delivered(), 1)
  assert.equal(f.removed(), 1)
  assert.deepEqual(f.results.map((r) => r.outcome), ['ready', 'ready', 'finished'])
})

test('refuses traversal, oversized transfers and a concurrent export without displacing current bytes', async () => {
  const f = fixture()
  await f.receive({ ...begin, filename: '../code.ts' })
  await f.receive({ ...begin, size: 64 * 1024 * 1024 + 1 })
  assert.deepEqual(f.results.map((r) => r.outcome), ['failed', 'failed'])
  await f.receive(begin)
  await f.receive({ ...begin, id: 'request-2' })
  assert.equal(f.results.at(-1)?.outcome, 'failed')
  await f.receive(send('cancel', 0))
  assert.equal(f.removed(), 1)
})

test('incomplete, malformed, excessive and out-of-order chunks never reach OS export', async () => {
  for (const messages of [
    [send('finish', 1)],
    [send('chunk', 1, { base64: '!!==' })],
    [send('chunk', 1, { base64: 'eHh4eHg=' })],
    [send('chunk', 2, { base64: 'eA==' })],
  ]) {
    const f = fixture()
    await f.receive(begin)
    for (const message of messages) await f.receive(message)
    assert.equal(f.results.at(-1)?.outcome, 'failed')
    assert.equal(f.delivered(), 0)
    f.retire()
  }
})

test('retiring during an OS destination picker fences saving and cleans up when the picker resolves', async () => {
  let release: (() => void) | undefined
  let saved = false
  const f = fixture(async (current) => {
    await new Promise<void>((resolve) => { release = resolve })
    if (current()) saved = true
  })
  await f.receive(begin)
  await f.receive(send('chunk', 1, { base64: 'eHh4eA==' }))
  const finish = f.receive(send('finish', 2))
  await f.receive(send('cancel', 0))
  release?.()
  await finish
  assert.equal(saved, false)
  assert.equal(f.removed(), 1)
  assert.equal(f.results.some((r) => r.outcome === 'finished'), false)
})

test('OS failures are reported and exported bytes are removed', async () => {
  const f = fixture(async () => { throw new Error('No destination') })
  await f.receive({ ...begin, size: 0 })
  await f.receive(send('finish', 1))
  assert.equal(f.results.at(-1)?.outcome, 'failed')
  assert.equal(f.removed(), 1)
})

test('accepts only bounded transfer identifiers and sends a typed result event', () => {
  assert.equal(isFileExportMessage(begin), true)
  assert.equal(isFileExportMessage({ ...begin, id: '../file' }), false)
  assert.equal(isFileExportMessage({ ...begin, action: 'open-url' }), false)
  const events: { detail: unknown }[] = []
  class TestEvent { constructor(_name: string, readonly detail: unknown) {} }
  const outcome = { id: 'request-1', step: 2, outcome: 'finished' as const }
  new Function('window', 'CustomEvent', fileExportResultScript(outcome))(
    { dispatchEvent: (event: { detail: unknown }) => events.push(event) }, TestEvent,
  )
  assert.deepEqual(events[0]?.detail, { detail: outcome })
})

test('only the configured native admin origin can request an export', () => {
  const admin = 'https://app.nessie.works'
  assert.equal(isNativeFileExportSource(`${admin}/channels/a`, admin), true)
  assert.equal(isNativeFileExportSource('https://evil.example', admin), false)
  assert.equal(isNativeFileExportSource('data:text/html,hi', admin), false)
  assert.equal(isNativeFileExportSource('invalid', admin), false)
})
