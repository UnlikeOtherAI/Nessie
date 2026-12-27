import assert from 'node:assert/strict'
import test from 'node:test'

import { CommsEndpointSchema } from '@nessie/schemas'

import { commsEndpointRecord, type CommsEndpointRecordRow } from '../src/services/comms/endpoint-record.js'

// Whether a channel's connection allows public comments, as the endpoint
// list tells the comment agent's form (docs/plans/2026-09-28-comms/event-triggers.md
// §8): true only for a Facebook or Instagram channel whose connection was
// granted that provider's comment permissions.

const MESSAGING = ['pages_messaging', 'instagram_manage_messages']
const COMMENTS = [...MESSAGING, 'pages_read_user_content', 'pages_manage_engagement', 'instagram_manage_comments']

const row = (provider: 'facebook' | 'instagram' | 'email', grantedScopes: string[] | null): CommsEndpointRecordRow => ({
  id: '70000000-0000-4000-8000-000000000001', organizationId: '70000000-0000-4000-8000-000000000002',
  teamId: '70000000-0000-4000-8000-000000000003', provider, externalAccountId: '101', label: 'Harbour Books',
  address: 'facebook.com/harbourbooks', status: 'active', mailboxConnectionId: null, monitorUserId: null,
  historyCursor: null, liveCursor: null, historyCompleteAt: null, historyTruncated: false, lastSyncedAt: null,
  lastSyncError: null, syncHealthCode: 'healthy', lastSyncAttemptAt: null, syncClaimId: null, syncLeaseUntil: null,
  priorSenderStoppedAt: null, handoverReference: null, senderActivatedByUserId: null, senderActivatedAt: null,
  metaPageConnectionId: grantedScopes ? '70000000-0000-4000-8000-000000000004' : null, roomChannelId: null,
  healthRevision: 0, createdAt: new Date(0), updatedAt: new Date(0),
  mailboxConnection: provider === 'email' ? { status: 'active' } : null,
  metaPageConnection: grantedScopes ? { status: 'active', lastVerifiedAt: null, grantedScopes } : null,
  smsAllocations: [],
  grants: [],
}) as unknown as CommsEndpointRecordRow

// Edit is offered by the mailbox's own rule, which is not the channel's `canManage`.
test('a channel offers Edit exactly where the mailbox route accepts one', () => {
  const viewerId = '70000000-0000-4000-8000-000000000009'
  const email = (mailbox: Record<string, unknown> | null, role: string | null, status = 'active') => ({
    ...row('email', null), status, audience: 'team',
    mailboxConnection: mailbox && { status: 'active', teamId: '70000000-0000-4000-8000-000000000003', ...mailbox },
    grants: role ? [{ role }] : [],
  }) as unknown as CommsEndpointRecordRow
  const offered = (endpoint: CommsEndpointRecordRow, isAdmin: boolean) =>
    CommsEndpointSchema.parse(commsEndpointRecord(endpoint, { isAdmin, userId: viewerId })).canEditMailbox
  const shared = { clientsOnly: false, createdByUserId: 'someone', ownerUserId: null }
  const clients = { clientsOnly: true, createdByUserId: 'someone', ownerUserId: null }
  assert.equal(offered(email(shared, null), true), true, 'an owner or admin edits the team mailbox')
  assert.equal(offered(email(shared, 'manager'), false), true, 'and so does its channel manager')
  assert.equal(offered(email(shared, 'responder'), false), false)
  assert.equal(offered(email(clients, null), true), false,
    'an admin manages a Team channel without being the manager of its Clients-only mailbox')
  assert.equal(offered(email(clients, 'manager'), false), true)
  assert.equal(offered(email({ ...shared, ownerUserId: viewerId }, null), false), true, 'a private mailbox, to its owner')
  assert.equal(offered(email({ ...shared, ownerUserId: 'another-person' }, 'manager'), true), false)
  assert.equal(offered(email(shared, 'manager', 'disconnected'), true), false)
  assert.equal(offered(email({ ...shared, status: 'disabled' }, 'manager'), true), false)
  assert.equal(offered(email(null, 'manager'), true), false, 'a Google channel has no stored sign-in to edit')
})

test('an endpoint says whether its connection allows public comments', () => {
  const allowed = (provider: 'facebook' | 'instagram' | 'email', scopes: string[] | null) =>
    CommsEndpointSchema.parse(commsEndpointRecord(row(provider, scopes), {
      isAdmin: true, userId: '70000000-0000-4000-8000-000000000009',
    })).commentsAllowed
  assert.equal(allowed('facebook', COMMENTS), true)
  assert.equal(allowed('instagram', COMMENTS), true)
  assert.equal(allowed('facebook', MESSAGING), false, 'connected before comments: reconnect to allow them')
  assert.equal(allowed('instagram', [...MESSAGING, 'pages_read_user_content', 'pages_manage_engagement']), false)
  assert.equal(allowed('email', null), false)
})

// Nessie Support's channel has no provider to call: Nessie carries an answer
// into the reporter's own direct message, so any member of the support team
// replies from the Inbox while the channel is active, and there is nothing to
// sync (docs/standards/nessie-support.md).
test('the Nessie Support channel replies from creation and has nothing to sync', () => {
  const record = (status: string, isAdmin: boolean) => CommsEndpointSchema.parse(commsEndpointRecord({
    ...row('email', null), provider: 'nessie', address: 'nessie-support', label: 'Nessie Support',
    audience: 'team', status, mailboxConnection: null,
  } as unknown as CommsEndpointRecordRow, { isAdmin, userId: '70000000-0000-4000-8000-000000000009' }))
  const member = record('active', false)
  assert.equal(member.canReply, true, 'any member of the support team answers')
  assert.equal(member.health, 'healthy')
  assert.equal(record('active', true).canSync, false)
  assert.equal(record('disconnected', false).canReply, false)
})

// Submit for approval is offered on the server's word alone, so it says yes only where the submit route would.
test('a channel takes a template submission only with approval set up, from somebody who may submit', () => {
  const offered = (patch: Record<string, unknown>, viewer: { isAdmin?: boolean; role?: string
    whatsAppApproval?: boolean } = {}) => CommsEndpointSchema.parse(commsEndpointRecord({
    ...row('email', null), provider: 'whatsapp', audience: null, mailboxConnection: null, personalOwnerUserId: null,
    whatsAppConnection: null, grants: viewer.role ? [{ role: viewer.role }] : [], ...patch,
  } as unknown as CommsEndpointRecordRow, { isAdmin: viewer.isAdmin ?? false,
    userId: '70000000-0000-4000-8000-000000000009', whatsAppApproval: viewer.whatsAppApproval ?? true,
  })).canSubmitWhatsAppTemplate
  assert.equal(offered({}, { role: 'manager' }), true)
  assert.equal(offered({}, { isAdmin: true }), true)
  assert.equal(offered({}, { isAdmin: true, whatsAppApproval: false }), false, 'approval is not set up')
  assert.equal(offered({}, { role: 'responder' }), false)
  assert.equal(offered({}), false)
  assert.equal(offered({ status: 'disconnected' }, { isAdmin: true }), false)
  assert.equal(offered({ whatsAppConnection: { subscribedAt: new Date(0) } }, { isAdmin: true }), false)
  assert.equal(offered({ personalOwnerUserId: 'another-person' }, { isAdmin: true }), false)
  assert.equal(offered({ provider: 'sms' }, { isAdmin: true }), false)
})
