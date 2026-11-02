import assert from 'node:assert/strict'
import test from 'node:test'
import { withBoardSourceAuthority } from '../src/connection-authority.js'
import { sourceFetch, sourceFetchStream } from '../src/http.js'
import type { BoardSourceAdapter, ConnectionContext } from '../src/adapter.js'

const context: ConnectionContext = { connectionId: 'connection', organizationId: 'org', ownerUserId: 'owner',
  provider: 'linear', externalAccountId: 'account', externalTenantId: '', credential: { accessToken: 'fixture', scopes: [] } }

test('provider execution requires original connection admission and does not replace the captured epoch', async () => {
  let network = 0, checks = 0, revoked = false
  const adapter = withBoardSourceAuthority({ listContainers: async () => { network += 1;
    return [] } } as BoardSourceAdapter)
  await assert.rejects(adapter.listContainers(context), /original authority required/)
  assert.equal(network, 0)
  const admitted = { ...context, assertCurrent: async () => { checks += 1; if (revoked) throw new Error('revoked') } }
  await adapter.listContainers(admitted)
  assert.equal(checks, 2)
  assert.equal(network, 1)
  revoked = true
  await assert.rejects(adapter.listContainers(admitted), /revoked/)
  assert.equal(network, 1)
})

test('a result received after source revocation is not accepted as current provider state', async () => {
  let revoked = false
  const adapter = withBoardSourceAuthority({ listContainers: async () => { revoked = true;
    return [] } } as BoardSourceAdapter)
  await assert.rejects(adapter.listContainers({ ...context,
    assertCurrent: async () => { if (revoked) throw new Error('revoked') } }), /revoked/)
})

test('buffered and streaming HTTP refuse an expired source before resolving or dialing any provider', async () => {
  for (const read of [sourceFetch, sourceFetchStream]) {
    await assert.rejects(read({ url: 'https://api.linear.app/fixture', allowedHosts: ['api.linear.app'],
      assertCurrent: async () => { throw new Error('original grant expired') } }), /original grant expired/)
  }
})
