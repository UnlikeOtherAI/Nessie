import assert from 'node:assert/strict'
import test from 'node:test'

import { agentBrowserLoginStatus } from '@nessie/browser-cloud'

import {
  browserDisclosureScope,
  mayUseSignedInBrowser,
} from '../src/run/browser-cloud/browser-tools.js'

const PERSON = 'user-1'
const COLLEAGUE = 'user-2'

test('a browser nobody has signed in is open to any run, schedules included', () => {
  assert.equal(
    mayUseSignedInBrowser({ loginCount: 0, interactive: false, principalUserId: null }),
    true,
  )
})

test('a person’s own live turn can use the browser they signed in', () => {
  assert.equal(
    mayUseSignedInBrowser({
      interactive: true,
      loginCount: 1,
      originatingUserId: PERSON,
      principalUserId: PERSON,
    }),
    true,
  )
})

test('a schedule may not act inside a signed-in browser', () => {
  assert.equal(
    mayUseSignedInBrowser({
      interactive: false,
      loginCount: 1,
      originatingUserId: PERSON,
      principalUserId: PERSON,
    }),
    false,
    'automation must not reach a session somebody signed in',
  )
  // `interactive` absent is automation too: the flag is set only on a live turn.
  assert.equal(
    mayUseSignedInBrowser({ loginCount: 1, originatingUserId: PERSON, principalUserId: PERSON }),
    false,
  )
})

test('a colleague may not drive a jar somebody else signed in', () => {
  assert.equal(
    mayUseSignedInBrowser({
      interactive: true,
      loginCount: 1,
      originatingUserId: COLLEAGUE,
      principalUserId: PERSON,
    }),
    false,
  )
})

/**
 * A team session that carries a login nobody confirmed for the whole team has
 * no proof that the signer consented to every agent using it. It is
 * quarantined until reset; an unsigned team session, or one whose every login
 * was confirmed team-wide, remains usable for the team's agents.
 */
test('a team session with an unconfirmed human login is quarantined for every team member', () => {
  const alice = agentBrowserLoginStatus({ loginCount: 3, principalUserId: null })
  const bob = agentBrowserLoginStatus({ loginCount: 3, principalUserId: null })
  assert.equal(alice.kind, 'legacy_team_human')
  assert.equal(alice.permitsSensitiveUse, false)
  assert.deepEqual(alice, bob, 'the quarantine is structural, not caller-specific')
  assert.equal(agentBrowserLoginStatus({ loginCount: 0, principalUserId: null }).permitsSensitiveUse, true)
  assert.equal(agentBrowserLoginStatus({
    loginCount: 3, principalUserId: null, unconfirmedLoginCount: 0,
  }).permitsSensitiveUse, true)
})

test('a browser read with a personal jar stays in that person’s disclosure basis', () => {
  assert.deepEqual(
    browserDisclosureScope('agent-1', PERSON),
    { scopeId: PERSON, scopeType: 'user' },
  )
  assert.deepEqual(
    browserDisclosureScope('agent-1', null),
    { scopeId: 'agent-1', scopeType: 'agent' },
  )
})
