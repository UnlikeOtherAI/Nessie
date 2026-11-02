import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { getConfirmationStatus } from '../src/services/announcement-confirmations.js'
import { parseOrgMembers, parseTeamRosterMembers } from '@nessie/team-admin'

const organizationId = randomUUID()
const teamId = randomUUID()
const threadId = randomUUID()
const channelId = randomUUID()
const messageId = randomUUID()
const authorId = randomUUID()
const localRecipientId = randomUUID()
const identity = { organizationId: 'original-org', subject: 'original-author',
  teamId: 'original-team', tokenVersion: 3 }
const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: authorId, roles: ['admin'] },
  tenant: { organizationId, teamId }, actionContext: { requestId: messageId, uoaIdentity: identity,
    uoaTeamRoles: { [identity.teamId]: 'admin' } } }
const receipt = (key: string) => ({ recipientUoaSub: key, recipientUserId: null,
  seenAt: null, acknowledgedAt: null, reminderMessageId: null, reminderError: null, reminderClaimedAt: null })
const fake = (local = false): PrismaClient => ({
  message: { findFirst: async ({ where }: { where: { id: string;
    thread: { channel: { organizationId: string } } } }) => {
    assert.equal(where.id, messageId)
    assert.equal(where.thread.channel.organizationId, organizationId)
    return { id: messageId, userId: authorId, threadId, deletedAt: null,
      thread: { channel: { id: channelId, organizationId, teamId, type: 'standard', systemChannelType: null,
        organization: { externalOrgId: local ? null : identity.organizationId },
        team: { externalTeamId: local ? null : identity.teamId, organizationWide: false },
        project: { teamId, team: { externalTeamId: local ? null : identity.teamId } } } } }
  } },
  thread: { findFirst: async ({ where }: { where: { id: string } }) => {
    assert.equal(where.id, threadId)
    return { id: threadId, channel: { id: channelId, organizationId,
      type: 'standard', systemChannelType: null, dashboardId: null }, emailConversation: null }
  } },
  channelMember: { count: async () => 1 },
  teamMember: {
    findUnique: async () => ({ role: 'admin' }),
    findMany: async () => [{ userId: localRecipientId, user: { displayName: 'Locally owned person' } }],
  },
  announcementDelivery: { findMany: async () => local
    ? [{ ...receipt('unused'), recipientUoaSub: null, recipientUserId: localRecipientId }]
    : [receipt('recipient-without-local-principal'), receipt('recipient-named'), receipt('no-longer-current')] },
}) as unknown as PrismaClient

test('accepted roster parsers keep a missing/null name absent without inventing a Member label', () => {
  const payload = { data: [{ subject: 'original-recipient', status: 'ACTIVE', identity: { displayName: null } }] }
  assert.equal(parseOrgMembers(payload).get('original-recipient')?.displayName, undefined)
  assert.equal(parseTeamRosterMembers(payload)[0]?.displayName, undefined)
})

test('a serialized bound actor cannot obtain confirmation status from a role claim', async () => {
  let rosterRead = false
  await assert.rejects(getConfirmationStatus(fake(), actor, messageId, { listRecipients: async () => {
    rosterRead = true
    return []
  } }), (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 503)
  assert.equal(rosterRead, false)
})

test('genuine local audience keeps its locally owned display through the actual recipient producer', async () => {
  const localActor = { ...actor, actionContext: { requestId: messageId } }
  const status = await getConfirmationStatus(fake(true), localActor, messageId)
  assert.ok(status && !status.forbidden)
  assert.deepEqual(status.unseen.map(person => [person.id, person.displayName]),
    [[localRecipientId, 'Locally owned person']])
  assert.equal(status.canRemind, true)
})
