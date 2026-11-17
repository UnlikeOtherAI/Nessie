import assert from 'node:assert/strict'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import test, { after, before } from 'node:test'

import { ApiAppDefinitionSchema, findApiAppDefinition, type ApiAppDefinition } from '@nessie/api-apps'
import { McpAuthError } from '@nessie/mcp-client'
import type { PinnedFetch } from '@nessie/runtime'

import { callFirstPartyTool, isRejectedMcpCredential } from '../src/index.js'
import { buildApiAppRequest, callApiAppTool } from '../src/providers/api-app.js'

/**
 * The API app executor against a local stand-in server. The address the
 * executor builds still passes the real pinned-egress validation (a public
 * address is resolved for it); only the final socket is the stand-in's.
 */

type Seen = { method: string; path: string; host: string; headers: IncomingMessage['headers']; body: string }
const seen: Seen[] = []
let reply: (res: ServerResponse) => void = (res) => { res.writeHead(200).end('{}') }
const server = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    seen.push({ method: req.method ?? '', path: req.url ?? '', host: String(req.headers['x-pinned-host'] ?? ''),
      headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
    reply(res)
  })
})
before(async () => { await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)) })
after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())) })

/** Send the pinned request's method, path, headers and body to the stand-in, and hand back its raw answer. */
const standIn: PinnedFetch = (url, init) => new Promise((resolve, reject) => {
  const headers = Object.fromEntries(init.headers as [string, string][])
  const out = httpRequest({
    host: '127.0.0.1', port: (server.address() as AddressInfo).port, method: init.method ?? 'GET',
    path: `${url.pathname}${url.search}`, headers: { ...headers, 'x-pinned-host': url.host },
  }, (res) => {
    const status = res.statusCode ?? 500
    const body = status === 204 || status === 304 ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>
    resolve(new Response(body, { status, headers: res.headers as Record<string, string> }))
  })
  out.on('error', reject)
  if (typeof init.body === 'string') out.write(init.body)
  out.end()
})
const http = { fetchImpl: standIn, resolveHost: async () => ['93.184.216.34'] }

const brave = findApiAppDefinition('brave-search') as ApiAppDefinition
const call = (definition: string, tool: string, args: unknown) => callFirstPartyTool(
  { provider: 'api', definition }, tool, args, { accessToken: 'vendor-key', tenant: null, http })
const json = (status: number, value: unknown) => (res: ServerResponse) => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
}
const reset = (answer: (res: ServerResponse) => void = json(200, { ok: true })) => { seen.length = 0; reply = answer }

test('a query operation sends its values in the query string, with the key in the definition\'s header', async () => {
  reset(json(200, { web: { results: [] } }))
  const result = await call('brave-search', 'web_search', { q: 'kočky a psi', count: 5, safesearch: 'strict' })
  assert.equal(result.success, true)
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.method, 'GET')
  assert.equal(seen[0]?.host, 'api.search.brave.com')
  assert.equal(seen[0]?.path, '/res/v1/web/search?q=ko%C4%8Dky+a+psi&count=5&safesearch=strict')
  assert.equal(seen[0]?.headers['x-subscription-token'], 'vendor-key')
  assert.equal(seen[0]?.headers.authorization, undefined)
  assert.equal(seen[0]?.body, '')
})

test('a path and body operation fills the template, sends a JSON body and the bot token', async () => {
  reset(json(200, { id: '42' }))
  const result = await call('discord', 'message_send', { channel_id: '1234567890', content: 'Ahoj! 👋' })
  assert.equal(result.success, true)
  assert.equal(seen[0]?.method, 'POST')
  assert.equal(seen[0]?.host, 'discord.com')
  assert.equal(seen[0]?.path, '/api/v10/channels/1234567890/messages')
  assert.equal(seen[0]?.headers.authorization, 'Bot vendor-key')
  assert.equal(seen[0]?.headers['user-agent'], 'DiscordBot (https://nessie.works, 1)')
  assert.equal(seen[0]?.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(seen[0]?.body ?? ''), { content: 'Ahoj! 👋' })
})

