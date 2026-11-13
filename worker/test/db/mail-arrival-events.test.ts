import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { clearConnectors, registerConnector, sealSecret, type CommunicationsConnector } from '@nessie/comms-connect'
import { renewCommsSubscriptions } from '../../src/control/comms-subscriptions.js'
import { PrismaClient } from '@prisma/client'
import { claimCommsSync, releaseCommsSync } from '../../src/control/comms-sync-claim.js'
import { recordMailboxStatus } from '../../src/control/mail-arrival-events.js'
import { processCommsWebhookJob } from '../../src/control/comms-webhook.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('mail signals are leased, deduplicated, scoped, revocable, and independent of reconciliation', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { email: `events-${suffix}@example.test`, displayName: 'Events' } })
  const org = await prisma.organization.create({ data: { name: `Events ${suffix}` } })
  const keys: string[] = []
  t.after(async () => {
    clearConnectors()
    await prisma.queueJob.deleteMany({ where: { OR: keys.map((key) => ({ idempotencyKey: { startsWith: key } })) } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Support' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const claimId = randomUUID()
  const reconciled = new Date(Date.now() - 11 * 60_000)
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId: org.id, ownerUserId: user.id, createdByUserId: user.id, address: `mail-${suffix}@example.test`, label: 'Private',
    username: 'fixture', imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587,
    eventClaimId: claimId, eventLeaseUntil: new Date(Date.now() + 90_000), lastMailReconciledAt: reconciled,
  } })
  keys.push(`mail-arrival:${mailbox.id}:`)
  const arrivals: unknown[] = []
  const sent: Array<{ scopes: unknown; data: unknown }> = []
  const deps = { prisma, onArrival: async (_tx: unknown, input: unknown) => { arrivals.push(input) },
    realtimeTransport: { publishWs: async (scopes: unknown, input: { data: unknown }) => {
    sent.push({ scopes, data: input.data })
  } } }
  const first = { messagesVisible: 1, uidNext: 2, uidValidity: 1 }
  await recordMailboxStatus(deps, mailbox, claimId, first)
  assert.equal(sent.length, 0, 'baseline is not an arrival')
  const next = { ...first, uidNext: 3, messagesVisible: 2 }
  await Promise.all([
    recordMailboxStatus(deps, mailbox, claimId, next), recordMailboxStatus(deps, mailbox, claimId, next),
  ])
  assert.equal(sent.length, 1)
  assert.equal(arrivals.length, 1)
  assert.ok(arrivals[0] && typeof arrivals[0] === 'object')
  assert.deepEqual(Object.fromEntries(Object.entries(arrivals[0]).filter(([key]) => key.startsWith('uid'))),
    { uidFrom: 2, uidUntil: 3, uidValidity: 1 })
  assert.deepEqual(sent[0]?.scopes, [{ kind: 'user', organizationId: org.id, userId: user.id }])
  assert.deepEqual(sent[0]?.data, { accountId: mailbox.id, source: 'mailbox' })
  assert.equal((await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } }))
    .lastMailReconciledAt?.getTime(), reconciled.getTime(), 'an event cannot postpone the backup poll')
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: keys[0] } } }), 0)
  const shared = await prisma.mailboxConnection.update({
    where: { id: mailbox.id }, data: { ownerUserId: null, teamId: team.id },
  })
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId: org.id, teamId: team.id, provider: 'email', externalAccountId: mailbox.id,
    mailboxConnectionId: mailbox.id, address: mailbox.address, label: 'Support',
    status: 'read_only', monitorUserId: user.id,
  } })
  await recordMailboxStatus(deps, mailbox, claimId, { ...next, uidNext: 4 }, true)
  assert.equal(sent.length, 1, 'a captured private listener cannot publish after ownership changes')
  await recordMailboxStatus(deps, shared, claimId, { ...next, uidNext: 4 }, true)
  assert.deepEqual(sent[1]?.scopes, [{ kind: 'team', organizationId: org.id, teamId: team.id }])
  const queued = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: { startsWith: keys[0] } } })
  assert.deepEqual(queued.payload, { endpointId: endpoint.id })
  await prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { eventClaimId: randomUUID() } })
  await recordMailboxStatus(deps, shared, claimId, { ...next, uidNext: 5 })
  assert.equal(sent.length, 2, 'stale lease cannot publish')
  assert.equal(arrivals.length, 2)
  const currentClaim = (await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: mailbox.id } })).eventClaimId!
  await recordMailboxStatus(deps, shared, currentClaim, { uidValidity: 2, uidNext: 1, messagesVisible: 0 })
  await recordMailboxStatus(deps, shared, currentClaim, { uidValidity: 2, uidNext: 1, messagesVisible: 1 })
  assert.equal(arrivals.length, 2, 'UIDVALIDITY reset/count changes are not arrivals')
  await prisma.mailboxConnection.update({ where: { id: shared.id }, data: { eventLeaseUntil: new Date(0) } })
  await recordMailboxStatus(deps, shared, currentClaim, { uidValidity: 2, uidNext: 2, messagesVisible: 2 })
  assert.equal(arrivals.length, 2, 'a lease expiring during an authority check cannot publish')

  const native = await prisma.commsConnection.create({ data: {
    organizationId: org.id, teamId: team.id, ownerUserId: user.id, provider: 'google',
    externalTenantId: 'example.test', externalUserId: `native-${suffix}@example.test`,
    grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    credential: { create: { accessTokenCiphertext: sealSecret('fixture-key', 'fixture', 'comms.credential'), scopeHash: 'fixture' } },
  } })
  const claimed = await claimCommsSync(prisma, native.id)
  assert.ok(claimed)
  assert.equal(await claimCommsSync(prisma, native.id), null)
  await releaseCommsSync(prisma, native.id, randomUUID())
  assert.equal(await claimCommsSync(prisma, native.id), null)
  await prisma.commsConnection.update({ where: { id: native.id }, data: { syncLeaseUntil: new Date(0) } })
  const recovered = await claimCommsSync(prisma, native.id)
  assert.ok(recovered)
  await releaseCommsSync(prisma, native.id, claimed)
  assert.equal(await claimCommsSync(prisma, native.id), null, 'old process cannot release recovered ownership')
  keys.push(`comms-webhook-incremental:${native.id}:`)
  const body = { message: { data: Buffer.from(JSON.stringify({ emailAddress: native.externalUserId,
    historyId: '123' })).toString('base64'), messageId: 'fixture-delivery' } }
  const payload = { provider: 'google' as const, headers: {}, rawBody: JSON.stringify(body), receivedAt: new Date().toISOString() }
  await processCommsWebhookJob({ prisma }, payload)
  await processCommsWebhookJob({ prisma }, payload)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: keys[1] } } }), 1,
    'the old API authenticated Google before queueing and discarded its bearer')
  const receipt = { version: 1 as const, provider: 'google' as const, receivedAt: payload.receivedAt,
    deliveryId: 'fixture-delivery', emailAddress: native.externalUserId!, historyId: '123' }
  await processCommsWebhookJob({ prisma }, receipt)
  await processCommsWebhookJob({ prisma }, receipt)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: keys[1] } } }), 2,
    'the new receipt wakes sync once; replay of either representation is deduplicated')
  await releaseCommsSync(prisma, native.id, recovered)
  let watches = 0
  const connector: CommunicationsConnector = {
    provider: 'google', connect: async () => { throw new Error('unused') },
    refreshCredentials: async () => { throw new Error('unused') }, discoverResources: async () => [],
    runInitialSync: async () => ({ events: [], hasMore: false, checkpoint: {} }),
    runIncrementalSync: async () => ({ events: [], hasMore: false, checkpoint: {} }),
    processWebhook: async () => [], disconnect: async () => undefined,
    renewSubscriptions: async () => { watches += 1; return [{ externalSubscriptionId: 'initial-watch',
      clientState: '123', expiresAt: new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString() }] },
  }
  registerConnector('google', () => connector)
  keys.push(`comms-watch-initial:${native.id}:`)
  await renewCommsSubscriptions({ prisma, encryptionSecret: 'fixture-key' }, {})
  assert.equal(watches, 1, 'a connection with no previous watch or sync timestamps initializes its watch')
  assert.equal(await prisma.commsSubscription.count({ where: { connectionId: native.id, status: 'active' } }), 1)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: { startsWith: keys[2] } } }), 1)

})
