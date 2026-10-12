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

test('an endpoint says whether its connection allows public comments', () => {
  const allowed = (provider: 'facebook' | 'instagram' | 'email', scopes: string[] | null) =>
    CommsEndpointSchema.parse(commsEndpointRecord(row(provider, scopes), { isAdmin: true })).commentsAllowed
  assert.equal(allowed('facebook', COMMENTS), true)
  assert.equal(allowed('instagram', COMMENTS), true)
  assert.equal(allowed('facebook', MESSAGING), false, 'connected before comments: reconnect to allow them')
  assert.equal(allowed('instagram', [...MESSAGING, 'pages_read_user_content', 'pages_manage_engagement']), false)
  assert.equal(allowed('email', null), false)
})
