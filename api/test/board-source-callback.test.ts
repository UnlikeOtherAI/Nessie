import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { callbackPage } from '../src/routes/board-sources/callback-page.js'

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
