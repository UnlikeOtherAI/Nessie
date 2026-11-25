import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, envelope, seedPending } from './support/external-auth-completion-fixture.js'
import { hasInvitationReturn, invitationReturnPath, readInvitationTarget } from '../src/lib/invitation-return.js'

test('an invitation retains both stable references, including a different organisation', () => {
  const target = { organizationId: 'new-org', teamId: 'invited-team' }
  const path = invitationReturnPath(target)
  assert.deepEqual(readInvitationTarget(new URL(path, 'https://nessie.test').search), target)
})

test('partial, duplicate and malformed invitation hints are held but never select a team', () => {
  for (const search of ['?uoa_invite_org=org', '?uoa_invite_team=team',
    '?uoa_invite_org=org&uoa_invite_team=team&uoa_invite_team=other',
    '?uoa_invite_org=org&uoa_invite_team=https%3A%2F%2Fevil.test',
    `?uoa_invite_org=org&uoa_invite_team=${'a'.repeat(129)}`]) {
    assert.equal(hasInvitationReturn(search), true)
    assert.equal(readInvitationTarget(search), null)
  }
  assert.equal(hasInvitationReturn('?launch=sso'), false)
  assert.equal(readInvitationTarget('?launch=sso'), null)
})

test('an invitation callback keeps its destination and ignores an old tenant return', async () => {
  const returnPath = '/login?uoa_invite_org=new-org&uoa_invite_team=invited-team'
  const state = await seedPending({ returnPath, organizationId: 'new-org' })
  const result = await complete({ callback: envelope('code', state).callback,
    browserHandoffTarget: 'https://previous.nessie.test/channels',
    login: async (input) => {
      assert.equal(input.organizationId, 'new-org')
      assert.equal(input.browserHandoff, undefined)
    },
  })
  assert.equal(result.outcome, 'completed')
  assert.equal(result.returnPath, returnPath)
})

test('cancelled invitation sign-in retains the invited team for retry', async () => {
  const returnPath = '/login?uoa_invite_org=new-org&uoa_invite_team=invited-team'
  const state = await seedPending({ returnPath })
  const result = await complete({ callback: { kind: 'cancelled', state } })
  assert.equal(result.outcome, 'cancelled')
  assert.equal(result.returnPath, returnPath)
})

test('invitation team reauthorization returns to the invitation before opening its tenant', async () => {
  const returnPath = '/login?uoa_invite_org=new-org&uoa_invite_team=invited-team'
  const targetTeam = { organizationId: 'new-org', teamId: 'invited-team' }
  const state = await seedPending({ returnPath, targetTeam })
  const result = await complete({ callback: envelope('code', state).callback,
    login: async () => assert.fail('must use targeted recovery'),
  })
  assert.equal(result.outcome, 'completed')
  assert.equal(result.returnPath, returnPath)
})

test('signing in from a message link keeps the exact conversation despite a previous team return', async () => {
  const returnPath = '/login?org=org&team=team&chat=%2Fchannels%2Fc%2Fthreads%2Ft%3Fmessage%3Dm'
  const state = await seedPending({ returnPath, organizationId: 'org' })
  const result = await complete({ callback: envelope('code', state).callback,
    browserHandoffTarget: 'https://previous.nessie.test/channels',
    login: async (input) => { assert.equal(input.browserHandoff, undefined) },
  })
  assert.equal(result.outcome, 'completed')
  assert.equal(result.returnPath, returnPath)
})
