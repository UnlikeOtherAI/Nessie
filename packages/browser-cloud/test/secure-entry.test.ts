import assert from 'node:assert/strict'
import test from 'node:test'

import { localCdpProviderFromEnv } from '../src/local-cdp-provider.js'
import {
  __testing,
  loadSecureEntryScrub,
  sealSecureEntry,
  SECURE_ENTRY_MASK,
} from '../src/secure-entry.js'
import {
  enterSecureValue,
  inspectSecureField,
  isPasswordInputNode,
  topLevelDocument,
} from '../src/secure-entry-field.js'

/**
 * Secure entry, without a browser or a database: the scrub's matching rules,
 * the sealed value's round trip through the one reader that opens it for the
 * scrub, how a field is told apart and located, the entry's CDP sequence, and
 * the test-only provider refusing to exist outside local mode
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md).
 */

const RING = { activeVersion: 'secure-entry-test', keys: { 'secure-entry-test': 'secure-entry-test-root-material' } }
const { scrubberFor } = __testing

test('the scrub masks every exact occurrence, longest first, and leaves its own mask alone', () => {
  const scrub = scrubberFor(['Canary-1234', 'Canary-12345678'])
  assert.equal(
    scrub('a Canary-12345678 b Canary-1234 c'),
    `a ${SECURE_ENTRY_MASK} b ${SECURE_ENTRY_MASK} c`,
  )
  // Scrubbing scrubbed text changes nothing, even for a value that is part of the mask.
  const nested = scrubberFor(['secure', 'entry'])
  const once = nested('my secure entry here')
  assert.equal(once, `my ${SECURE_ENTRY_MASK} ${SECURE_ENTRY_MASK} here`)
  assert.equal(nested(once), once)
})

test('the scrub escapes a value, so a password full of pattern characters is still exact', () => {
  const value = 'p@$$.w(o)r[d]*+?^{1}|\\'
  const scrub = scrubberFor([value])
  assert.equal(scrub(`x${value}y and pXssXw(o)r`), `x${SECURE_ENTRY_MASK}y and pXssXw(o)r`)
})

test('short passwords and PINs are scrubbed on every exact occurrence', () => {
  const scrub = scrubberFor(['abc', 'abcd'])
  assert.equal(scrub('abc abcd'), `${SECURE_ENTRY_MASK} ${SECURE_ENTRY_MASK}`)
  assert.equal(scrubberFor(['12'])('1212'), `${SECURE_ENTRY_MASK}${SECURE_ENTRY_MASK}`)
})

test('the scrub opens what the press sealed, for its own sessions only', async () => {
  const sealed = sealSecureEntry(RING, 'Canary-sealed-value')
  assert.equal(sealed.keyVersion, 'secure-entry-test')
  assert.equal(Buffer.from(sealed.sealedValue).toString('utf8').includes('Canary'), false, 'sealed, not encoded')
  const asked: unknown[] = []
  const prisma = {
    browserSecretFill: {
      findMany: async (args: { where: unknown }) => {
        asked.push(args.where)
        return [{ sealedValue: sealed.sealedValue }]
      },
    },
  }
  const scrub = await loadSecureEntryScrub(prisma as never, { encryptionSecret: RING, sessionIds: ['session-1'] })
  assert.equal(scrub('url: https://shop.test/?pw=Canary-sealed-value'), `url: https://shop.test/?pw=${SECURE_ENTRY_MASK}`)
  assert.deepEqual(asked, [{ consumedSessionId: { in: ['session-1'] } }])

  // No session, no read at all.
  const none = await loadSecureEntryScrub(prisma as never, { encryptionSecret: RING, sessionIds: [] })
  assert.equal(none('Canary-sealed-value'), 'Canary-sealed-value')
  assert.equal(asked.length, 1)
})

test('a value this deployment cannot open fails closed rather than passing text through', async () => {
  const sealed = sealSecureEntry(RING, 'Canary-other-ring')
  const prisma = { browserSecretFill: { findMany: async () => [{ sealedValue: sealed.sealedValue }] } }
  const other = { activeVersion: 'other', keys: { other: 'a-different-root-material' } }
  await assert.rejects(
    loadSecureEntryScrub(prisma as never, { encryptionSecret: other, sessionIds: ['s'] }),
    /cannot be checked/u,
  )
  await assert.rejects(
    loadSecureEntryScrub(prisma as never, { encryptionSecret: undefined, sessionIds: ['s'] }),
    /cannot be checked/u,
  )
})

test('a password input is the DOM element and its type attribute, never a role', () => {
  assert.equal(isPasswordInputNode({ localName: 'input', attributes: ['type', 'password'] }), true)
  assert.equal(isPasswordInputNode({ nodeName: 'INPUT', attributes: ['type', 'PASSWORD'] }), true)
  assert.equal(isPasswordInputNode({ localName: 'input', attributes: ['type', 'text'] }), false)
  assert.equal(isPasswordInputNode({ localName: 'input', attributes: [] }), false, 'an input with no type is text')
  assert.equal(isPasswordInputNode({ localName: 'input', attributes: ['type', 'password '] }), false)
  assert.equal(isPasswordInputNode({ localName: 'textarea', attributes: ['type', 'password'] }), false)
})

