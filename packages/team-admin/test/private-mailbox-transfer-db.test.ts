import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { SmtpError } from '@nessie/agent-mail'
import { transferPrivateMailbox, isPrivateMailboxOwnershipCurrent } from '../src/private-mailbox-transfer.js'
import { dispatchMailboxSendAction } from '../src/mailbox-send-actions.js'
import { mailboxForActor } from '../src/connected-mail.js'
import { resolveMailboxForToolCall } from '../src/mailbox-connection-access.js'
import {
  deleteMailboxConnection,
  loadManageableMailboxConnection,
  verifyMailboxConnection,
} from '../src/mailbox-connection-management.js'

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

const transferWithOptionalReturn = async (f: Awaited<ReturnType<typeof fixture>>, returnToOwner: boolean) => {
  await transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true })
  if (returnToOwner) await transferPrivateMailbox(f.prisma, {
    ...f.input, ownerUserId: f.recipient.id, recipientUserId: f.owner.id,
  }, { authorizeRecipient: async () => true })
}

for (const returnToOwner of [false, true]) {
  const cycle = returnToOwner ? 'away and back' : 'to another person'
  dbTest(`captured management cannot verify or disconnect after transfer ${cycle}`, async (t) => {
    const f = await fixture(t)
    const captured = await loadManageableMailboxConnection(f.prisma, {
      actor: { role: 'member', teamId: f.team.id, userId: f.owner.id },
      connectionId: f.connection.id, organizationId: f.organization.id,
    })
    await transferWithOptionalReturn(f, returnToOwner)
    let tests = 0
    await assert.rejects(verifyMailboxConnection(f.prisma, captured, {
      encryptionSecret: key, testConnection: async () => { tests++; return { folder: 'INBOX', messagesVisible: 3 } },
    }), { refusal: 'connection_not_found' })
    assert.equal(tests, 0, 'an already stale management request never dials')
    await assert.rejects(deleteMailboxConnection(f.prisma, captured), { refusal: 'connection_not_found' })
    const ownerUserId = returnToOwner ? f.owner.id : f.recipient.id
    const current = await loadManageableMailboxConnection(f.prisma, {
      actor: { role: 'member', teamId: f.team.id, userId: ownerUserId },
      connectionId: f.connection.id, organizationId: f.organization.id,
    })
    assert.equal(current.ownerUserId, ownerUserId)
    assert.equal(current.lastVerifiedAt, null)
    await deleteMailboxConnection(f.prisma, current)
    assert.equal(await f.prisma.mailboxConnection.findUnique({ where: { id: current.id } }), null)
    assert.equal(await f.prisma.mailboxConnectionCredential.findUnique({ where: { connectionId: current.id } }), null)
  })

  for (const outcome of ['success', 'credential rejection', 'transient failure']) {
    dbTest(`admitted retest ${outcome} cannot write or disclose after transfer ${cycle}`, async (t) => {
      const f = await fixture(t)
      let entered!: () => void
      const admitted = new Promise<void>((resolve) => { entered = resolve })
      let finish!: () => void
      const held = new Promise<void>((resolve) => { finish = resolve })
      const checking = verifyMailboxConnection(f.prisma, f.connection, {
        encryptionSecret: key, testConnection: async () => {
          entered()
          await held
          if (outcome === 'credential rejection') throw new SmtpError('Denied', 535, 'auth')
          if (outcome === 'transient failure') throw new SmtpError('Unavailable', 421, 'transient')
          return { folder: 'INBOX', messagesVisible: 12 }
        },
      })
      const refused = assert.rejects(checking, { refusal: 'connection_not_found' })
      await admitted
      await transferWithOptionalReturn(f, returnToOwner)
      finish()
      await refused
      const current = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.connection.id } })
      assert.equal(current.ownerUserId, returnToOwner ? f.owner.id : f.recipient.id)
      assert.equal(current.ownershipRevision, returnToOwner ? 2 : 1)
      assert.equal(current.status, 'active')
      assert.equal(current.statusReason, null)
      assert.equal(current.lastVerifiedAt, null, 'late verification never changes the recipient status')
    })
  }
}

