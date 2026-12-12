import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { assertSubscriberEmailDelivery } from '../src/control/agent-email/subscriber-delivery.js'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { subscriberEmailRestrictions } from '../src/run/execute/subscriber-email-gate.js'
import {
  buildSubscriberEmailDocument,
  renderSubscriberEmail,
  subscriberEmailPictureIds,
} from '@nessie/team-admin'

/*
 * An agent's email to the people who switched its emails on
 * (docs/standards/agent-email-subscribers.md): it goes without a person's
 * Send only while everything the run read is something every recipient may
 * read in the team, it is the newsletter builder's email with a footer that
 * says why and how to stop, and a queued copy is sent only while its person
 * still has the switch on.
 */

const AGENT = '00000000-0000-4000-8000-00000000a001'
const TEAM = '00000000-0000-4000-8000-00000000a002'
const ORG = '00000000-0000-4000-8000-00000000a003'
const ROOM = '00000000-0000-4000-8000-00000000a004'
const PARENT = '00000000-0000-4000-8000-00000000a005'
const OTHER_PARENT = '00000000-0000-4000-8000-00000000a006'

const roomDb = (visibility: 'public' | 'private', members: readonly string[]) => ({
  channel: { findUnique: async () => ({ visibility }) },
  channelMember: { count: async ({ where }: { where: { userId: { in: string[] } } }) =>
    where.userId.in.filter((userId) => members.includes(userId)).length },
}) as unknown as PrismaClient

const scopeOf = (sink = createConsumedSourceSink()) => ({ agentId: AGENT, channelId: ROOM, organizationId: ORG,
  sink, teamId: TEAM })

test('the agent, its team and organisation, and a room every recipient reads restrict nothing', async () => {
  const sink = createConsumedSourceSink()
  sink.add({ scopeId: AGENT, scopeType: 'agent' })
  sink.add({ scopeId: TEAM, scopeType: 'team' })
  sink.add({ scopeId: ORG, scopeType: 'organization' })
  sink.add({ scopeId: ROOM, scopeType: 'channel' })
  assert.deepEqual(await subscriberEmailRestrictions(roomDb('public', []), scopeOf(sink),
    [{ userId: PARENT }, { userId: OTHER_PARENT }]), [])
  assert.deepEqual(await subscriberEmailRestrictions(roomDb('private', [PARENT, OTHER_PARENT]), scopeOf(sink),
    [{ userId: PARENT }, { userId: OTHER_PARENT }]), [])
})

test('a private room one recipient cannot read stops the send, whether or not the run recorded it', async () => {
  const restrictions = await subscriberEmailRestrictions(roomDb('private', [PARENT]), scopeOf(),
    [{ userId: PARENT }, { userId: OTHER_PARENT }])
  assert.deepEqual(restrictions, [{ scopeId: ROOM, scopeType: 'channel' }])
})

test('a person\'s own material or another room read by the run stops the send', async () => {
  const sink = createConsumedSourceSink()
  sink.add({ scopeId: PARENT, scopeType: 'user' })
  sink.add({ scopeId: '00000000-0000-4000-8000-00000000a0ff', scopeType: 'channel' })
  const restrictions = await subscriberEmailRestrictions(roomDb('public', []), scopeOf(sink), [{ userId: PARENT }])
  assert.deepEqual(restrictions.map((entry) => entry.scopeType).sort(), ['channel', 'user'])
})

const BLOCKS = [
  { text: 'Five escapes', type: 'Heading' },
  { alt: 'The studio', pictureId: '00000000-0000-4000-8000-0000000000aa', type: 'Picture' },
  { text: 'Alicante, **£892** for all four.', type: 'Text' },
  { label: 'Book the flights', type: 'Button', url: 'https://example.com/flights' },
]

test('the blocks become the builder\'s email; a broken one is refused with the designer\'s reason', () => {
  const document = buildSubscriberEmailDocument({ blocks: BLOCKS, subject: 'Family holiday bargains' })
  assert.deepEqual(subscriberEmailPictureIds(document), ['00000000-0000-4000-8000-0000000000aa'])
  assert.throws(() => buildSubscriberEmailDocument({ blocks: 'not blocks', subject: 'x' }), /^Error: Not sent:/)
})

