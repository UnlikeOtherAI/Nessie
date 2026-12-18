import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { checkT3Organize, resolveT3GroupCreation, t3TicketOrganizePolicy } from '../src/t3-session/dev-thread-organize.js'

test('the ticket hold applies to active implementers through review only', async () => {
  const link = { id: 'writer', taskId: 'ticket', organizationId: 'org', teamId: 'team', projectId: 'project',
    role: 'implementer' }
  const base = { title: 'Checkout', externalLink: { externalKey: 'NES-1' } }
  const policy = (status: string, withdrawn = false, role = link.role) => t3TicketOrganizePolicy({
    task: { findFirst: async () => ({ ...base, status }) },
    devTicketWriter: { findFirst: async () => ({ withdrawnAt: withdrawn ? new Date() : null, releasedAt: null }) },
  } as unknown as Prisma.TransactionClient, { ...link, role })
  for (const status of ['in_progress', 'review']) {
    const active = await policy(status)
    assert.deepEqual(checkT3Organize({ action: 'settle', retire: true }, active, false),
      { ok: false, code: 'ticket_hold', ticketHold: { taskId: 'ticket', key: 'NES-1' } })
    assert.equal(checkT3Organize({ action: 'pin' }, active, false), null)
  }
  for (const allowed of [await policy('done'), await policy('review', true), await policy('review', false, 'reviewer')]) {
    assert.equal(checkT3Organize({ action: 'archive' }, allowed, false), null)
    assert.deepEqual(checkT3Organize({ action: 'archive' }, allowed, true), { ok: false, code: 'working' })
  }
})


test('group creation reuses visible names and scopes invisible defaults to a workflow run', () => {
  const visible = { id: 'existing', name: 'Café' }
  const input = { action: 'create_group', name: ' CAFE\u0301 ' } as const
  assert.deepEqual(resolveT3GroupCreation(input, [visible]), { action: 'group', group: visible })
  assert.notDeepEqual(resolveT3GroupCreation(input, []), resolveT3GroupCreation(input, []))
  const next = resolveT3GroupCreation(input, [], 'first')
  assert.ok(next.action === 'group')
  const folded = resolveT3GroupCreation({ action: 'create_group', name: 'café' }, [], 'first')
  assert.ok(folded.action === 'group')
  assert.equal(next.group.id, folded.group.id)
  assert.notDeepEqual(next, resolveT3GroupCreation(input, [], 'second'))
})
