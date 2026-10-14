import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { callbackPage } from '../src/routes/board-sources/callback-page.js'
import { resolveAdminOrigin } from '../src/lib/admin-origin.js'

test('Trello clears its fragment and hands off only to the trusted opener, then requires an exact acknowledgement', () => {
  const messages: unknown[] = []
  let listener!: (event: Record<string, unknown>) => void
  let cleared = false, closed = false
  const status = { textContent: '' }
  const opener = { postMessage: (body: unknown, origin: string) => {
    assert.equal(cleared, true)
    messages.push({ body, origin })
  } }
  const page = callbackPage(false, 'Pending', 'https://admin.example', '')
  const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  vm.runInNewContext(script, { URLSearchParams, history: { replaceState: () => { cleared = true } },
    document: { getElementById: () => status }, window: {
      location: { pathname: '/callback', hash: '#state=attempt&token=synthetic-fixture' }, opener,
      addEventListener: (_name: string, callback: typeof listener) => { listener = callback },
      removeEventListener: () => {}, close: () => { closed = true },
    } })
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{ body: {
    source: 'nessie-board-source', phase: 'trello-token', state: 'attempt', token: 'synthetic-fixture',
  }, origin: 'https://admin.example' }])
  const data = { source: 'nessie-board-source', phase: 'trello-result', state: 'attempt', ok: true }
  listener({ source: {}, origin: 'https://admin.example', data })
  listener({ source: opener, origin: 'https://foreign.example', data })
  listener({ source: opener, origin: 'https://admin.example', data: { ...data, state: 'other' } })
  assert.equal(closed, false)
  listener({ source: opener, origin: 'https://admin.example', data })
  assert.equal(closed, true)
  assert.equal(status.textContent, 'Connected. You can close this window.')
})

test('split-origin callback posts only to the trusted admin and echoes its exact attempt', () => {
  const messages: unknown[] = []
  const page = callbackPage(true, 'Connected', 'https://admin.example', 'synthetic-attempt')
  const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  vm.runInNewContext(script, { URLSearchParams, window: {
    location: { origin: 'https://api.example', hash: '' },
    opener: { postMessage: (body: unknown, origin: string) => messages.push({ body, origin }) },
  } })
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{ body: {
    source: 'nessie-board-source', ok: true, state: 'synthetic-attempt',
  }, origin: 'https://admin.example' }])
})

test('callback attempt serialization cannot break out of its script', () => {
  const page = callbackPage(false, 'Error <details>', 'https://admin.example', '</script><script>evil()</script>')
  assert.equal((page.match(/<script>/g) ?? []).length, 1)
  assert.ok(page.includes('Error &lt;details&gt;'))
})

test('admin callback origin is operator-configured and strips paths', () => {
  const old = process.env.NESSIE_ADMIN_PUBLIC_URL
  try {
    process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://admin.example/path'
    assert.equal(resolveAdminOrigin({ mode: 'hosted' }), 'https://admin.example')
    process.env.NESSIE_ADMIN_PUBLIC_URL = 'javascript:alert(1)'
    assert.equal(resolveAdminOrigin({ mode: 'hosted' }), null)
  } finally {
    if (old === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_ADMIN_PUBLIC_URL = old
  }
})
