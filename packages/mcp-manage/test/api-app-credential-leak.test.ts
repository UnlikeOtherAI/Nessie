import assert from 'node:assert/strict'
import test from 'node:test'

import type { PinnedFetch } from '@nessie/runtime'

import { callFirstPartyTool, probeFirstPartyConnection } from '../src/index.js'
import { createStandIn } from './api-app-stand-in.js'
import { apiAppSource } from './api-app-fixtures.js'

/**
 * A request address that carries the credential (Telegram's
 * `/bot<token>/<method>`) never leaves the executor: no tool result, error,
 * probe answer or log line contains the token, whatever the vendor or the
 * network does. The worker half (usage rows, run records) is in
 * `worker/src/run/mcp-api-app.test.ts`.
 */

const TOKEN = '987654321:AAG-leak_Check-token'
const { seen, http, json, reset } = createStandIn()

/** Everything written to the console while `work` runs. */
type Captured<T> = { value: T | undefined; error: unknown; lines: string[] }
const captureLogs = async <T>(work: () => Promise<T>): Promise<Captured<T>> => {
  const lines: string[] = []
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
  const originals = methods.map((name) => console[name])
  for (const name of methods) console[name] = (...args: unknown[]) => { lines.push(args.map(String).join(' ')) }
  try {
    return { value: await work(), error: undefined, lines }
  } catch (error) {
    return { value: undefined, error, lines }
  } finally {
    methods.forEach((name, index) => { console[name] = originals[index]! })
  }
}

/** Every string an error carries: its message, stack and causes. */
const errorText = (error: unknown): string => {
  const parts: string[] = []
  let current: unknown = error
  while (current instanceof Error) {
    parts.push(current.message, current.stack ?? '', JSON.stringify(current))
    current = current.cause
  }
  return parts.join('\n')
}

const assertNoToken = (label: string, outcome: Awaited<ReturnType<typeof captureLogs>>) => {
  const everything = [JSON.stringify(outcome.value ?? null), errorText(outcome.error), ...outcome.lines].join('\n')
  assert.equal(everything.includes(TOKEN), false, `${label} exposed the token`)
  assert.equal(everything.includes(encodeURIComponent(TOKEN)), false, `${label} exposed the encoded token`)
  assert.equal(everything.includes('api.telegram.org/bot'), false, `${label} exposed the address`)
}

const call = (fetchImpl?: PinnedFetch) => callFirstPartyTool(apiAppSource('telegram'), 'message_send',
  { chat_id: '42', text: 'hello' }, { accessToken: TOKEN, tenant: null, http: fetchImpl ? { ...http, fetchImpl } : http })

test('no vendor answer puts the token into a result, an error or a log line', async () => {
  const answers = [
    ['success', json(200, { ok: true, result: { message_id: 1 } })],
    ['401', json(401, { ok: false, description: `Unauthorized /bot${TOKEN}/sendMessage` })],
    ['403', json(403, { ok: false, description: 'Forbidden: bot was blocked by the user' })],
    ['429', json(429, { ok: false, parameters: { retry_after: 3 } })],
    ['500', json(500, { ok: false, description: `Internal error for bot${TOKEN}` })],
    ['redirect', (res: import('node:http').ServerResponse) => {
      res.writeHead(302, { location: `https://api.telegram.org/bot${TOKEN}/other` }).end()
    }],
    ['invalid json', (res: import('node:http').ServerResponse) => { res.writeHead(200).end(`not json bot${TOKEN}`) }],
    ['oversized', (res: import('node:http').ServerResponse) => {
      res.writeHead(200, { 'content-type': 'application/json' }).end(`{"x":"${'y'.repeat(2 * 1024 * 1024)}"}`)
    }],
  ] as const
  for (const [label, answer] of answers) {
    reset(answer)
    assertNoToken(label, await captureLogs(() => call()))
    assert.equal(seen.length, 1, label)
  }
})

test('a transport failure that quotes the address does not pass it on', async () => {
  const failing: PinnedFetch = async (url) => { throw new Error(`connect ECONNREFUSED ${url.toString()}`, { cause: url }) }
  assertNoToken('transport failure', await captureLogs(() => call(failing)))
  const hanging: PinnedFetch = async (url) => { throw Object.assign(new Error(`aborted ${url.href}`), { name: 'TimeoutError' }) }
  assertNoToken('timeout', await captureLogs(() => call(hanging)))
})

test('the connection check reports a rejected token without the token', async () => {
  reset(json(401, { ok: false, description: 'Unauthorized' }))
  const outcome = await captureLogs(() => probeFirstPartyConnection({
    source: apiAppSource('telegram'),
    instance: { credentialRef: 'secret_telegram', transportConfig: {} },
    secretResolver: { resolve: async () => TOKEN }, http,
  }))
  assert.equal((outcome.value as { ok: boolean }).ok, false)
  assertNoToken('probe', outcome)
})
