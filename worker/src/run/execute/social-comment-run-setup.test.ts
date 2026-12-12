import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, SOCIAL_TOOL_IDS, TOOL_CATALOG_NAME } from '@nessie/runtime'
import {
  SOCIAL_COMMENT_REPLY_PURPOSE,
  SOCIAL_PAGE_COMMENT_EVENT,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { internalEventRunHolds, internalEventRunRefusal, withheldForInternalEvent } from './internal-event-run-setup.js'
import { resolveWithheldRunToolIds } from './run-tool-admission.js'

/*
 * What a public comment's wake holds (docs/plans/2026-09-28-comms/event-triggers.md
 * §8, §12): the social tools, knowledge reads — never `document_read`, which
 * records no source — and `tool_catalog`; and that no run is offered the
 * social tools without a channel's comments in its reach.
 */

const definitions = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))

const wake: Pick<AuthorizedActionContext, 'actionContext'> = {
  actionContext: {
    requestId: 'req', purpose: SOCIAL_COMMENT_REPLY_PURPOSE, internalEventDeliveryId: '3f1c2a4d-5e6f-4a70-8b81-92a3b4c5d6e7',
  },
}

test('a comment\'s wake holds the social tools and knowledge reads, and never document_read', () => {
  const held = BUILTIN_TOOL_DEFINITIONS
    .filter((tool) => internalEventRunHolds(SOCIAL_PAGE_COMMENT_EVENT, tool.id))
    .map((tool) => tool.id)
  // Stated here independently of the predicate, so widening it fails this test.
  const outside = held.filter((id) => {
    const tool = definitions.get(id)
    return tool?.category !== 'social' && !(tool?.category === 'knowledge' && tool.safe)
  })
  assert.deepEqual(outside, ['system_tool_feedback'])
  for (const id of SOCIAL_TOOL_IDS) assert.ok(held.includes(id), id)
  assert.ok(held.includes('kb_search'))
  assert.equal(held.includes('document_read'), false, 'excluded by name though its category is admitted')
  assert.equal(internalEventRunHolds(SOCIAL_PAGE_COMMENT_EVENT, TOOL_CATALOG_NAME), true)
  assert.ok(withheldForInternalEvent(SOCIAL_PAGE_COMMENT_EVENT).has('document_read'))
})

test('a comment\'s wake is refused anything else by name', () => {
  for (const name of ['document_read', 'clients_reply', 'mailbox_send', 'ticket_create', 'send_message', 'web_search']) {
    assert.match(internalEventRunRefusal(name, wake) ?? '', /holds only the tools that event allows/, name)
  }
  for (const name of [...SOCIAL_TOOL_IDS, 'kb_search', 'system_tool_feedback', TOOL_CATALOG_NAME]) {
    assert.equal(internalEventRunRefusal(name, wake), null, name)
  }
})

test('no run is offered the social tools once setup finds no channel in its reach', () => {
  const unreached = resolveWithheldRunToolIds({
    clientsChannels: true, isHandoffTurn: false, todosEnabled: true, socialReach: false,
  })
  for (const id of SOCIAL_TOOL_IDS) assert.ok(unreached.has(id), id)
  const reached = resolveWithheldRunToolIds({
    clientsChannels: true, isHandoffTurn: false, todosEnabled: true, socialReach: true,
  })
  for (const id of SOCIAL_TOOL_IDS) assert.equal(reached.has(id), false, id)
})
