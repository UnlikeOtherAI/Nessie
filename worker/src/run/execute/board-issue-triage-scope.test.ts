import assert from 'node:assert/strict'
import test from 'node:test'

import { BOARD_ISSUE_ARRIVED_EVENT } from '@nessie/schemas'

import { internalEventRunHolds } from './internal-event-run-setup.js'
import { triageMutationAllowed } from './board-issue-triage-scope.js'

test('a public issue can neither edit another ticket nor widen triage into implementation', () => {
  for (const tool of ['executor_run', 'agent_trigger_create', 'send_message', 'ticket_assign', 'ticket_create',
    'ticket_transition', 'memory_search', 'delegate', 'web_search']) {
    assert.equal(internalEventRunHolds(BOARD_ISSUE_ARRIVED_EVENT, tool), false, tool)
  }
  for (const tool of ['ticket_read', 'ticket_list', 'ticket_update', 'ticket_move', 'ticket_comment_add']) {
    assert.equal(internalEventRunHolds(BOARD_ISSUE_ARRIVED_EVENT, tool), true, tool)
  }
  assert.equal(triageMutationAllowed('ticket_update', { ticketId: 'arriving', priority: 'high' }, 'arriving'), true)
  assert.equal(triageMutationAllowed('ticket_update', { ticketId: 'another', labelIds: [] }, 'arriving'), false)
  assert.equal(triageMutationAllowed('ticket_update', { ticketId: 'arriving', detail: 'replace the brief' }, 'arriving'), false)
  assert.equal(triageMutationAllowed('ticket_comment_add', { ticketId: 'another', body: 'duplicate' }, 'arriving'), false)
})
