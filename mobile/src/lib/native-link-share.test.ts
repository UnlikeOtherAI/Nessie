import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNativeLinkSharer, linkShareRequestId, linkShareResultScript, nativeLinkShareContent, parseLinkShareMessage } from './native-link-share'

const origin = 'https://app.nessie.works'
const message = { type: 'nessie:share-link', id: 'request-1', title: 'Smlouva.pdf',
  url: `${origin}/team/knowledge-base/spaces/space-1?pageId=page-1` } as const

test('document sharing validates source, URL and bounded payload before the OS sheet', () => {
  assert.deepEqual(parseLinkShareMessage(message, `${origin}/team`, origin), message)
  for (const url of ['javascript:alert(1)', `${origin}/login?token=secret`,
    'https://attacker.test/knowledge-base/spaces/s?pageId=p',
    `https://user:password@app.nessie.works/knowledge-base/spaces/s?pageId=p`,
    `${message.url}&token=secret`, `${message.url}&pageId=other`, `${message.url}#secret`]) {
    assert.equal(parseLinkShareMessage({ ...message, url }, origin, origin), null)
  }
  assert.equal(parseLinkShareMessage(message, 'https://attacker.test', origin), null)
  assert.equal(linkShareRequestId(message, 'https://attacker.test', origin), null)
  assert.equal(linkShareRequestId({ ...message, url: 'invalid' }, origin, origin), message.id)
  assert.equal(parseLinkShareMessage({ ...message, title: 'x'.repeat(501) }, origin, origin), null)
})

test('sharing reports dismissal, failure and rejects concurrent sheets', async () => {
  const results: string[] = []
  let finish: (value: 'dismissed') => void = () => undefined
  const sharer = createNativeLinkSharer(() => new Promise(resolve => { finish = resolve }),
    (id, outcome) => results.push(`${id}:${outcome}`))
  const first = sharer.receive(message)
  await sharer.receive({ ...message, id: 'second' })
  finish('dismissed')
  await first
  assert.deepEqual(results, ['second:failed', 'request-1:dismissed'])
  const failed = createNativeLinkSharer(async () => { throw new Error('OS error') },
    (_, outcome) => results.push(outcome))
  await failed.receive(message)
  assert.equal(results.at(-1), 'failed')
})

test('retired documents receive no stale acknowledgement', async () => {
  let finish: (value: 'opened') => void = () => undefined
  const results: string[] = []
  const sharer = createNativeLinkSharer(() => new Promise(resolve => { finish = resolve }),
    (_, outcome) => results.push(outcome))
  const pending = sharer.receive(message)
  sharer.retire()
  finish('opened')
  await pending
  assert.deepEqual(results, [])
  const events: unknown[] = []
  new Function('window', 'CustomEvent', linkShareResultScript(message.id, 'opened'))(
    { dispatchEvent: (event: unknown) => events.push(event) },
    class { constructor(readonly type: string, readonly detail: unknown) {} },
  )
  assert.equal(events.length, 1)
})

test('native share payload preserves the document name on both operating systems', () => {
  assert.deepEqual(nativeLinkShareContent(message, 'ios'), { message: message.title, url: message.url })
  assert.deepEqual(nativeLinkShareContent(message, 'android'), {
    title: message.title, message: `${message.title}\n${message.url}`,
  })
})