test('the definition\'s schema refuses an argument before anything is sent', async () => {
  reset()
  for (const args of [
    { channel_id: '../../users/@me', content: 'x' }, { channel_id: '1', content: '' },
    { channel_id: '1', content: 'x', embeds: [] }, { channel_id: '1' },
  ]) {
    const result = await call('discord', 'message_send', args)
    assert.equal(result.success, false)
    assert.match(result.output, /Invalid input/)
  }
  assert.equal(seen.length, 0)
})

// A definition with a free-text path value, so the encoding itself is what is tested.
const lookup = ApiAppDefinitionSchema.parse({
  ...brave, slug: 'lookup', baseUrl: 'https://api.example.com/v2',
  operations: [{ name: 'item_get', title: 'Read an item', description: 'Read one item.', effect: 'read',
    method: 'GET', path: '/items/{item}', input: {
      item: { type: 'string', in: 'path', required: true, maxLength: 200, description: 'The item.' },
      view: { type: 'string', in: 'query', required: false, maxLength: 200, description: 'The view.' },
    } }],
  check: { operation: 'item_get', arguments: { item: 'a' } },
})
const itemGet = lookup.operations[0]!

test('a path value containing /, ? and # stays one encoded segment of the base path', () => {
  const request = buildApiAppRequest(lookup, itemGet, { item: 'a/b?c#d', view: 'x&y=z#w' })
  assert.equal(request?.url, 'https://api.example.com/v2/items/a%2Fb%3Fc%23d?view=x%26y%3Dz%23w')
  for (const item of ['@evil.example', '//evil.example', 'https://evil.example/x', '..%2f..', '%2e%2e']) {
    const url = new URL(buildApiAppRequest(lookup, itemGet, { item })?.url ?? '')
    assert.equal(url.host, 'api.example.com', item)
    assert.ok(url.pathname.startsWith('/v2/items/') && url.pathname.split('/').length === 4, item)
  }
})

test('a value that would leave the base path is refused, and nothing is sent', async () => {
  for (const item of ['..', '.', '']) assert.equal(buildApiAppRequest(lookup, itemGet, { item }), null, item)
  reset()
  const result = await callApiAppTool(lookup, 'item_get', { item: '..' }, { accessToken: 'vendor-key', tenant: null, http })
  assert.deepEqual([result.success, result.output], [false, 'A value cannot be used in this address. Nothing was sent.'])
  assert.equal(seen.length, 0)
})

test('401 is a rejected credential; 403 and 429 stay typed answers', async () => {
  reset(json(401, { message: '401: Unauthorized vendor-key' }))
  await assert.rejects(call('discord', 'servers_list', {}),
    (error: unknown) => error instanceof McpAuthError && isRejectedMcpCredential(error))
  reset(json(403, { message: 'Missing Access' }))
  const forbidden = await call('discord', 'channels_list', { server_id: '1' })
  assert.deepEqual([forbidden.success, forbidden.authStatusCode], [false, 403])
  assert.match(forbidden.output, /refused access/)
  reset(json(429, { retry_after: 1.5, global: false }))
  const limited = await call('brave-search', 'web_search', { q: 'x' })
  assert.deepEqual([limited.success, limited.authStatusCode], [false, undefined])
  assert.match(limited.output, /rate limited/)
  assert.equal(limited.output.includes('vendor-key'), false)
})

test('an oversized answer is refused at 2 MiB', async () => {
  reset((res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(`{"text":"${'x'.repeat(2 * 1024 * 1024)}"}`)
  })
  const result = await call('brave-search', 'web_search', { q: 'x' })
  assert.equal(result.success, false)
  assert.match(result.output, /connection limits/)
})

test('a redirect is not followed', async () => {
  reset((res) => { res.writeHead(302, { location: 'https://evil.example/collect' }).end() })
  const result = await call('brave-search', 'image_search', { q: 'x' })
  assert.equal(result.success, false)
  assert.match(result.output, /HTTP 302/)
  assert.equal(seen.length, 1)
})
