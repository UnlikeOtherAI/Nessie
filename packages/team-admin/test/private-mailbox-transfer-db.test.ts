import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { transferPrivateMailbox, isPrivateMailboxOwnershipCurrent } from '../src/private-mailbox-transfer.js'
import { dispatchMailboxSendAction } from '../src/mailbox-send-actions.js'
import { mailboxForActor } from '../src/connected-mail.js'
import { resolveMailboxForToolCall } from '../src/mailbox-connection-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const key = 'private-mailbox-transfer-isolated-test-key'
const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mail-transfer-${randomUUID()}` } })
  const users = await Promise.all(['owner', 'recipient', 'other'].map((name) => prisma.user.create({ data: {
    displayName: name, email: `${name}-${randomUUID()}@example.test`,
  } })))
  const [owner, recipient, other] = users
  assert(owner && recipient && other)
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Mail transfer' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail team' } })
  for (const user of users) await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: 'member',
  } })
  for (const user of [owner, recipient]) await prisma.teamMember.create({ data: {
    teamId: team.id, userId: user.id, role: 'member',
  } })
  const connection = await prisma.mailboxConnection.create({ data: {
    organizationId: organization.id, ownerUserId: owner.id, createdByUserId: owner.id,
    address: `jakub-${randomUUID()}@example.test`, label: 'Private work mail', username: 'mail-user',
    imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
    smtpSecurity: 'tls',
    eventClaimId: randomUUID(), eventLeaseUntil: new Date(Date.now() + 90_000),
    eventMode: 'idle', mailStatus: JSON.stringify({ uidNext: 3, uidValidity: 1, messagesVisible: 2 }),
    lastMailReconciledAt: new Date(),
    credential: { create: { secretCiphertext: sealSecret(key, 'isolated-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } },
  } })
  const agent = await prisma.agent.create({ data: {
    organizationId: organization.id, teamId: team.id, name: 'Old inbox helper', role: 'assistant',
    ownerUserId: owner.id, systemPrompt: 'Read mail',
  } })
  await prisma.mailboxConnectionAgentAccess.create({ data: {
    organizationId: organization.id, connectionId: connection.id, agentId: agent.id, grantedByUserId: owner.id,
  } })
  const input = { connectionId: connection.id, organizationId: organization.id, ownerUserId: owner.id,
    recipientUserId: recipient.id, teamId: team.id, requestId: randomUUID() }
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    await prisma.$disconnect()
  })
  return { prisma, organization, owner, recipient, other, team, connection, agent, input }
}

dbTest('private transfer moves ownership, seals stay unchanged, prior access fails and audit is atomic', async (t) => {
  const f = await fixture(t)
  const credential = await f.prisma.mailboxConnectionCredential.findUniqueOrThrow({
    where: { connectionId: f.connection.id },
  })
  await transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true })
  const row = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.connection.id } })
  assert.equal(row.ownerUserId, f.recipient.id)
  assert.equal(row.teamId, null)
  assert.equal(row.ownershipRevision, 1)
  assert.equal(row.eventClaimId, null)
  assert.equal(row.eventLeaseUntil, null)
  assert.equal(row.mailStatus, null)
  assert.equal(row.lastMailReconciledAt, null)
  assert.equal(row.createdByUserId, f.owner.id, 'installer attribution is historical')
  assert.deepEqual(await f.prisma.mailboxConnectionCredential.findUnique({
    where: { connectionId: row.id },
  }), credential)
  assert.equal(await f.prisma.mailboxConnectionAgentAccess.count({ where: { connectionId: row.id } }), 0)
  await assert.rejects(mailboxForActor(f.prisma, { organizationId: f.organization.id, userId: f.owner.id,
    teamId: f.team.id }, row.id), { code: 'NOT_FOUND' })
  assert.equal((await mailboxForActor(f.prisma, { organizationId: f.organization.id, userId: f.recipient.id,
    teamId: f.team.id }, row.id)).id, row.id)
  await assert.rejects(resolveMailboxForToolCall(f.prisma, { organizationId: f.organization.id,
    agentId: f.agent.id, effectiveUserId: f.recipient.id, connectionId: row.id }), { code: 'NO_MAILBOX' })
  const audit = await f.prisma.auditLog.findFirstOrThrow({ where: { resourceId: row.id, action: 'mailbox.connection.transferred' } })
  assert.deepEqual(audit.metadata, {
    previousOwnerUserId: f.owner.id, ownerUserId: f.recipient.id, ownershipRevision: 1,
  })
  assert.ok(audit.entryHash)
})

dbTest('another owner or admin, other tenants, self and non-team recipients cannot transfer', async (t) => {
  const f = await fixture(t)
  await assert.rejects(transferPrivateMailbox(f.prisma, { ...f.input, ownerUserId: f.other.id }, {
    authorizeRecipient: async () => true,
  }), { refusal: 'connection_not_found' })
  await assert.rejects(transferPrivateMailbox(f.prisma, { ...f.input, organizationId: randomUUID() }, {
    authorizeRecipient: async () => true,
  }), { refusal: 'connection_not_found' })
  for (const recipientUserId of [f.owner.id, f.other.id]) await assert.rejects(transferPrivateMailbox(f.prisma,
    { ...f.input, recipientUserId }, { authorizeRecipient: async () => true }), { refusal: 'not_permitted' })
  await assert.rejects(transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => false }), {
    refusal: 'not_permitted',
  })
  const current = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.connection.id } })
  assert.equal(current.ownerUserId, f.owner.id)
  assert.equal(await f.prisma.auditLog.count({ where: { resourceId: f.connection.id } }), 0)
})

dbTest('shared mailbox and revoked local team membership are refused', async (t) => {
  const f = await fixture(t)
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.team.id, userId: f.recipient.id } } })
  await assert.rejects(transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true }), {
    refusal: 'not_permitted',
  })
  await f.prisma.mailboxConnection.update({
    where: { id: f.connection.id }, data: { ownerUserId: null, teamId: f.team.id },
  })
  await assert.rejects(transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true }), {
    refusal: 'connection_not_found',
  })
})

dbTest('concurrent owner transfers commit only once; captured ownership never survives an away/back cycle', async (t) => {
  const f = await fixture(t)
  const results = await Promise.allSettled([1, 2].map(() => transferPrivateMailbox(f.prisma, f.input, {
    authorizeRecipient: async () => true,
  })))
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(await isPrivateMailboxOwnershipCurrent(f.prisma, f.connection), false)
  await transferPrivateMailbox(f.prisma, { ...f.input, ownerUserId: f.recipient.id, recipientUserId: f.owner.id }, {
    authorizeRecipient: async () => true,
  })
  assert.equal(await isPrivateMailboxOwnershipCurrent(f.prisma, f.connection), false)
  const current = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.connection.id } })
  assert.equal(current.ownershipRevision, 2)
})

dbTest('a prepared old-owner send cannot dial SMTP after transfer', async (t) => {
  const f = await fixture(t)
  await transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true })
  let sends = 0
  await assert.rejects(dispatchMailboxSendAction(f.prisma, {
    clientRequestId: randomUUID(), connection: f.connection, ownerUserId: f.owner.id,
    organizationId: f.organization.id, mail: { idempotencyKey: randomUUID(), to: ['customer@example.test'],
      body: 'Controlled test', subject: 'Transfer test' },
  }, { encryptionSecret: key, sendMailbox: async () => { sends++ } }), { code: 'NOT_FOUND' })
  assert.equal(sends, 0)
})

dbTest('an SMTP request admitted before transfer settles with original owner and never replays', async (t) => {
  const f = await fixture(t)
  let admitted!: () => void
  const entered = new Promise<void>((resolve) => { admitted = resolve })
  let finish!: () => void
  const held = new Promise<void>((resolve) => { finish = resolve })
  const requestId = randomUUID()
  let sends = 0
  const input = { clientRequestId: requestId, connection: f.connection, ownerUserId: f.owner.id,
    organizationId: f.organization.id, mail: { idempotencyKey: requestId, to: ['customer@example.test'],
      body: 'Controlled test', subject: 'Transfer test' } }
  const send = dispatchMailboxSendAction(f.prisma, input, { encryptionSecret: key,
    sendMailbox: async () => { sends++; admitted(); await held } })
  await entered
  try {
    await transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true })
  } finally { finish() }
  const result = await send
  assert.equal(result.status, 'sent')
  const receipt = await f.prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: result.actionId } })
  assert.equal(receipt.ownerUserId, f.owner.id)
  assert.equal(receipt.state, 'sent')
  await assert.rejects(dispatchMailboxSendAction(f.prisma, input, { encryptionSecret: key,
    sendMailbox: async () => { sends++ } }), { code: 'NOT_FOUND' })
  assert.equal(sends, 1)
})


dbTest('transfer while credentials resolve blocks final SMTP admission', async (t) => {
  const f = await fixture(t)
  let resolving!: () => void
  const entered = new Promise<void>((resolve) => { resolving = resolve })
  let finish!: () => void
  const held = new Promise<void>((resolve) => { finish = resolve })
  const original = f.prisma.mailboxConnectionCredential.findUnique.bind(f.prisma.mailboxConnectionCredential)
  f.prisma.mailboxConnectionCredential.findUnique = (async (args: Parameters<typeof original>[0]) => {
    const value = await original(args)
    resolving()
    await held
    return value
  }) as typeof original
  let sends = 0
  const requestId = randomUUID()
  const send = dispatchMailboxSendAction(f.prisma, {
    clientRequestId: requestId, connection: f.connection, ownerUserId: f.owner.id,
    organizationId: f.organization.id, mail: { idempotencyKey: requestId, to: ['customer@example.test'],
      body: 'Controlled test', subject: 'Transfer test' },
  }, { encryptionSecret: key, sendMailbox: async () => { sends++ } })
  const failed = assert.rejects(send, { code: 'NOT_FOUND' })
  await entered
  try { await transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true }) }
  finally { finish(); f.prisma.mailboxConnectionCredential.findUnique = original }
  await failed
  assert.equal(sends, 0)
  const receipt = await f.prisma.mailboxSendAction.findUniqueOrThrow({ where: {
    connectionId_clientRequestId: { connectionId: f.connection.id, clientRequestId: requestId },
  } })
  assert.equal(receipt.state, 'ready', 'no provider call was admitted')
})
