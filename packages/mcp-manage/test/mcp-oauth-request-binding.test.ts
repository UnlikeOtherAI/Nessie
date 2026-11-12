import assert from 'node:assert/strict'
import test from 'node:test'

import {
  connectingOAuthRequestWhere,
  oauthRequestWhere,
} from '../src/mcp-oauth-request-binding.js'
import type { OAuthStateRecord } from '../src/mcp-oauth-state.js'

const record: OAuthStateRecord = {
  actorId: 'user-1', expiresAt: Date.now() + 60_000, instanceId: 'instance-1',
  mode: 'dynamic', organizationId: 'org-1', redirectUri: 'https://example.com/callback',
}

test('a callback is restricted to the exact card attempt that minted its state', () => {
  const bound = { ...record, requestBinding: { requestId: 'request-1', attemptRevision: 7 } }
  assert.deepEqual(connectingOAuthRequestWhere(bound), {
    id: 'request-1', connectAttemptRevision: 7,
    organizationId: 'org-1', requestedByUserId: 'user-1',
    OR: [{ mcpInstanceId: null }, { mcpInstanceId: 'instance-1' }], status: 'connecting',
  })
  assert.deepEqual(oauthRequestWhere(bound), {
    id: 'request-1', connectAttemptRevision: 7,
    organizationId: 'org-1', requestedByUserId: 'user-1',
    OR: [{ mcpInstanceId: null }, { mcpInstanceId: 'instance-1' }],
  })
})

test('ordinary Apps OAuth remains scoped to its instance and actor', () => {
  assert.deepEqual(connectingOAuthRequestWhere(record), {
    mcpInstanceId: 'instance-1', organizationId: 'org-1',
    OR: [{ mcpInstanceId: null }, { mcpInstanceId: 'instance-1' }],
    requestedByUserId: 'user-1', status: 'connecting',
  })
})