test('a copy shows its pictures from their public address, counts nothing and ends with why and how to stop', () => {
  const document = buildSubscriberEmailDocument({ blocks: BLOCKS, subject: 'Family holiday bargains' })
  const copy = renderSubscriberEmail({
    agentName: 'Atlas', assetOrigin: 'https://app.example.com', document, language: 'cs',
    pictureUrl: (id) => (id === '00000000-0000-4000-8000-0000000000aa'
      ? 'https://api.example.com/api/email-media/images/x' : null),
    previewText: 'Alicante first', stopUrl: 'https://family.example.com/app/family/helpers',
    subject: 'Family holiday bargains',
  })
  assert.match(copy.html, /src="https:\/\/api\.example\.com\/api\/email-media\/images\/x"/)
  assert.doesNotMatch(copy.html, /cid:/)
  assert.match(copy.html, /zapnuli e-maily od Atlas/)
  assert.match(copy.html, /href="https:\/\/family\.example\.com\/app\/family\/helpers"/)
  assert.doesNotMatch(copy.html, /mailing list|Unsubscribe|seznamu odběratelů/)
  assert.match(copy.text, /Vypnout e-maily od Atlas: https:\/\/family\.example\.com\/app\/family\/helpers/)
})

const queued = { approvalId: null, bccAddresses: [], ccAddresses: [], mailboxId: 'mailbox',
  sentByRunId: 'run', toAddresses: ['parent@example.com'] }
const binding = { agentId: AGENT, approvalId: null, sendId: '00000000-0000-4000-8000-00000000b001',
  subscriptionId: '00000000-0000-4000-8000-00000000b002', userId: OTHER_PARENT, version: 1 as const }
// An unbound install: the team's roster is its own membership, read live at each check.
const deliveryDb = (subscription: { agentId: string; teamId: string; userId: string } | null, members: readonly { id: string; email: string }[] = [
  { email: 'parent@example.com', id: OTHER_PARENT },
]) => ({
  operationReceipt: {
    findMany: async () => (subscription ? [{ id: binding.subscriptionId, operationKey: OTHER_PARENT }] : []),
    findUnique: async () => (subscription ? {
      scopeKind: 'agent_email_subscription',
      scopeId: subscription.agentId,
      status: subscription.teamId,
      operationKey: subscription.userId,
    } : null),
  },
  user: {
    findMany: async () => (subscription ? [{ id: OTHER_PARENT, email: null, uoaSub: null }] : []),
  },
  agentMailbox: { findUnique: async () => ({ agentId: AGENT, createdByUserId: PARENT, id: 'mailbox',
    inferenceOrigin: null, organizationId: ORG, principalUserId: null, teamId: TEAM }) },
  approvalRequest: { count: async () => 0 },
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  run: { findUnique: async () => ({ agentId: AGENT }) },
  teamMember: { findMany: async () => members.map((member) => ({ user: { ...member, uoaSub: null } })) },
}) as unknown as PrismaClient

test('a queued copy is sent only while its person has the switch on, is in the team, and gets it alone', async () => {
  const on = { agentId: AGENT, teamId: TEAM, userId: OTHER_PARENT }
  await assertSubscriberEmailDelivery(deliveryDb(on), queued, binding)
  await assert.rejects(assertSubscriberEmailDelivery(deliveryDb(null), queued, binding), /switched these emails off/)
  await assert.rejects(assertSubscriberEmailDelivery(deliveryDb(on),
    { ...queued, ccAddresses: ['someone@example.com'] }, binding), /changed after it was queued/)
  await assert.rejects(assertSubscriberEmailDelivery(deliveryDb(on), queued,
    { ...binding, approvalId: '00000000-0000-4000-8000-00000000b003' }), /changed after it was queued/)
  await assert.rejects(assertSubscriberEmailDelivery(deliveryDb(on, []), queued, binding),
    /no longer in the team/, 'somebody who left the team after the copy was queued')
  await assert.rejects(assertSubscriberEmailDelivery(deliveryDb(on, [{ email: 'new@example.com', id: OTHER_PARENT }]),
    queued, binding), /no longer in the team at this address/, 'an address that changed since')
})
