import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import {
  downloadNativeFile, NativeFileDownloadError, NATIVE_FILE_MAX_BYTES, readNativeDownloadBlob,
} from '../src/lib/native-file-download'

type Message = { id: string; step: number; action: string; base64?: string; filename?: string; mimeType?: string }
const setup = (t: TestContext, receive?: (message: Message, host: EventTarget) => void, supported = true) => {
  const messages: Message[] = []
  const target = new EventTarget()
  const host = Object.assign(target, {
    setTimeout, clearTimeout,
    __nessieNativeShell: { fileExport: supported },
    ReactNativeWebView: { postMessage: (data: string) => {
      const message = JSON.parse(data) as Message
      messages.push(message)
      if (receive) receive(message, target)
      else if (message.action !== 'cancel') target.dispatchEvent(new CustomEvent('nessie:native-file-export-result', {
        detail: { id: message.id, step: message.step, outcome: message.action === 'finish' ? 'finished' : 'ready' },
      }))
    } },
  })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: host })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return messages
}

test('native export carries binary chunks and exact filename/MIME, never a credential or URL', async (t) => {
  const messages = setup(t)
  const input = new Uint8Array(400_001)
  for (let i = 0; i < input.length; i++) input[i] = i % 256
  assert.equal(await downloadNativeFile(new Blob([input], { type: 'text/plain;charset=utf-8' }),
    'sample.txt', new AbortController().signal), true)
  assert.equal(messages[0]?.filename, 'sample.txt')
  assert.equal(messages[0]?.mimeType, 'text/plain')
  const chunks = messages.filter((m) => m.action === 'chunk')
  assert.ok(chunks.length > 1)
  assert.ok(chunks.every((m) => (m.base64?.length ?? 0) <= 256 * 1024))
  assert.deepEqual(Buffer.concat(chunks.map((m) => Buffer.from(m.base64!, 'base64'))), Buffer.from(input))
  assert.equal(messages.at(-2)?.action, 'finish')
  assert.equal(messages.at(-1)?.action, 'cancel')
  assert.ok(messages.every((m) => !('token' in m) && !('url' in m)))
})

test('old installed shells and files over the native memory bound fail explicitly', async (t) => {
  const messages = setup(t, undefined, false)
  await assert.rejects(downloadNativeFile(new Blob(['x']), 'x.txt', new AbortController().signal),
    (error) => error instanceof NativeFileDownloadError && error.code === 'unsupported')
  assert.equal(messages.length, 0)
})

test('oversized file never posts bytes', async (t) => {
  const messages = setup(t)
  const blob = { size: NATIVE_FILE_MAX_BYTES + 1 } as Blob
  await assert.rejects(downloadNativeFile(blob, 'x.txt', new AbortController().signal), { code: 'too-large' })
  assert.equal(messages.length, 0)
})

test('team retirement during transfer cancels native bytes and does not finish export', async (t) => {
  const controller = new AbortController()
  const messages = setup(t, (message, target) => {
    if (message.action === 'begin') controller.abort()
    else target.dispatchEvent(new CustomEvent('nessie:native-file-export-result', {
      detail: { id: message.id, step: message.step, outcome: 'ready' },
    }))
  })
  await assert.rejects(downloadNativeFile(new Blob(['x']), 'x.txt', controller.signal), { name: 'AbortError' })
  assert.deepEqual(messages.map((m) => m.action), ['begin', 'cancel'])
})

test('native rejection reaches the caller instead of claiming a browser download', async (t) => {
  setup(t, (message, target) => {
    if (message.action !== 'cancel') target.dispatchEvent(new CustomEvent('nessie:native-file-export-result', {
      detail: { id: message.id, step: message.step, outcome: 'failed' },
    }))
  })
  await assert.rejects(downloadNativeFile(new Blob(['x']), 'x.txt', new AbortController().signal), { code: 'failed' })
})

test('native fetch bounds streamed bodies without Content-Length and cancels oversized responses', async () => {
  let cancelled = false
  const chunk = new Uint8Array(1024 * 1024)
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(chunk) },
    cancel() { cancelled = true },
  })
  await assert.rejects(readNativeDownloadBlob(new Response(stream)), { code: 'too-large' })
  assert.equal(cancelled, true)
  const actual = await readNativeDownloadBlob(new Response(new Uint8Array([0, 255, 128]), {
    headers: { 'content-type': 'application/pdf' },
  }))
  assert.equal(actual.type, 'application/pdf')
  assert.deepEqual(new Uint8Array(await actual.arrayBuffer()), new Uint8Array([0, 255, 128]))
})
