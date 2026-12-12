import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { scopesForCapabilities } from '@nessie/schemas/google-capabilities'
import { COMMS_SUBSCRIPTIONS_RENEW_TOPIC, COMMS_SYNC_INCREMENTAL_TOPIC } from '@nessie/schemas'
import { listConnectedMailAccounts, sendCommsMailboxReply } from '@nessie/team-admin'
import type { ConnectResult } from '@nessie/comms-connect'
import type { searchMailbox } from '@nessie/agent-mail'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'
import { prepareGmailCutover, recipientTransfer } from '../src/routes/comms/gmail-transfer.js'
import { persistConnectedAccount } from '../src/routes/comms/persist.js'
import { loadCommsConversationAccess } from '../src/services/comms/access.js'
import { reviewGoogleMailboxShare, shareGoogleMailbox } from '../src/services/comms/gmail-sharing.js'
import { approveMailboxShare, stageMailboxShare, verifyMailboxShare } from '../src/services/comms/mailbox-sharing.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const googleSignIn = (): ConnectResult => {
  const scopes = scopesForCapabilities(['gmail.read', 'gmail.compose'])
  return { externalTenantId: 'google', externalUserId: `test-${randomUUID()}@example.test`,
    providerAccountId: randomUUID(), grantedScopes: scopes,
    credential: { accessToken: randomUUID(), refreshToken: randomUUID(), scopes } }
}

dbTest('Gmail handover retires the former reader and held send, and renews delivery for the recipient', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    await prisma.teamMember.create({ data: { userId: outsiderId, teamId } })
    const deps = commsRouteDeps(fixture, memberId)
    const scope = { organizationId, teamId }
    const owner = { ...scope, userId: memberId }
    const recipient = { ...scope, userId: outsiderId }
    const connect = googleSignIn()
    const persist = { provider: 'google' as const, encryptionSecret: deps.encryptionKeyRing }
    const sourceId = await persistConnectedAccount(prisma, { ...owner, ...persist, connect,
      sourceActor: actor(organizationId, memberId) })
    const source = await prisma.commsConnection.findUniqueOrThrow({ where: { id: sourceId } })
    const transfer = { id: randomUUID() }
    await prisma.commsConnection.update({
      where: { id: sourceId },
      data: {
        pendingTransfer: {
          id: transfer.id,
          authorizationRevision: source.authorizationRevision,
          consentOrigin: JSON.parse(JSON.stringify(source.authorizationOrigin)),
          recipientUserId: outsiderId,
        },
        pendingTransferExpiresAt: new Date(Date.now() + 60_000),
      },
    })
    const signIn = { ...connect, credential: { ...connect.credential, refreshToken: randomUUID() } }
    const readers = (userId: string) => listConnectedMailAccounts(prisma, { ...scope, userId })
    await assert.rejects(recipientTransfer(prisma, owner, transfer.id))
    await assert.rejects(prepareGmailCutover(deps, recipient, transfer.id, {
      ...signIn, providerAccountId: randomUUID(),
    }))
    assert.ok((await readers(memberId)).some(row => row.id === sourceId))
    assert.ok(!(await readers(outsiderId)).some(row => row.id === sourceId))
    const draft = await prisma.gmailDraftAction.create({ data: { organizationId, ownerUserId: memberId,
      connectionId: sourceId, providerDraftId: randomUUID(), contentFingerprint: 'reviewed', state: 'sending',
      heldHumanSendFingerprint: 'reviewed', sendAfter: new Date(Date.now() + 60_000) } })
    const cutover = await prepareGmailCutover(deps, recipient, transfer.id, signIn)
    const destinationId = await persistConnectedAccount(prisma, { ...recipient, ...persist, cutover,
      connect: signIn, sourceActor: actor(organizationId, outsiderId) })
    assert.notEqual(destinationId, sourceId)
    assert.ok(!(await readers(memberId)).some(row => row.source === 'gmail'))
    assert.ok((await readers(outsiderId)).some(row => row.id === destinationId && row.canRead))
    const cleared = await prisma.commsConnection.findUniqueOrThrow({ where: { id: sourceId }, select: { credentialAccessTokenCiphertext: true } })
    assert.equal(cleared.credentialAccessTokenCiphertext, null)
    const held = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: draft.id } })
    assert.equal(held.state, 'discarded')
    assert.equal(held.heldHumanSendFingerprint, null)
    await assert.rejects(persistConnectedAccount(prisma, { ...persist, ...owner, connect,
      sourceActor: actor(organizationId, memberId) }))
    const jobs = await prisma.queueJob.findMany({ where: { payload: { path: ['connectionId'], equals: destinationId } } })
    assert.deepEqual(new Set(jobs.map(job => job.topic)), new Set([
      COMMS_SYNC_INCREMENTAL_TOPIC, COMMS_SUBSCRIPTIONS_RENEW_TOPIC,
    ]))
    await prisma.queueJob.deleteMany({ where: { id: { in: jobs.map(job => job.id) } } })
  }))

