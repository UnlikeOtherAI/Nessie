import assert from 'node:assert/strict'
import test from 'node:test'

import { buildMailboxRoutingBlock } from './mailbox-routing.js'

test('mail routing offers the canonical source-specific form only when the run holds compose', () => {
  const facts = { hasGoogleMailTools: true, hasConnectedMailboxTools: true,
    hasCalendarTools: false, hasDelegate: false, hasComposeTool: true }
  const text = buildMailboxRoutingBlock(facts)!
  assert.match(text, /mailbox_compose with source:"gmail", accountId/)
  assert.match(text, /mailbox_compose with source:"mailbox", connectionId/)
  assert.match(text, /Send, Edit and Cancel/)
  assert.match(text, /Cancel closes it without a model wake or send/)
  assert.doesNotMatch(text, /then use the existing Gmail draft\/send approval path/)
  assert.match(text, /Human Send authorizes the edited email through Mail directly/)
  assert.match(text, /do not send again or ask for a second approval/)
  assert.match(text, /do not create or update a provider Gmail draft first/)
  assert.doesNotMatch(buildMailboxRoutingBlock({ ...facts, hasComposeTool: false })!, /mailbox_compose/)
  assert.equal(buildMailboxRoutingBlock({ ...facts, hasGoogleMailTools: false,
    hasConnectedMailboxTools: false, hasComposeTool: false }), null)
})
