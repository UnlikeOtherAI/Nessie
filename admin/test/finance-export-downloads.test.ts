import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { freezeCashReport } from '../src/facades/finance-cash-reports/api'
import { saveDownloadBlob } from '../src/lib/uploads'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'

const admit = () => {
  activateTeamContent({ apiOrigin: '', userId: 'synthetic', organizationId: 'org', teamId: crypto.randomUUID() })
  return readTeamContentContext()
}
const period = { since: '2026-11-01', until: '2026-11-27' }
/** A browser's device storage, which a retry key would survive in between two presses. */
const deviceStorage = (t: TestContext) => {
  const values = new Map<string, string>()
  Object.assign(globalThis, { window: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  } } })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
}

test('a numbered document reaches the phone app under a file name its save sheet accepts', async t => {
  const context = admit()
  t.after(retireTeamContent)
  const messages: Array<{ action: string; filename?: string; step: number; id: string }> = []
  const host = Object.assign(new EventTarget(), {
    setTimeout, clearTimeout,
    __nessieNativeShell: { fileExport: true },
    ReactNativeWebView: { postMessage: (data: string) => {
      const message = JSON.parse(data) as (typeof messages)[number]
      messages.push(message)
      if (message.action === 'cancel') return
      queueMicrotask(() => host.dispatchEvent(new CustomEvent('nessie:native-file-export-result', { detail: {
        id: message.id, step: message.step, outcome: message.action === 'finish' ? 'finished' : 'ready',
      } })))
    } },
  })
  Object.assign(globalThis, { window: host })
  t.after(() => { Reflect.deleteProperty(globalThis, 'window') })
  // An issuer series such as "J/" numbers its documents with a path separator.
  await saveDownloadBlob(new Blob(['%PDF-synthetic'], { type: 'application/pdf' }), 'J/000001.pdf', context)
  assert.equal(messages[0]?.filename, 'J-000001.pdf')
  assert.equal(messages.at(-2)?.action, 'finish')
})

test('every accountant export freezes the records as they stand, including after a lost response', async t => {
  admit()
  t.after(retireTeamContent)
  deviceStorage(t)
  const keys: string[] = []
  let lose = true
  const api = { post: async (_path: string, body: { key: string }) => {
    keys.push(body.key)
    // The server may have saved the first snapshot although the browser never heard back.
    if (lose) { lose = false; throw new TypeError('Load failed') }
    return { key: body.key, resultId: crypto.randomUUID() }
  } } as unknown as ApiClient
  await assert.rejects(freezeCashReport(api, period, () => true), TypeError)
  const saved = await freezeCashReport(api, period, () => true)
  assert.notEqual(keys[1], keys[0], 'a reused key would hand back the earlier snapshot after the records changed')
  assert.equal(saved.key, keys[1])
})

test('a saved export is reported even when the page read lapsed while it was saving', async t => {
  admit()
  t.after(retireTeamContent)
  deviceStorage(t)
  let reading = true
  const api = { post: async (_path: string, body: { key: string }) => {
    reading = false
    return { key: body.key, resultId: crypto.randomUUID() }
  } } as unknown as ApiClient
  await assert.doesNotReject(freezeCashReport(api, period, () => reading))
  await assert.rejects(freezeCashReport(api, period, () => false), /unavailable/)
})

test('a team change while an export is saving still refuses its result', async t => {
  admit()
  t.after(retireTeamContent)
  deviceStorage(t)
  const api = { post: async (_path: string, body: { key: string }) => {
    admit()
    return { key: body.key, resultId: crypto.randomUUID() }
  } } as unknown as ApiClient
  await assert.rejects(freezeCashReport(api, period, () => true), { name: 'AbortError' })
})

test('native split ZIP pieces reassemble exactly across stream boundaries and preserve the exact-limit ZIP', async () => {
  const { nativeArchiveParts } = await import('../src/facades/finance-cash-reports/package-download')
  for (const text of ['abcd', 'abcde', 'abcdefghijkl']) {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of [text.slice(0, 2), text.slice(2)]) c.enqueue(new TextEncoder().encode(chunk))
        c.close()
      },
    })
    const pieces = []
    for await (const part of nativeArchiveParts(new Response(stream), 4)) pieces.push(part)
    assert.ok(pieces.every(p => p.blob.size <= 4))
    assert.equal(pieces.length, Math.ceil(text.length / 4))
    assert.ok(pieces.every((p, i) => p.last === (i === pieces.length - 1)))
    assert.equal((await Promise.all(pieces.map(p => p.blob.text()))).join(''), text)
  }
})
