import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { WsServerMessageSchema } from '@nessie/schemas'
import { invalidateApprovalRealtime } from '../src/facades/approvals/realtime.js'
import { approvalKeys } from '../src/facades/approvals/keys.js'

const id = '80000000-0000-4000-8000-000000000001'
const approvalEvent = () => WsServerMessageSchema.parse({ type: 'event', event: 'approval.resolved',
  ts: new Date().toISOString(), data: { approvalId: id,
    taskId: '80000000-0000-4000-8000-000000000002', outcome: 'approved', resolvedAt: new Date().toISOString() } })

test('committed approval events invalidate both fixed metadata and private preview through the existing reader fetch', () => {
  const client = new QueryClient()
  for (const key of [approvalKeys.detail(id), approvalKeys.ticketPublication(id)]) {
    client.setQueryData(key, { fixture: true })
  }
  invalidateApprovalRealtime(client, approvalEvent())
  for (const key of [approvalKeys.detail(id), approvalKeys.ticketPublication(id)]) {
    assert.equal(client.getQueryState(key)?.isInvalidated, true)
  }
  client.clear()
})


test('a subscribed acknowledgement refreshes publication metadata and bytes after a missed event', () => {
  const client = new QueryClient()
  for (const key of [approvalKeys.detail(id), approvalKeys.ticketPublication(id)]) {
    client.setQueryData(key, { fixture: true })
  }
  invalidateApprovalRealtime(client, WsServerMessageSchema.parse({ type: 'subscribed', scopes: [], snapshot: { agents: [] } }))
  for (const key of [approvalKeys.detail(id), approvalKeys.ticketPublication(id)]) {
    assert.equal(client.getQueryState(key)?.isInvalidated, true)
  }
  client.clear()
})
