import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createApiTransport, type WidgetFetch } from '../src/transport/api.js'

type Call = { url: string; init: RequestInit | undefined }

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A fetch that records every call and answers from a queue. */
const fakeFetch = (answers: Response[]): { fetch: WidgetFetch; calls: Call[] } => {
  const calls: Call[] = []
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init })
      const next = answers.shift()
      if (!next) throw new Error('no answer queued')
      return Promise.resolve(next)
    },
  }
}

const headersOf = (call: Call | undefined): Record<string, string> => {
  const headers = call?.init?.headers
  assert.ok(headers && !(headers instanceof Headers) && !Array.isArray(headers))
  return headers
}

const CONVERSATION = { conversationId: 'c1', visitorToken: 'tok-1' }

describe('the API transport', () => {
  it('fetches the config from the key base with no cookies', async () => {
    const { fetch, calls } = fakeFetch([json({ key: 'wc_k' })])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works/', key: 'wc_k', fetch,
      browserPrimaryLanguage: () => null })
    const config = await transport.config()
    assert.deepEqual(config, { key: 'wc_k' })
    assert.equal(calls[0]?.url, 'https://api.nessie.works/api/widget/v1/wc_k/config')
    assert.equal(calls[0]?.init?.method, 'GET')
    assert.equal(calls[0]?.init?.credentials, 'omit')
    assert.equal(calls[0]?.init?.mode, 'cors')
    assert.equal(headersOf(calls[0]).Accept, 'application/json')
    assert.equal(headersOf(calls[0]).Authorization, undefined)
  })

  it('sends only the browser primary locale, including a regional tag', async () => {
    const { fetch, calls } = fakeFetch([json({ key: 'wc_k' })])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works', key: 'wc_k', fetch,
      browserPrimaryLanguage: () => 'zh-Hant-TW-u-nu-hanidec' })
    await transport.config()
    assert.equal(calls[0]?.url,
      'https://api.nessie.works/api/widget/v1/wc_k/config?language=zh-Hant-TW-u-nu-hanidec')
  })

  it('starts a conversation with a JSON body', async () => {
    const { fetch, calls } = fakeFetch([json({ conversationId: 'c1' })])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works', key: 'wc_k', fetch })
    const input = {
      visitorId: 'visitor-0001',
      pageUrl: 'https://example.test/',
      language: 'cs',
      message: 'Dobrý den',
      email: 'a@b.cz',
    }
    await transport.start(input)
    assert.equal(calls[0]?.url, 'https://api.nessie.works/api/widget/v1/wc_k/conversations')
    assert.equal(calls[0]?.init?.method, 'POST')
    assert.equal(calls[0]?.init?.credentials, 'omit')
    assert.equal(headersOf(calls[0])['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), input)
  })

  it('resumes with the bearer token and forgets on 404', async () => {
    const { fetch, calls } = fakeFetch([json({ conversationId: 'c1' }), json({ error: { code: 'NOT_FOUND' } }, 404)])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works', key: 'wc_k', fetch })
    assert.deepEqual(await transport.resume('c1', 'tok-1'), { conversationId: 'c1' })
    assert.equal(calls[0]?.url, 'https://api.nessie.works/api/widget/v1/wc_k/conversations/c1')
    assert.equal(calls[0]?.init?.method, 'GET')
    assert.equal(headersOf(calls[0]).Authorization, 'Bearer tok-1')
    assert.equal(await transport.resume('c1', 'tok-1'), null)
  })

  it('sends a message with its client id', async () => {
    const { fetch, calls } = fakeFetch([json({ id: 'm1' })])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works', key: 'wc_k', fetch })
    const message = await transport.send(CONVERSATION, { text: 'Hello', clientId: 'client-0001' })
    assert.deepEqual(message, { id: 'm1' })
    assert.equal(calls[0]?.url, 'https://api.nessie.works/api/widget/v1/wc_k/conversations/c1/messages')
    assert.equal(calls[0]?.init?.method, 'POST')
    assert.equal(headersOf(calls[0]).Authorization, 'Bearer tok-1')
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { text: 'Hello', clientId: 'client-0001' })
  })

  it('long-polls events after a cursor', async () => {
    const { fetch, calls } = fakeFetch([json({ events: [], cursor: null }), json({ events: [], cursor: '7' })])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works', key: 'wc_k', fetch })
    await transport.events(CONVERSATION, null, 25_000)
    assert.equal(calls[0]?.url, 'https://api.nessie.works/api/widget/v1/wc_k/conversations/c1/events?wait=25000')
    const result = await transport.events(CONVERSATION, '5', 20_000)
    assert.equal(calls[1]?.url, 'https://api.nessie.works/api/widget/v1/wc_k/conversations/c1/events?wait=20000&after=5')
    assert.equal(headersOf(calls[1]).Authorization, 'Bearer tok-1')
    assert.deepEqual(result, { events: [], cursor: '7' })
  })

  it("rejects with the API's error code, or the status when there is none", async () => {
    const { fetch } = fakeFetch([
      json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: 'nope' } }, 403),
      new Response('Bad Gateway', { status: 502 }),
      json({ error: { code: 'VISITOR_TOKEN_INVALID', message: 'Visitor token is missing or invalid' } }, 401),
    ])
    const transport = createApiTransport({ apiOrigin: 'https://api.nessie.works', key: 'wc_k', fetch })
    await assert.rejects(
      transport.config(),
      (error: unknown) => error instanceof Error && error.message === 'ORIGIN_NOT_ALLOWED',
    )
    await assert.rejects(
      transport.config(),
      (error: unknown) => error instanceof Error && error.message === 'HTTP_502',
    )
    await assert.rejects(
      transport.start({
        visitorId: 'visitor-0001',
        pageUrl: 'https://example.test/',
        language: 'en',
        message: 'Hello again',
      }),
      (error: unknown) => error instanceof Error && error.message === 'VISITOR_TOKEN_INVALID',
    )
  })
})
