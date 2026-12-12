import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EditTaskEvalsBodySchema, isTaskEvalLinkUrl, taskEvalPercent, taskEvalProgress,
} from '../task-evals.js'
import { TaskRecordSchema } from '../task-records.js'
import { TICKET_INHERITED_TOOL_IDS, ticketInheritedToolPolicyValue } from '../ticket-tool-grants.js'

test('an eval link opens a page inside Nessie or on the web, and nothing else', () => {
  for (const url of ['/knowledge-base/spaces/a/items/b', '/projects/p/board?task=t', 'https://example.com/spec',
    'http://intranet.example/page']) assert.equal(isTaskEvalLinkUrl(url), true, url)
  for (const url of ['//evil.example', '/\\evil.example', 'javascript:alert(1)', 'data:text/html,x', 'ftp://host/x',
    'https://', 'knowledge-base/x', '/ space', 'https://exa mple.com']) assert.equal(isTaskEvalLinkUrl(url), false, url)
})

test('a change defaults what it omits and refuses an unsafe link', () => {
  assert.deepEqual(EditTaskEvalsBodySchema.parse({ action: 'add', title: '  Spec approved ' }), {
    action: 'add', title: 'Spec approved', description: '', links: [], checked: false,
  })
  const withLink = EditTaskEvalsBodySchema.parse({ action: 'add', title: 'x', links: [{ url: '/a' }] })
  assert.deepEqual(withLink.action === 'add' ? withLink.links : null, [{ label: '', url: '/a' }])
  assert.equal(EditTaskEvalsBodySchema.safeParse({ action: 'add', title: 'x', links: [{ url: '//a' }] }).success, false)
  assert.equal(EditTaskEvalsBodySchema.safeParse({ action: 'add', title: '   ' }).success, false)
  assert.equal(EditTaskEvalsBodySchema.safeParse({ action: 'update', evalId: 'not-a-uuid' }).success, false)
})

test('progress counts ticked evals and prints a whole percent', () => {
  assert.equal(taskEvalProgress([]), null)
  const progress = taskEvalProgress([{ checkedAt: new Date() }, { checkedAt: null }, { checkedAt: null }])
  assert.deepEqual(progress, { total: 3, checked: 1 })
  assert.equal(taskEvalPercent(progress!), 33)
  assert.equal(taskEvalPercent({ total: 1, checked: 1 }), 100)
  assert.equal(taskEvalPercent({ total: 200, checked: 1 }), 1)
})

test('a ticket record from an older replica parses as one with no evals', () => {
  const record = TaskRecordSchema.shape.evalProgress.parse(undefined)
  assert.equal(record, null)
})

test('ticket grants carry the Evals tools at their own level', () => {
  assert.ok(TICKET_INHERITED_TOOL_IDS.includes('ticket_evals_read'))
  assert.equal(ticketInheritedToolPolicyValue('ticket_evals_read', { ticket_list: true }), true)
  assert.equal(ticketInheritedToolPolicyValue('ticket_evals_update', { ticket_list: true }), undefined)
  assert.equal(ticketInheritedToolPolicyValue('ticket_evals_update', { ticket_move: true }), true)
  assert.equal(ticketInheritedToolPolicyValue('todo_start', { ticket_move: true }), undefined)
})
