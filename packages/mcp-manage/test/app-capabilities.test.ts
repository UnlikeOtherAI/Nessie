import assert from 'node:assert/strict'
import test from 'node:test'
import { McpAuthError, McpProtocolError, McpTransportError } from '@nessie/mcp-client'
import { defaultCapabilityListing, discoverAppCapabilities } from '../src/apps/app-capabilities.js'
import { ENDPOINT, makeFakeManagerFactory, makeListing, descriptors } from './app-capabilities.fixture.js'

/** Discovery sends only advertised listings and never calls a tool. */
test('a clean handshake reports tools, and the advertised listings it actually ran', async () => {
  const { factory, calls } = makeFakeManagerFactory({ listTools: () => descriptors })
  const { listing, calls: listed } = makeListing(
    { resources: true, prompts: true },
    { resources: [{}, {}, {}], prompts: [{}] },
  )

  const result = await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory, capabilityListing: () => listing },
  )

  assert.equal(result.reachable, true)
  assert.equal(result.initializationSuccessful, true)
  assert.equal(result.toolCount, 2)
  assert.equal(result.resourceCount, 3)
  assert.equal(result.promptCount, 1)
  assert.deepEqual(result.descriptors, descriptors)
  assert.equal(result.error, null)
  assert.ok(result.latencyMs >= 0)
  assert.deepEqual(listed, { resources: 1, prompts: 1 })
  assert.equal(calls.closed, 1)
  assert.equal(calls.closedAll, 1)
})

test('an unadvertised listing is answered as 0 from the handshake and never sent', async () => {
  // Sending `resources/list` to a server that never advertised `resources` is
  // how a healthy app ends up with an error on its store card.
  const { factory } = makeFakeManagerFactory({ listTools: () => descriptors })
  const { listing, calls: listed } = makeListing({ resources: false, prompts: false })

  const result = await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory, capabilityListing: () => listing },
  )

  assert.equal(result.resourceCount, 0)
  assert.equal(result.promptCount, 0)
  assert.deepEqual(listed, { resources: 0, prompts: 0 })
})

test('each listing is gated independently — prompts advertised, resources not', async () => {
  const { factory } = makeFakeManagerFactory({ listTools: () => descriptors })
  const { listing, calls: listed } = makeListing(
    { resources: false, prompts: true },
    { prompts: [{}, {}] },
  )

  const result = await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory, capabilityListing: () => listing },
  )

  assert.equal(result.resourceCount, 0)
  assert.equal(result.promptCount, 2)
  assert.deepEqual(listed, { resources: 0, prompts: 1 })
})

test('an advertised listing that fails is undetermined, and does not fail the discovery', async () => {
  const { factory } = makeFakeManagerFactory({ listTools: () => descriptors })
  const { listing } = makeListing(
    { resources: true, prompts: true },
    { resources: new Error('resources/list exploded'), prompts: [{}] },
  )

  const result = await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory, capabilityListing: () => listing },
  )

  assert.equal(result.initializationSuccessful, true)
  assert.equal(result.toolCount, 2)
  assert.equal(result.resourceCount, null, 'unknown, not zero')
  assert.equal(result.promptCount, 1)
  assert.equal(result.error, null)
})

test('a listing adapter that cannot answer leaves the counts null, never guessed as 0', async () => {
  const { factory } = makeFakeManagerFactory({ listTools: () => descriptors })

  const result = await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory, capabilityListing: () => null },
  )

  assert.equal(result.toolCount, 2)
  assert.equal(result.resourceCount, null)
  assert.equal(result.promptCount, null)
})

test('the default adapter reads the handshake and lists what it advertised', async () => {
  // No adapter passed: a production caller must not be able to discover tools
  // and silently nothing else.
  const { factory } = makeFakeManagerFactory({
    listTools: () => descriptors,
    advertised: { tools: true, resources: true, prompts: false },
    resources: [{}, {}, {}, {}],
    prompts: [{}, {}],
  })

  const result = await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory },
  )

  assert.equal(result.resourceCount, 4)
  // Advertised `prompts: false`, so the count comes from the handshake and the
  // two prompts the fake would have returned are never asked for.
  assert.equal(result.promptCount, 0)
})

test('a server that advertised nothing is undetermined, not empty', async () => {
  const listing = defaultCapabilityListing(
    { serverCapabilities: () => null } as unknown as McpClientManager,
    'fake-conn-id' as McpConnectionId,
  )
  assert.equal(listing, null)
})

test('discovery is read-only: it lists, and never calls a tool', async () => {
  const { factory, calls } = makeFakeManagerFactory({ listTools: () => descriptors })
  const { listing } = makeListing({ resources: true, prompts: true })

  await discoverAppCapabilities(
    { transport: 'http', url: ENDPOINT },
    { managerFactory: factory, capabilityListing: () => listing },
  )

  assert.equal(calls.toolsCalled, 0)
})

test('a transport failure is unreachable; an auth or protocol refusal is a server that answered', async () => {
  const cases: ReadonlyArray<[Error, boolean]> = [
    [new McpTransportError('connect ECONNREFUSED'), false],
    [new McpAuthError('401 Unauthorized'), true],
    [new McpProtocolError('invalid params'), true],
  ]
  for (const [error, reachable] of cases) {
    const { factory, calls } = makeFakeManagerFactory({ open: () => Promise.reject(error) })
    const result = await discoverAppCapabilities(
      { transport: 'http', url: ENDPOINT },
      { managerFactory: factory },
    )
    assert.equal(result.reachable, reachable, error.message)
    assert.equal(result.initializationSuccessful, false, error.message)
    assert.equal(result.toolCount, null)
    assert.equal(result.error, error.message)
    // Nothing was opened, so nothing is closed — but the manager is still torn
    // down so a half-dialed transport cannot leak a socket.
    assert.equal(calls.closed, 0)
    assert.equal(calls.closedAll, 1)
  }
})

test('a private-network endpoint is refused before the connection is opened', async () => {
  const { factory, calls } = makeFakeManagerFactory()

  const result = await discoverAppCapabilities(
    { transport: 'http', url: 'http://169.254.169.254/latest/meta-data' },
    { managerFactory: factory },
  )

  assert.equal(calls.opened, 0)
  assert.equal(result.reachable, false)
  assert.equal(result.initializationSuccessful, false)
  assert.match(result.error ?? '', /Private or local network/)
})

test('a handshake that succeeds and then fails to list is initialized but has no counts', async () => {
  for (const listTools of [
    (): Promise<unknown> => Promise.reject(new Error('tools/list timed out')),
    (): unknown => ({ tools: 'not-an-array' }),
  ]) {
    const { factory, calls } = makeFakeManagerFactory({ listTools })
    const result = await discoverAppCapabilities(
      { transport: 'http', url: ENDPOINT },
      { managerFactory: factory },
    )
    assert.equal(result.reachable, true)
    assert.equal(result.initializationSuccessful, true, 'open() resolved, so initialize succeeded')
    assert.equal(result.toolCount, null)
    assert.equal(result.descriptors, null)
    assert.ok(result.error)
    assert.equal(calls.closed, 1, 'the open connection is always closed')
  }
})

