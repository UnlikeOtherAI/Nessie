import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'

import { guardedFetch, isApiAddress, type GuardedInit, type Transport } from './guarded-fetch'

type Seen = { authorization: string | undefined; body: string; method: string; path: string; server: string }

const BEARER = 'Bearer session-token'
const seen: Seen[] = []
let api = ''
let store = ''

const read = async (request: IncomingMessage): Promise<string> => {
  let body = ''
  for await (const chunk of request) body += String(chunk)
  return body
}

/** `/to/<status>/<address>` redirects there. Anything else answers with its own path. */
const serve = async (server: string): Promise<{ origin: string; server: Server }> => {
  const listening = createServer((request, response) => {
    void read(request).then(body => {
      const path = request.url ?? ''
      seen.push({ authorization: request.headers.authorization, body, method: request.method ?? '', path, server })
      const [, status, target] = /^\/to\/(\d+)\/(.*)$/.exec(path) ?? []
      if (status && target) response.writeHead(Number(status), { location: decodeURIComponent(target) })
      response.end(status ? 'moved' : path)
    })
  })
  await new Promise<void>(resolve => listening.listen(0, '127.0.0.1', resolve))
  return { origin: `http://127.0.0.1:${(listening.address() as AddressInfo).port}`, server: listening }
}

const servers: Server[] = []
before(async () => {
  for (const name of ['api', 'store']) {
    const { origin, server } = await serve(name)
    servers.push(server)
    if (name === 'api') api = origin
    else store = origin
  }
})
beforeEach(() => { seen.length = 0 })
after(() => { for (const server of servers) server.close() })

/**
 * The least careful system there could be: told to follow, it sends every header to every server. iOS decides
 * this outside Expo's source, so the guard may not count on better.
 */
const careless = async (url: string, init: Omit<GuardedInit, 'redirect'> & { redirect: RequestRedirect }) => {
  const { body, headers, method, signal } = init
  const response = await fetch(url, { body, headers, method, redirect: 'manual', signal })
  const location = init.redirect === 'follow' ? response.headers.get('location') : null
  return location ? fetch(new URL(location, url), { headers }) : response
}
const transport: Transport = careless

const request = (init: Partial<GuardedInit> = {}): GuardedInit => ({
  body: null, headers: new Headers({ authorization: BEARER }), method: undefined, redirect: undefined,
  signal: undefined, ...init,
})
const redirectTo = (target: string, status = 302): string => `${api}/to/${status}/${encodeURIComponent(target)}`
const bearers = (): Array<[string, string | undefined]> =>
  seen.map(({ authorization, server }) => [server, authorization])

test('the careless transport leaks the bearer without the guard', async () => {
  await careless(redirectTo(`${store}/file`), { ...request(), redirect: 'follow' })
  assert.deepEqual(bearers(), [['api', BEARER], ['store', BEARER]])
})

test('a redirect to another origin loses the bearer and still answers', async () => {
  const { carried, response } = await guardedFetch(transport, api, redirectTo(`${store}/file?signature=1`), request())
  assert.equal(await response.text(), '/file?signature=1')
  assert.equal(response.redirected, true)
  assert.equal(carried, false)
  assert.deepEqual(bearers(), [['api', BEARER], ['store', undefined]])
})

test('a redirect back to the API does not get the bearer again', async () => {
  const back = `${store}/to/302/${encodeURIComponent(`${api}/again`)}`
  await guardedFetch(transport, api, redirectTo(back), request())
  assert.deepEqual(bearers(), [['api', BEARER], ['store', undefined], ['api', undefined]])
})

test('a redirect within the API keeps the bearer', async () => {
  const { carried } = await guardedFetch(transport, api, redirectTo('/moved'), request())
  assert.equal(carried, true)
  assert.deepEqual(bearers(), [['api', BEARER], ['api', BEARER]])
})

test('a first request to another origin has no bearer', async () => {
  await guardedFetch(transport, api, `${store}/file`, request())
  assert.deepEqual(bearers(), [['store', undefined]])
})

test('the origin is compared, not the start of the address', () => {
  assert.equal(isApiAddress('https://api.example/x', 'https://api.example'), true)
  for (const other of [
    'http://api.example/x', 'https://api.example:8443/x', 'https://api.example.evil.test/x',
    'https://api.example@evil.test/x', 'https://evil.test/https://api.example',
  ]) assert.equal(isApiAddress(other, 'https://api.example'), false, other)
})

test('a redirect keeps or drops the body as the fetch standard says', async () => {
  const post = () => request({ body: 'words', method: 'POST' })
  for (const [status, method, body] of [
    [301, 'GET', ''], [302, 'GET', ''], [303, 'GET', ''], [307, 'POST', 'words'], [308, 'POST', 'words'],
  ] as const) {
    seen.length = 0
    await guardedFetch(transport, api, redirectTo('/moved', status), post())
    assert.deepEqual([seen[1]?.method, seen[1]?.body], [method, body], String(status))
  }
})

test('redirect modes hold, and a loop ends', async () => {
  const manual = await guardedFetch(transport, api, redirectTo('/moved'), request({ redirect: 'manual' }))
  assert.equal(manual.response.status, 302)
  await assert.rejects(guardedFetch(transport, api, redirectTo('/moved'), request({ redirect: 'error' })), TypeError)
  await assert.rejects(guardedFetch(transport, api, redirectTo('file:///etc/hosts'), request()), TypeError)
  const endless: Transport = async url => new Response(null, { status: 302, headers: { location: url } })
  await assert.rejects(guardedFetch(endless, api, `${api}/loop`, request()), /too many times/)
})

test('no error names the bearer or an address', async () => {
  const refused = guardedFetch(transport, api, redirectTo(`${store}/file?signature=1`), request({ redirect: 'error' }))
  await assert.rejects(refused, (error: Error) => !/session-token|signature|127\.0\.0\.1/.test(`${error.stack}`))
})
