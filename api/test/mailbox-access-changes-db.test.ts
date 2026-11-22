import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { scopesForCapabilities } from '@nessie/schemas/google-capabilities'
import { COMMS_SUBSCRIPTIONS_RENEW_TOPIC, COMMS_SYNC_INCREMENTAL_TOPIC } from '@nessie/schemas'
import { listConnectedMailAccounts } from '@nessie/team-admin'
import type { ConnectResult } from '@nessie/comms-connect'
import type { searchMailbox } from '@nessie/agent-mail'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'
import { prepareGmailCutover, recipientTransfer } from '../src/routes/comms/gmail-transfer.js'
import { persistConnectedAccount } from '../src/routes/comms/persist.js'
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
    const transfer = await prisma.gmailMailboxTransfer.create({ data: { sourceId,
      authorizationRevision: source.authorizationRevision,
      consentOrigin: JSON.parse(JSON.stringify(source.authorizationOrigin)),
      recipientUserId: outsiderId, expiresAt: new Date(Date.now() + 60_000) } })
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
    assert.equal(await prisma.commsConnectionCredential.count({ where: { connectionId: sourceId } }), 0)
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

dbTest('team sharing keeps staging private and requires verified receipt and current administrator membership', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    const owner = actor(organizationId, memberId)
    const admin = actor(organizationId, outsiderId)
    const deps = commsRouteDeps(fixture, memberId)
    deps.config.email = { ...deps.config.email, sesRegion: 'test', domain: 'example.test',
      snsTopicArn: 'test', inboundBucket: 'test' }
    const address = `private-${randomUUID()}@example.test`
    const source = await prisma.mailboxConnection.create({ data: {
      organizationId, ownerUserId: memberId, createdByUserId: memberId, address, label: 'Private', username: address,
      smtpHost: 'smtp.example.test', smtpPort: 465, smtpSecurity: 'tls', imapHost: 'imap.example.test', imapPort: 993,
    } })
    const input = { id: source.id, kind: 'mailbox' as const }
    let subject = ''
    const staged = await stageMailboxShare(deps, owner, input, randomUUID(), {
      testConnection: async endpoints => {
        assert.equal(endpoints.address, address)
        return { folder: 'INBOX', messagesVisible: 0 }
      },
      sendVerification: async (_config, recipient, _id, sentSubject) => {
        assert.equal(recipient, address)
        subject = sentSubject
      },
    })
    const shared = () => prisma.mailboxConnection.findMany({ where: { teamId, address } })
    assert.deepEqual(await shared(), [])
    await assert.rejects(approveMailboxShare(deps, owner, staged.id))
    const receipt = (to: string): typeof searchMailbox => async (endpoints, query) => {
      assert.equal(endpoints.address, address)
      assert.equal(query.subject, 'Nessie mailbox verification')
      return { uidValidity: 1, truncated: false, items: [{ date: null, from: null, fromName: null,
        messageId: null, subject, to: [to], uid: 1 }] }
    }
    await assert.rejects(verifyMailboxShare(deps, owner, staged.id, receipt('other@example.test')))
    await verifyMailboxShare(deps, owner, staged.id, receipt(address))
    await assert.rejects(approveMailboxShare(deps, admin, staged.id))
    assert.deepEqual(await shared(), [])
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const result = await approveMailboxShare(deps, admin, staged.id)
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: result.endpointId } })
    assert.equal(endpoint.status, 'read_only')
    assert.equal(endpoint.mailboxConnectionId, (await shared())[0]?.id)
    assert.equal(await prisma.mailboxShareRequest.count({ where: { id: staged.id } }), 0)
    await assert.rejects(approveMailboxShare(deps, admin, staged.id))
  }))