dbTest('Gmail sharing binds the reviewed account and brings a held send back to the owner as a draft', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const owner = actor(organizationId, memberId)
    const teammate = actor(organizationId, outsiderId)
    const deps = commsRouteDeps(fixture, memberId)
    const id = await persistConnectedAccount(prisma, { organizationId, teamId, userId: memberId, sourceActor: owner,
      provider: 'google', encryptionSecret: deps.encryptionKeyRing, connect: googleSignIn() })
    await assert.rejects(reviewGoogleMailboxShare(prisma, teammate, id))
    const review = await reviewGoogleMailboxShare(prisma, owner, id)
    assert.equal(review.endpointId, null)
    await assert.rejects(shareGoogleMailbox(prisma, owner, id, { ...review, address: 'other@example.test' }))
    const held = await prisma.gmailDraftAction.create({ data: { organizationId, ownerUserId: memberId, connectionId: id,
      providerDraftId: randomUUID(), contentFingerprint: 'reviewed', heldHumanSendFingerprint: 'reviewed',
      state: 'sending', sendAfter: new Date(Date.now() + 90_000) } })
    const shared = await shareGoogleMailbox(prisma, owner, id, review)
    assert.equal((await reviewGoogleMailboxShare(prisma, owner, id)).endpointId, shared.endpointId)
    const draft = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: held.id } })
    assert.deepEqual([draft.state, draft.ownerUserId, draft.heldHumanSendFingerprint, draft.sendAfter],
      ['draft', memberId, null, null])
    assert.deepEqual(await shareGoogleMailbox(prisma, owner, id, review), shared)
    await assert.rejects(shareGoogleMailbox(prisma, teammate, id, review))
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: outsiderId } },
      data: { role: 'member' } })
    const conversation = await prisma.commsConversation.create({ data: { organizationId, topic: 'Shared Gmail reply',
      state: 'needs_reply', assignedUserId: memberId } })
    const stream = await prisma.commsStream.create({ data: { endpointId: shared.endpointId, externalStreamId: 'fixture-thread',
      customerAddress: 'client@example.test', conversations: { create: { conversationId: conversation.id } } } })
    const inbound = await prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
      kind: 'inbound', rfcMessageId: '<first@example.test>', body: 'Hello', occurredAt: new Date() } })
    const reply = { organizationId, conversationId: conversation.id, streamId: stream.id,
      inReplyToMessageId: inbound.id,
      idempotencyKey: randomUUID(), body: 'Reply from the shared address', expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision, author: { kind: 'person' as const, userId: outsiderId }, authorize: async () => true }
    let calls = 0
    const mail = { encryptionSecret: deps.encryptionKeyRing, fetchImpl: async (url, init) => {
      assert.equal(new URL(url).pathname, '/gmail/v1/users/me/messages/send')
      assert.equal(init?.method, 'POST')
      const { raw, threadId } = JSON.parse(String(init?.body))
      assert.equal(threadId, 'fixture-thread')
      const mime = Buffer.from(raw, 'base64url').toString()
      assert.ok(mime.includes(review.address))
      assert.match(mime, /To: client@example.test/i)
      assert.match(mime, /In-Reply-To: <first@example.test>/i)
      calls++
      return Response.json({ id: 'fixture-sent', threadId })
    } } satisfies Parameters<typeof sendCommsMailboxReply>[2]
    assert.equal((await sendCommsMailboxReply(prisma, reply, mail)).deliveryState, 'sent')
    assert.equal((await sendCommsMailboxReply(prisma, reply, mail)).deliveryState, 'sent')
    assert.equal(calls, 1)
  }))