dbTest('shared mailbox management keeps selected-team admin gates and current retest/disconnect', async (t) => {
  const f = await fixture(t)
  await f.prisma.mailboxConnection.update({
    where: { id: f.connection.id }, data: { ownerUserId: null, teamId: f.team.id, status: 'needs_reauthorization' },
  })
  const input = { connectionId: f.connection.id, organizationId: f.organization.id }
  await assert.rejects(loadManageableMailboxConnection(f.prisma, { ...input,
    actor: { role: 'member', teamId: f.team.id, userId: f.owner.id } }), { refusal: 'not_permitted' })
  await assert.rejects(loadManageableMailboxConnection(f.prisma, { ...input,
    actor: { role: 'admin', teamId: randomUUID(), userId: f.owner.id } }), { refusal: 'connection_not_found' })
  const shared = await loadManageableMailboxConnection(f.prisma, { ...input,
    actor: { role: 'admin', teamId: f.team.id, userId: f.owner.id } })
  assert.equal((await verifyMailboxConnection(f.prisma, shared, {
    encryptionSecret: key, testConnection: async () => ({ folder: 'INBOX', messagesVisible: 3 }),
  })).ok, true)
  const verified = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: shared.id } })
  assert.equal(verified.status, 'active')
  assert.ok(verified.lastVerifiedAt)
  await deleteMailboxConnection(f.prisma, shared)
  assert.equal(await f.prisma.mailboxConnectionAgentAccess.count({ where: { connectionId: shared.id } }), 0)
})

dbTest('private transfer moves ownership, seals stay unchanged, prior access fails and audit is atomic', async (t) => {
  const f = await fixture(t)
  const credential = await f.prisma.mailboxConnectionCredential.findUniqueOrThrow({
    where: { connectionId: f.connection.id },
  })
  const routing = await f.prisma.agentTrigger.create({ data: {
    agentId: f.agent.id, type: 'event', name: 'Former owner folder route',
    config: { createdByUserId: f.owner.id, mailboxRouting: { accountId: f.connection.id } },
  } })
  await f.prisma.mailboxConnection.update({ where: { id: f.connection.id }, data: {
    mailAutomationSettings: { version: 1, teams: { [f.team.id]: {
      defaultAction: f.agent.id, folderActions: {}, routingTriggerIds: { [f.agent.id]: routing.id },
    } } }, mailFolderStatus: { Requests: { ownershipRevision: 0,
      status: { messagesVisible: 48, uidNext: 49, uidValidity: 1 } } },
  } })
  await transferPrivateMailbox(f.prisma, f.input, { authorizeRecipient: async () => true })
  const row = await f.prisma.mailboxConnection.findUniqueOrThrow({ where: { id: f.connection.id } })
  assert.equal(row.ownerUserId, f.recipient.id)
  assert.equal(row.teamId, null)
  assert.equal(row.ownershipRevision, 1)
  assert.equal(row.eventClaimId, null)
  assert.equal(row.eventLeaseUntil, null)
  assert.equal(row.mailStatus, null)
  assert.equal(row.lastMailReconciledAt, null)
  assert.deepEqual(row.mailAutomationSettings, {})
  assert.deepEqual(row.mailFolderStatus, {})
  assert.equal((await f.prisma.agentTrigger.findUniqueOrThrow({ where: { id: routing.id } })).enabled, false)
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


dbTest('a freshly verified UOA recipient needs no copied organisation or team membership',async t=>{
  const f=await fixture(t)
  await f.prisma.teamMember.deleteMany({where:{teamId:f.team.id}})
  await f.prisma.organizationMember.deleteMany({where:{organizationId:f.organization.id,userId:f.recipient.id}})
  await f.prisma.organizationMember.updateMany({where:{organizationId:f.organization.id},data:{role:null}})
  await f.prisma.user.updateMany({where:{id:{in:[f.owner.id,f.recipient.id,f.other.id]}},
    data:{email:null,displayName:null}})
  for (const user of [f.owner,f.recipient,f.other]) await f.prisma.user.update({where:{id:user.id},
    data:{uoaSub:randomUUID()}})
  const externalOrgId=randomUUID()
  await f.prisma.organization.update({where:{id:f.organization.id},data:{externalOrgId,name:null}})
  await f.prisma.team.update({where:{id:f.team.id},data:{externalOrgId,externalTeamId:randomUUID(),name:null}})
  await transferPrivateMailbox(f.prisma,f.input,{authorizeRecipient:async ()=>true})
  const current=await f.prisma.mailboxConnection.findUniqueOrThrow({where:{id:f.connection.id}})
  assert.equal(current.ownerUserId,f.recipient.id)
  assert.equal(current.ownershipRevision,1)
  assert.equal(await f.prisma.organizationMember.count({where:{organizationId:f.organization.id,
    userId:f.recipient.id}}),0)
  assert.equal(await f.prisma.teamMember.count({where:{teamId:f.team.id}}),0)
})
