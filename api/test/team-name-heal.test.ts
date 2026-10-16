import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearUoaTeamDirectoryCache,
  readUoaTeamDirectory,
  rememberUoaTeamDirectory,
} from '../src/services/uoa-directory-cache.js'

test('the UOA team label is retained only in the bounded live directory cache', () => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory('user-a', {
    entries: [{
      organizationId: 'uoa-org-a',
      teamId: 'uoa-team-a',
      label: 'UnlikeOtherAI',
      orgName: 'UOA Org',
    }],
    pendingInvites: [],
  })

  assert.deepEqual(readUoaTeamDirectory('user-a')?.entries, [{
    organizationId: 'uoa-org-a',
    teamId: 'uoa-team-a',
    label: 'UnlikeOtherAI',
    orgName: 'UOA Org',
  }])
  assert.equal(readUoaTeamDirectory('user-b'), undefined)
  clearUoaTeamDirectoryCache()
})
