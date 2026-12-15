import assert from 'node:assert/strict'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { OrganizationSsoStatusSchema } from '@nessie/schemas'
import { organizationSsoQueryOptions } from '../src/facades/organization/sso'

test('SSO status retries preserve the manager guard and selected organisation/session identity', async () => {
  let calls = 0
  const api = { get: async (path: string, schema: unknown) => {
    calls += 1
    assert.equal(path, '/api/v1/identity/organizations/current/sso')
    assert.equal(schema, OrganizationSsoStatusSchema)
    return {}
  } } as unknown as ApiClient
  const denied = organizationSsoQueryOptions(api, false, 'org-one', 'person', 'session-one')
  assert.equal(denied.enabled, false)
  await assert.rejects(denied.queryFn(), { code: 'FORBIDDEN' })
  assert.equal(calls, 0)
  const allowed = organizationSsoQueryOptions(api, true, 'org-one', 'person', 'session-one')
  await allowed.queryFn()
  assert.equal(calls, 1)
  assert.notDeepEqual(allowed.queryKey,
    organizationSsoQueryOptions(api, true, 'org-two', 'person', 'session-two').queryKey)
  assert.equal(allowed.staleTime, 0)
})
