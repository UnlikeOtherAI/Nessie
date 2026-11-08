import assert from 'node:assert/strict'
import test from 'node:test'
import { listXeroConnections } from '../src/index.js'
import { createXeroDouble, ACCESS_TOKEN, TENANT_ID } from './xero-double.js'

test('canonical connection sender retains provider reauthorisation identity without inventing it', async () => {
  const identity = { id: '11111111-1111-4111-8111-111111111111',
    createdDateUtc: '2026-10-01T00:00:00Z', updatedDateUtc: '2026-11-08T00:00:00Z' }
  const valid = createXeroDouble(() => ({ json: [{ tenantId: TENANT_ID, tenantName: 'Synthetic books',
    tenantType: 'ORGANISATION', ...identity }] }))
  const result = await listXeroConnections({ accessToken: ACCESS_TOKEN, http: valid.http })
  assert.equal(result.kind, 'listed')
  if (result.kind === 'listed') assert.deepEqual(result.connections[0]?.identity, identity)
  assert.equal(valid.requests[0]?.url, 'https://api.xero.com/connections')
  assert.equal(valid.requests[0]?.headers['xero-tenant-id'], undefined)
  for (const bad of [{ id: 'not-a-guid' }, { updatedDateUtc: '' }, { createdDateUtc: null },
    { tenantType: undefined }]) {
    const fixture = createXeroDouble(() => ({ json: [{ tenantId: TENANT_ID, tenantName: 'Synthetic books',
      tenantType: 'ORGANISATION', ...identity, ...bad }] }))
    const listed = await listXeroConnections({ accessToken: ACCESS_TOKEN, http: fixture.http })
    assert.equal(listed.kind, 'listed')
    if (listed.kind === 'listed') assert.equal(listed.connections[0]?.identity, undefined)
  }
})
