import assert from 'node:assert/strict'
import { test } from 'node:test'

import { scopeForVisibility, UNKNOWN_SOURCE_SCOPE_TYPE } from '../src/scopes.js'

const CHAIN = {
  channelId: 'channel-1',
  organizationId: 'org-1',
  projectId: 'project-1',
  teamId: 'team-1',
  userId: 'user-1',
}

test('each visibility resolves to the id at its own level, not the nearest one', () => {
  assert.deepEqual(scopeForVisibility({ ...CHAIN, visibility: 'private' }), {
    scopeId: 'user-1',
    scopeType: 'user',
  })
  assert.deepEqual(scopeForVisibility({ ...CHAIN, visibility: 'channel' }), {
    scopeId: 'channel-1',
    scopeType: 'channel',
  })
  assert.deepEqual(scopeForVisibility({ ...CHAIN, visibility: 'team' }), {
    scopeId: 'team-1',
    scopeType: 'team',
  })
  assert.deepEqual(scopeForVisibility({ ...CHAIN, visibility: 'project' }), {
    scopeId: 'project-1',
    scopeType: 'project',
  })
  assert.deepEqual(scopeForVisibility({ ...CHAIN, visibility: 'organization' }), {
    scopeId: 'org-1',
    scopeType: 'organization',
  })
})

test('a record with no id at its own visibility level belongs to its person, or to nobody', () => {
  // Unknown means private: never a fallback to a wider level, and never "no
  // scope", which a reader takes as unrestricted.
  assert.deepEqual(
    scopeForVisibility({ channelId: null, organizationId: 'org-1', projectId: 'p', userId: 'user-1', visibility: 'channel' }),
    { scopeId: 'user-1', scopeType: 'user' },
  )
  assert.deepEqual(
    scopeForVisibility({ organizationId: 'org-1', projectId: 'p', userId: null, visibility: 'private' }),
    { scopeId: 'org-1', scopeType: UNKNOWN_SOURCE_SCOPE_TYPE },
  )
  assert.deepEqual(
    scopeForVisibility({ organizationId: 'org-1', projectId: 'p', teamId: null, visibility: 'team' }),
    { scopeId: 'org-1', scopeType: UNKNOWN_SOURCE_SCOPE_TYPE },
  )
})

test('organization visibility always resolves, since the chain always names one', () => {
  assert.deepEqual(
    scopeForVisibility({ organizationId: 'org-2', projectId: 'p', visibility: 'organization' }),
    { scopeId: 'org-2', scopeType: 'organization' },
  )
})

test('an unrecognised visibility is private to its person rather than a guess', () => {
  assert.deepEqual(scopeForVisibility({ ...CHAIN, visibility: 'something-new' }), {
    scopeId: 'user-1',
    scopeType: 'user',
  })
})