dbTest('a regular teammate may reply on a Team channel whoever is assigned, while Personal and legacy keep their audience', () =>
  withFixture(async ({ prisma, teamId, organizationId, outsiderId, memberId, conversationId, endpointId }) => {
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: outsiderId } },
      data: { role: 'member' } })
    const teammate = actor(organizationId, outsiderId)
    teammate.actor.roles = ['member']
    const read = () => loadCommsConversationAccess(prisma, teammate, conversationId)
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: memberId } })
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    assert.equal((await read())?.permissions.canReply, false)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { audience: 'team' } })
    assert.equal((await read())?.permissions.canReply, true)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: {
      audience: 'personal', grantRequired: true, personalOwnerUserId: memberId,
    } })
    await prisma.commsEndpointGrant.create({ data: { endpointId, userId: outsiderId, role: 'manager', grantedByUserId: memberId } })
    assert.equal(await read(), null)
    assert.equal((await loadCommsConversationAccess(prisma, actor(organizationId, memberId),
      conversationId))?.permissions.canAssign, false)
  }))

dbTest('only the current owner can share with the team after independent inbox and exact SMTP sender verification', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    const owner = actor(organizationId, memberId)
    owner.actor.roles = ['member']
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: memberId } },
      data: { role: 'member' } })
    const admin = actor(organizationId, outsiderId)
    const deps = commsRouteDeps(fixture, memberId)
    deps.config.email = { ...deps.config.email, sesRegion: 'test', domain: 'example.test',
      snsTopicArn: 'test', inboundBucket: 'test' }
    const address = `private-${randomUUID()}@example.test`
    const source = await prisma.mailboxConnection.create({ data: {
      organizationId, ownerUserId: memberId, createdByUserId: memberId, address, label: 'Private', username: 'separate-smtp-login',
      smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', imapHost: 'imap.example.test', imapPort: 993,
    } })
    const input = { id: source.id, kind: 'mailbox' as const }
    let subject = ''
    let smtpSubject = ''
    const staged = await stageMailboxShare(deps, owner, input, randomUUID(), {
      testConnection: async endpoints => {
        assert.equal(endpoints.address, address)
        return { folder: 'INBOX', messagesVisible: 0 }
      },
      sendVerification: async (_config, recipient, _id, sentSubject) => {
        assert.equal(recipient, address)
        subject = sentSubject
      },
      sendFromMailbox: async (endpoints, message) => {
        assert.equal(endpoints.address, address)
        assert.equal(endpoints.username, 'separate-smtp-login')
        assert.deepEqual(message.to, [address])
        smtpSubject = message.subject
      },
    })
    const shared = () => prisma.mailboxConnection.findMany({ where: { teamId, address } })
    assert.deepEqual(await shared(), [])
    await assert.rejects(approveMailboxShare(deps, owner, staged.id))
    const receipt = (to: string, from: string, includeIndependent = true): typeof searchMailbox =>
      async (endpoints, query) => {
      assert.equal(endpoints.address, address)
      assert.equal(query.folder, 'INBOX')
      assert.equal(query.subject, `Nessie mailbox verification ${staged.id}`)
      const base = { date: null, fromName: null, messageId: null, to: [to] }
      return { uidValidity: 1, truncated: false, items: [
        ...(includeIndependent ? [{ ...base, from: null, subject, uid: 1 }] : []),
        { ...base, from, subject: smtpSubject, uid: 2 },
      ] }
    }
    await assert.rejects(verifyMailboxShare(deps, owner, staged.id, receipt('other@example.test', address)))
    await assert.rejects(verifyMailboxShare(deps, owner, staged.id, receipt(address, 'different@example.test')))
    await assert.rejects(verifyMailboxShare(deps, owner, staged.id, receipt(address, address, false)))
    await verifyMailboxShare(deps, owner, staged.id, receipt(address, address))
    await assert.rejects(approveMailboxShare(deps, admin, staged.id))
    assert.deepEqual(await shared(), [])
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    await assert.rejects(approveMailboxShare(deps, admin, staged.id))
    assert.deepEqual(await shared(), [])
    const result = await approveMailboxShare(deps, owner, staged.id)
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: result.endpointId } })
    assert.equal(endpoint.status, 'active')
    assert.equal(endpoint.audience, 'team')
    assert.equal(endpoint.mailboxConnectionId, (await shared())[0]?.id)
    assert.equal(await prisma.mailboxShareRequest.count({ where: { id: staged.id } }), 0)
    await assert.rejects(approveMailboxShare(deps, owner, staged.id))
  }))
