import assert from 'node:assert/strict'
import test from 'node:test'

import {
  FINANCE_RESEARCH_REQUESTED_EVENT,
  internalEventPurposes,
  registerInternalEventFixture,
  TICKET_WORK_PURPOSE,
} from '@nessie/schemas'

import { purposeDrainsAlone } from '../src/thread-serialization.js'

// An internal event's wake runs as the agent with no person behind it, on the
// payload its kickoff carries (docs/standards/internal-events.md), so a pended
// one drains alone like a ticket-work wake. The catalogue is read when the row
// drains: a fixture registered for this process counts as a shipped entry does.

test('every internal event purpose drains alone, a registered fixture\'s included', () => {
  for (const purpose of internalEventPurposes()) assert.equal(purposeDrainsAlone(purpose), true, purpose)
  assert.equal(purposeDrainsAlone(FINANCE_RESEARCH_REQUESTED_EVENT.purpose), false, 'not before it is registered')
  registerInternalEventFixture(FINANCE_RESEARCH_REQUESTED_EVENT)
  assert.ok(internalEventPurposes().has(FINANCE_RESEARCH_REQUESTED_EVENT.purpose))
  assert.equal(purposeDrainsAlone(FINANCE_RESEARCH_REQUESTED_EVENT.purpose), true)
  // The closed set is unchanged, and an ordinary message still batches.
  assert.equal(purposeDrainsAlone(TICKET_WORK_PURPOSE), true)
  assert.equal(purposeDrainsAlone('chat'), false)
  assert.equal(purposeDrainsAlone(undefined), false)
})
