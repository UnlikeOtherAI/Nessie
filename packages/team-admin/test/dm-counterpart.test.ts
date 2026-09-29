import assert from 'node:assert/strict'
import test from 'node:test'

import { agentDmKey } from '../src/agent-conversation.js'
import { resolveDmUserId } from '../src/channel-records.js'
import { privateAgentHomeDmKey } from '../src/private-agent-home.js'

const ORGANIZATION = '00000000-0000-4000-8000-000000000001'
const TEAM = '00000000-0000-4000-8000-000000000003'
const ME = '11111111-1111-4111-8111-111111111111'
const THEM = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'

const dm = (dmKey: string) =>
  ({ dmKey, systemChannelType: null, type: 'dm' }) as Parameters<typeof resolveDmUserId>[0]

test('a DM between two people names the other one, and a self-DM its owner', () => {
  assert.equal(resolveDmUserId(dm([ORGANIZATION, TEAM, ME, THEM].join(':')), ME), THEM)
  assert.equal(resolveDmUserId(dm([ORGANIZATION, TEAM, ME, THEM].join(':')), THEM), ME)
  assert.equal(resolveDmUserId(dm([ORGANIZATION, TEAM, ME, ME].join(':')), ME), ME)
})

test('a DM with an agent names no person on the other side', () => {
  // A private agent's home ends in its owner's and its agent's ids — the
  // shape of two people's key once organisation and team are dropped.
  const home = privateAgentHomeDmKey({ agentId: AGENT, organizationId: ORGANIZATION, ownerUserId: ME })
  assert.equal(resolveDmUserId(dm(home), ME), null)

  const shared = agentDmKey({ agentId: AGENT, organizationId: ORGANIZATION, teamId: TEAM, userId: ME })
  assert.equal(resolveDmUserId(dm(shared), ME), null)
})