/** A page whose top document holds a password field, a same-site frame, a foreign frame's owner and a shadow root. */
const pageTree = {
  root: {
    nodeType: 9,
    documentURL: 'https://shop.example/login',
    backendNodeId: 1,
    children: [{
      nodeType: 1, localName: 'html', backendNodeId: 2,
      children: [
        { nodeType: 1, localName: 'input', backendNodeId: 10, attributes: ['type', 'password'] },
        { nodeType: 1, localName: 'input', backendNodeId: 11, attributes: ['type', 'text'] },
        {
          nodeType: 1, localName: 'div', backendNodeId: 12,
          shadowRoots: [{
            nodeType: 11, backendNodeId: 13,
            children: [{ nodeType: 1, localName: 'input', backendNodeId: 14, attributes: ['type', 'password'] }],
          }],
        },
        {
          nodeType: 1, localName: 'iframe', backendNodeId: 15,
          contentDocument: {
            nodeType: 9, documentURL: 'https://login.shop.example/frame', backendNodeId: 16,
            children: [{ nodeType: 1, localName: 'input', backendNodeId: 17, attributes: ['type', 'password'] }],
          },
        },
      ],
    }],
  },
}

test('a field is located with the document it lives in, through shadow roots and same-process frames', async () => {
  const cdp = { call: async (method: string) => (method === 'DOM.getDocument' ? pageTree : {}) }
  assert.deepEqual(await inspectSecureField(cdp as never, 10), { kind: 'password', documentUrl: 'https://shop.example/login' })
  assert.deepEqual(await inspectSecureField(cdp as never, 11), { kind: 'not_password' })
  assert.deepEqual(await inspectSecureField(cdp as never, 14), { kind: 'password', documentUrl: 'https://shop.example/login' })
  assert.deepEqual(
    await inspectSecureField(cdp as never, 17),
    { kind: 'password', documentUrl: 'https://login.shop.example/frame' },
    'a subdomain frame is the same process and a different origin: the caller refuses it by origin',
  )
  assert.deepEqual(await inspectSecureField(cdp as never, 99), { kind: 'missing' })
})

test('the top-level document is the frame tree’s root, with its loader', async () => {
  const cdp = {
    call: async () => ({ frameTree: { frame: { id: 'f', loaderId: 'L1', url: 'https://shop.example/login' } } }),
  }
  assert.deepEqual(await topLevelDocument(cdp as never), { loaderId: 'L1', url: 'https://shop.example/login' })
})

test('an entry focuses, selects what the field held, and inserts once', async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const cdp = {
    call: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push({ method, params })
      return {}
    },
  }
  await enterSecureValue(cdp as never, 10, 'Canary-typed')
  assert.deepEqual(calls.map((call) => call.method), [
    'DOM.focus', 'Input.dispatchKeyEvent', 'Input.dispatchKeyEvent', 'Input.insertText',
  ])
  assert.deepEqual(calls[0]?.params, { backendNodeId: 10 })
  assert.deepEqual(calls[1]?.params.commands, ['selectAll'])
  assert.equal(calls[1]?.params.modifiers, undefined, 'no platform shortcut is pressed')
  assert.deepEqual(calls[3]?.params, { text: 'Canary-typed' })
})

test('the test CDP provider exists only in local mode, outside production, on a loopback browser socket', () => {
  const endpoint = 'ws://127.0.0.1:9333/devtools/browser/0b1c2d3e'
  assert.equal(localCdpProviderFromEnv({ env: {}, mode: 'hosted' }), null, 'unset is off, in any mode')
  const provider = localCdpProviderFromEnv({ env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: endpoint }, mode: 'local' })
  assert.ok(provider?.clientFactory && provider.connect)
  for (const mode of ['hosted', 'selfHosted'] as const) {
    assert.throws(
      () => localCdpProviderFromEnv({ env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: endpoint }, mode }),
      /honoured only in local mode/u,
    )
  }
  assert.throws(
    () => localCdpProviderFromEnv({
      env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: endpoint, NODE_ENV: 'production' }, mode: 'local',
    }),
    /production build/u,
  )
  for (const bad of [
    'wss://connect.browserbase.com/devtools/browser/x',
    'ws://10.0.0.5:9333/devtools/browser/x',
    'http://127.0.0.1:9333',
    'ws://127.0.0.1/devtools/browser/x',
    'ws://127.0.0.1:9333/devtools/page/x',
  ]) {
    assert.throws(
      () => localCdpProviderFromEnv({ env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: bad }, mode: 'local' }),
      /must be a Chrome browser WebSocket on loopback/u,
      bad,
    )
  }
})

test('the test CDP provider dials its own endpoint and nothing else', async () => {
  const provider = localCdpProviderFromEnv({
    env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: 'ws://127.0.0.1:9333/devtools/browser/0b1c2d3e' },
    mode: 'local',
  })
  await assert.rejects(provider!.connect!('wss://connect.browserbase.com/x'), /not the configured endpoint/u)
  await assert.rejects(provider!.connect!('ws://127.0.0.1:9333/devtools/browser/another'), /not the configured endpoint/u)
})
