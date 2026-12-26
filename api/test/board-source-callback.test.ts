import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { appReturnUrl, callbackPage, callbackPageCsp } from '../src/routes/board-sources/callback-page.js'

const evaluate = (origin: string | null, hasOpener: boolean) => {
  const messages: unknown[] = [], redirects: string[] = []
  const context = { URLSearchParams, window: {
    opener: hasOpener ? { postMessage: (...args: unknown[]) => messages.push(args) } : null,
    location: { origin: 'https://api.nessie.test', hash: '', replace: (url: string) => redirects.push(url) },
  } }
  const script = callbackPage(true, '', origin).split('<script>')[1]!.split('</script>')[0]!
  vm.runInNewContext(script, context)
  return { messages, redirects }
}

test('callback notifies only the configured admin origin across API/admin origins', () => {
  assert.deepEqual(evaluate('https://app.nessie.test', true).messages.map(value => JSON.parse(JSON.stringify(value))),
    [[{ source: 'nessie-board-source', ok: true }, 'https://app.nessie.test']])
  assert.deepEqual(evaluate('https://app.nessie.test', false).redirects,
    ['https://app.nessie.test/settings/accounts?tab=tickets'])
})

test('missing trusted admin origin never guesses a destination', () => {
  assert.deepEqual(evaluate(null, true), { messages: [], redirects: [] })
  assert.deepEqual(evaluate(null, false), { messages: [], redirects: [] })
})

test('Trello keeps its token in the API popup and waits for its original opener to confirm', async () => {
  const adminOrigin = 'https://tenant.nessie.test'
  const apiOrigin = 'https://api.nessie.test'
  const messages: { data: Record<string, unknown>; origin: string }[] = []
  const requests: { target: string; body: string }[] = []
  const opener = { postMessage(data: Record<string, unknown>, origin: string) { messages.push({ data, origin }) } }
  type Listener = (event: { data: unknown; origin: string; source: unknown }) => void
  let listener: Listener | undefined
  let cleared = false
  const context = {
    crypto: globalThis.crypto, URLSearchParams, Uint8Array, TextEncoder,
    window: { opener, location: { origin: apiOrigin, pathname: '/callback', search: '?state=test-state',
      hash: '#token=synthetic-provider-value' },
      addEventListener: (_: string, fn: Listener) => { listener = fn },
      removeEventListener: () => { listener = undefined } },
    history: { replaceState: () => { cleared = true } },
    document: { getElementById: () => ({ textContent: '' }) },
    fetch: async (target: string, options: { body: string }) => {
      requests.push({ target, body: options.body })
      return { ok: true }
    },
  }
  const script = callbackPage(false, '', adminOrigin, true).split('<script>')[1]!.split('</script>')[0]!
  vm.runInNewContext(script, context)
  assert.ok(cleared)
  for (let i = 0; i < 100 && !listener; ++i) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(listener)
  const { origin, data } = messages[0]!
  assert.equal(origin, adminOrigin)
  assert.deepEqual(Object.keys(data).sort(), ['challenge', 'source'])
  const confirmation = { source: 'nessie-board-confirmed', challenge: data.challenge, ok: true }
  listener({ source: opener, origin: 'https://unrelated.test', data: confirmation })
  listener({ source: {}, origin: adminOrigin, data: confirmation })
  assert.equal(requests.length, 0)
  listener({ source: opener, origin: adminOrigin, data: confirmation })
  assert.equal(requests[0]?.target, '/api/v1/tasks/board-sources/connections/trello/redeem')
  const body = JSON.parse(requests[0]!.body)
  assert.equal(body.token, 'synthetic-provider-value')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.proof))
  assert.equal(Buffer.from(hash).toString('hex'), data.challenge)
  assert.ok(!JSON.stringify(messages).includes(body.token))
  assert.ok(!JSON.stringify(messages).includes(body.proof))
})

test('an invalid callback removes provider parameters before leaving an error on screen', () => {
  let cleanPath: string | undefined
  const script = callbackPage(false, 'Sign-in expired.').split('<script>')[1]!.split('</script>')[0]!
  vm.runInNewContext(script, { window: { opener: null,
    location: { pathname: '/callback', search: '?state=expired', hash: '#token=fixture' } },
    history: { replaceState: (_data: unknown, _title: string, path: string) => { cleanPath = path } } })
  assert.equal(cleanPath, '/callback')
})

test('an app sign-in returns to the app with its own state and only the outcome', () => {
  const state = '3f1c9a52-6c1e-4d0a-9b7e-1d2f3a4b5c6d'
  const appReturn = appReturnUrl({ app: 'nessie', transport: 'session', state })
  const redirects: string[] = []
  const context = { URLSearchParams, window: {
    opener: null,
    location: { search: '', hash: '', pathname: '/callback', replace: (url: string) => redirects.push(url) },
  } }
  const page = callbackPage(true, '', 'https://app.nessie.test', false, undefined, true, appReturn)
  vm.runInNewContext(page.split('<script>')[1]!.split('</script>')[0]!, context)
  assert.deepEqual(redirects, [`${appReturn}&connected=trello`])
  assert.equal(new URL(redirects[0]!).searchParams.get('state'), state)
})

test('callback HTML carries no inline style attribute and emits a strict hash-pinned CSP', () => {
  const html = callbackPage(true, '', 'https://app.nessie.test')
  assert.ok(!html.includes('style="'))
  const styleBody = html.split('<style>')[1]!.split('</style>')[0]!
  const scriptBody = html.split('<script>')[1]!.split('</script>')[0]!
  const styleHash = createHash('sha256').update(styleBody).digest('base64')
  const scriptHash = createHash('sha256').update(scriptBody).digest('base64')
  const csp = callbackPageCsp(html)
  assert.ok(csp.includes("default-src 'none'"))
  assert.ok(csp.includes(`style-src 'sha256-${styleHash}'`))
  assert.ok(csp.includes(`script-src 'sha256-${scriptHash}'`))
  assert.ok(csp.includes("frame-ancestors 'none'"))
  assert.ok(!csp.includes('unsafe-inline'))
})
