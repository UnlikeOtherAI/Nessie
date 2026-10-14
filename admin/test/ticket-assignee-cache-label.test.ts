import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TaskExternalLinkRecordSchema } from '@nessie/schemas'
import { TicketAssigneePill } from '../src/components/features/projects/kanban/ticket-meta'

test('a cached assigned ticket retains assignment while its canonical name is unavailable', () => {
  const task = { assigneeName: null, assigneeUserId: 'person', externalLink: null }
  const cached = renderToStaticMarkup(h(TicketAssigneePill, { task }))
  assert.ok(cached.includes('Assignee'))
  assert.ok(!cached.includes('Unassigned'))
  const refreshed = renderToStaticMarkup(h(TicketAssigneePill, { task: { ...task, assigneeName: 'Canonical person' } }))
  assert.ok(refreshed.includes('Canonical person'))
  const unassigned = renderToStaticMarkup(h(TicketAssigneePill, { task: { ...task, assigneeUserId: null } }))
  assert.ok(unassigned.includes('Unassigned'))
  const externalLink = TaskExternalLinkRecordSchema.parse({
    sourceId: '11111111-1111-4111-8111-111111111111', provider: 'linear', externalKey: 'N-1',
    externalUrl: 'https://linear.example/ticket', remoteStateName: null, remoteAssigneeExternalId: 'remote',
    remoteAssigneeDisplay: 'Provider person', lastInboundAt: null, writeMode: 'read_only',
  })
  const providerPerson = renderToStaticMarkup(h(TicketAssigneePill, {
    task: { ...task, assigneeUserId: null, externalLink },
  }))
  assert.ok(providerPerson.includes('Provider person'))
  const linkedPerson = renderToStaticMarkup(h(TicketAssigneePill, { task: { ...task, externalLink } }))
  assert.ok(!linkedPerson.includes('Provider person'), 'a linked local subject does not fall back to provider identity')
})
