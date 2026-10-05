import assert from 'node:assert/strict'
import test from 'node:test'

import { isOneOnOneAgentRoom, isSinglePersonRoom } from '../src/one-on-one-room.js'

/**
 * What a one-on-one room is, decided once for the orchestrator and for the
 * send path that lets a typed reply answer a waiting card. Structure only:
 * the channel's type, its member count and its agent bindings.
 */
const agent = { id: '00000000-0000-4000-8000-0000000000a1' }
const otherAgent = { id: '00000000-0000-4000-8000-0000000000a2' }

test('a room with one person and one agent is one-on-one; anything else is not', () => {
  const dm = { memberCount: 1, systemChannelType: null, type: 'dm' }
  assert.equal(isOneOnOneAgentRoom(dm, [agent]), true)
  assert.equal(isOneOnOneAgentRoom({ ...dm, systemChannelType: 'personal_assistant' }, [agent]), true)
  // Two agents: the message is not structurally addressed to either.
  assert.equal(isOneOnOneAgentRoom(dm, [agent, otherAgent]), false)
  assert.equal(isOneOnOneAgentRoom(dm, []), false)
  // A person-to-person DM and a one-member channel both have somebody else in or near them.
  assert.equal(isOneOnOneAgentRoom({ ...dm, memberCount: 2 }, [agent]), false)
  assert.equal(isOneOnOneAgentRoom({ ...dm, type: 'standard' }, [agent]), false)
  // An external agent's every turn is proxied to its own product.
  assert.equal(isOneOnOneAgentRoom({ ...dm, systemChannelType: 'external_agent' }, [agent]), false)
  // Placement only asks who is in the room.
  assert.equal(isSinglePersonRoom({ memberCount: 1, type: 'dm' }), true)
  assert.equal(isSinglePersonRoom({ memberCount: 3, type: 'dm' }), false)
})
