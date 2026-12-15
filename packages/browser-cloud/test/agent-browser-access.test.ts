import assert from 'node:assert/strict'
import test from 'node:test'

import { agentBrowserLoginStatus, loginStatusOf } from '../src/agent-browser-access.js'

test('a team session holding a login nobody confirmed for the team is quarantined', () => {
  assert.deepEqual(agentBrowserLoginStatus({ loginCount: 1, principalUserId: null, unconfirmedLoginCount: 1 }), {
    kind: 'legacy_team_human',
    permitsSensitiveUse: false,
  })
  // A reader that does not say how many were confirmed fails closed.
  assert.deepEqual(agentBrowserLoginStatus({ loginCount: 1, principalUserId: null }), {
    kind: 'legacy_team_human',
    permitsSensitiveUse: false,
  })
  assert.equal(loginStatusOf({
    principalUserId: null,
    logins: [{ teamShareConfirmedAt: new Date() }, { teamShareConfirmedAt: null }],
  }).permitsSensitiveUse, false)
})

test('a team session whose every login was confirmed for the team is the team’s to use', () => {
  assert.deepEqual(loginStatusOf({ principalUserId: null, logins: [{ teamShareConfirmedAt: new Date() }] }), {
    kind: 'team',
    permitsSensitiveUse: true,
  })
})

test('unsigned stores and person-owned stores retain their distinct access state', () => {
  assert.deepEqual(agentBrowserLoginStatus({ loginCount: 0, principalUserId: null }), {
    kind: 'unsigned',
    permitsSensitiveUse: true,
  })
  assert.deepEqual(agentBrowserLoginStatus({ loginCount: 1, principalUserId: 'person-1' }), {
    kind: 'personal',
    permitsSensitiveUse: true,
  })
})
