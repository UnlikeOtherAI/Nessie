import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { ticketInheritedToolPolicyValue } from '@nessie/schemas'
import { resolveProjectDelegatedToolIds } from '../src/run/execute/run-tool-admission.js'
import { authorizeToolCall } from '../src/run/tool-policy.js'

const ids = ['ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update']
test('Checklist preserves grants and inherits ticket levels without acquiring other tools', () => {
  assert.equal(ticketInheritedToolPolicyValue(ids[0]!, { ticket_read: true }), true)
  assert.equal(ticketInheritedToolPolicyValue(ids[1]!, { ticket_read: true }), undefined)
  assert.equal(ticketInheritedToolPolicyValue(ids[2]!, { ticket_update: true }), true)
  assert.equal(ticketInheritedToolPolicyValue(ids[1]!, { ticket_checklist_apply: true }), true)
  assert.equal(ticketInheritedToolPolicyValue(ids[0]!, { ticket_attachment_list: true }), true)
  assert.equal(ticketInheritedToolPolicyValue(ids[1]!, { ticket_comment_add: true }), true)
  const policy = { ticket_update: true }
  const delegated = resolveProjectDelegatedToolIds(true, policy)
  assert.ok(ids.every((id) => delegated.has(id)))
  assert.equal(delegated.has('todo_start'), false)
  assert.equal(delegated.has('project_list'), false)
  assert.equal(resolveProjectDelegatedToolIds(false, policy).size, 0)
  for (const id of ids) {
    assert.deepEqual(authorizeToolCall(id, new Set(ids), BUILTIN_TOOL_DEFINITIONS, policy, null, 'shared', {
      projectDelegatedToolIds: delegated,
    }), { allowed: true })
    assert.deepEqual(authorizeToolCall(id, new Set(ids), BUILTIN_TOOL_DEFINITIONS, policy, null, 'shared', {
      projectDelegatedToolIds: new Set(),
    }), { allowed: false, reason: 'personal_assistant_only' })
  }
  const work = resolveProjectDelegatedToolIds(true, policy, true)
  assert.ok(ids.every((id) => work.has(id)))
  assert.equal(work.has('ticket_create'), false)
})

const evalIds = ['ticket_evals_read', 'ticket_evals_update']
test('Evals follow the ticket grants at their level, like Checklist', () => {
  assert.equal(ticketInheritedToolPolicyValue(evalIds[0]!, { ticket_read: true }), true)
  assert.equal(ticketInheritedToolPolicyValue(evalIds[1]!, { ticket_read: true }), undefined)
  assert.equal(ticketInheritedToolPolicyValue(evalIds[1]!, { ticket_update: true }), true)
  assert.equal(ticketInheritedToolPolicyValue(evalIds[1]!, { ticket_update: true, ticket_evals_update: false }), false)
  const delegated = resolveProjectDelegatedToolIds(true, { ticket_update: true })
  assert.ok(evalIds.every((id) => delegated.has(id)))
  const work = resolveProjectDelegatedToolIds(true, { ticket_update: true }, true)
  assert.ok(evalIds.every((id) => work.has(id)))
  assert.ok(evalIds.every((id) => BUILTIN_TOOL_DEFINITIONS.some((tool) => tool.id === id && tool.category === 'projects')))
})
