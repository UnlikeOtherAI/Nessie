import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { personalAssistantHomeKey } from '@nessie/schemas'
import { admittedTeamSender, withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { captureSmsReceipt } from '../src/sms-receipt-intake.js'
import { processSmsReceipt } from '../src/sms-receipt-processing.js'
import { sweepSmsInboxRecovery } from '../src/sms-inbox-recovery.js'
import { sendCommsSmsReply } from '../src/comms-sms-reply.js'
import { setPhoneNumberOwner } from '../src/phone-number-owner.js'
import { createTelephoneSmsAdmission } from '../src/telephone-sms-admission.js'

if (!process.env.DATABASE_URL) throw new Error('SMS inbox tests require DATABASE_URL')

test('SMS admission resolves the allocated local team to its actual UOA binding', async () =>
  withSmsNumber(async f => {
    const scope = { organizationId: `uoa-org-${randomUUID()}`, teamId: `uoa-team-${randomUUID()}` }
    await f.prisma.team.update({ where: { id: f.teams[0]!.id },
      data: { externalOrgId: scope.organizationId, externalTeamId: scope.teamId } })
    const admit = createTelephoneSmsAdmission({ actorIssuer: 'https://nessie.test',
      actorKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, actorKeyId: 'fixture',
      appKey: `uoa_app_${'p'.repeat(32)}`, baseUrl: 'https://1.1.1.1' }, {
      fetchImpl: async (_url, init) => {
        const token = new Headers(init.headers).get('X-UOA-Service-Assertion')!
        const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.organisation_id, scope.organizationId)
        assert.equal(claims.team_id, scope.teamId)
        return Response.json({ status: 'no_match', authentication: 'none' })
      },
    })
    const input = { organizationId: f.organizationId, teamId: f.teams[0]!.id,
      accountSid: f.number.accountSid, messageSid: 'SM' + randomUUID().replaceAll('-', ''), number: '+447700900456' }
    assert.equal((await admit(input)).status, 'no_match')
    await assert.rejects(admit({ ...input, organizationId: randomUUID() }),
      { code: 'UOA_SMS_ADMISSION_SCOPE_UNAVAILABLE' })
  }))

test('a late first callback cannot deliver old content to a newly claimed personal owner', async () =>
  withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    await f.prisma.smsAllocation.update({ where: { id: allocation.id },
      data: { startedAt: new Date(Date.now() - 10000) } })
    const created = new Date(Date.now() - 5000)
    await setPhoneNumberOwner(f.deps, f.actor, { numberId: f.number.id, teamId: f.teams[0]!.id,
      revision: 1, ownerSubject: 'new-owner', authorizeOwner: async () => true,
      authorizeTeamManagement: async () => true })
    const sid = 'SM' + randomUUID().replaceAll('-', '')
    await assert.rejects(captureSmsReceipt(f.prisma, { kind: 'inbound', accountSid: f.number.accountSid,
      allocationId: allocation.id, readInboundCreation: async () => created, fields: {
        AccountSid: f.number.accountSid, MessageSid: sid, From: 'Apple', To: f.number.number,
        Body: 'Synthetic historical private message', NumMedia: '0',
      } }), { code: 'CALLBACK_ATTRIBUTION_AMBIGUOUS' })
    assert.equal(await f.prisma.smsReceipt.count({ where: { messageSid: sid } }), 0)
  }))

test('a UOA-admitted ordinary team sender retains its existing identity and single agent wake', async () =>
  withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    await f.prisma.smsAllocation.update({ where: { id: allocation.id },
      data: { startedAt: new Date(Date.now() - 10000) } })
    await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
    const sid = 'SM' + randomUUID().replaceAll('-', '')
    const receiptId = await captureSmsReceipt(f.prisma, { kind: 'inbound', accountSid: f.number.accountSid,
      allocationId: allocation.id, senderAdmission: admittedTeamSender(f.teams[0]!.id),
      readInboundCreation: async () => new Date(Date.now() - 5000), fields: {
        AccountSid: f.number.accountSid, MessageSid: sid, From: '+447700900456', To: f.number.number,
        Body: 'hej, cn u help?', NumMedia: '0',
      } })
    let wakes = 0
    for (let attempt = 0; attempt < 2; attempt++) await processSmsReceipt(f.prisma, {
      receiptId, onEligibleInbound: async () => { wakes++ },
    })
    assert.equal(wakes, 1)
    const message = await f.prisma.commsMessage.findFirstOrThrow({ where: { providerMessageId: sid },
      include: { stream: true } })
    assert.ok(message.stream?.identityId)
  }))

for (const from of ['Apple', '12345', '+447700900456']) {
  test(`provider-verified ${from} reaches the team inbox without authenticating its sender`, async () =>
    withSmsNumber(async f => {
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
        teamId: f.teams[0]!.id, name: 'SMS', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { startedAt: new Date(Date.now() - 10000) } })
      await f.prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
      const fields = { AccountSid: f.number.accountSid, MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
        From: from, To: f.number.number, Body: 'Příchozí zpráva — synthetic test', NumMedia: '0' }
      const receiptId = await captureSmsReceipt(f.prisma, { kind: 'inbound', fields,
        accountSid: f.number.accountSid, allocationId: allocation.id,
        ...(!from.startsWith('+') ? { senderAdmission: admittedTeamSender(f.teams[0]!.id) } : {}),
        readInboundCreation: async () => new Date(Date.now() - 5000) })
      const process = () => processSmsReceipt(f.prisma, { receiptId,
        onEligibleInbound: async () => { assert.fail('An unverified sender cannot wake an agent') } })
      try {
        await Promise.all([process(), process()])
        const receipt = await f.prisma.smsReceipt.findUniqueOrThrow({ where: { id: receiptId } })
        assert.equal(receipt.senderAdmissionStatus, 'denied')
        assert.equal(receipt.senderSubject, null)
        assert.equal(receipt.senderTokenVersion, null)
        const messages = await f.prisma.commsMessage.findMany({ where: { providerMessageId: fields.MessageSid },
          include: { stream: true, conversation: true } })
        assert.equal(messages.length, 1)
        const message = messages[0]!
        assert.equal(message.stream?.endpointId, allocation.endpointId)
        assert.equal(message.stream?.identityId, null)
        assert.equal(message.conversation.state, 'needs_reply')
        assert.equal(await f.prisma.commsContactIdentity.count({ where: { teamId: f.teams[0]!.id } }), 0)
        const replies = await f.prisma.queueJob.count({ where: { idempotencyKey: `personal-sms:${receiptId}` } })
        assert.equal(replies, from.startsWith('+') ? 1 : 0)
        if (!from.startsWith('+')) {
          for (const author of [{ kind: 'agent' as const, agentId: randomUUID() },
            { kind: 'person' as const, userId: f.actor.userId }]) {
            await assert.rejects(sendCommsSmsReply(f.prisma, { organizationId: f.organizationId,
              conversationId: message.conversationId, streamId: message.streamId!,
              inReplyToMessageId: message.id, expectedRevision: message.conversation.revision,
              expectedSendFenceRevision: message.conversation.sendFenceRevision, idempotencyKey: randomUUID(),
              body: 'Synthetic reply', author, authorize: async () => true }, {
              provider: f.deps.provider, publicStatusUrl: f.deps.publicStatusUrl,
              authorizeDestination: async () => { assert.fail('One-way address must fail before paid work') },
            }), { code: 'REPLY_UNAVAILABLE' })
          }
        }
      } finally { await f.prisma.queueJob.deleteMany({ where: { idempotencyKey: `personal-sms:${receiptId}` } }) }
    }))
}

test('already-processed denials recover without resetting the receipt or the history cursor', async () =>
  withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const processedAt = new Date(Date.now() - 60000)
    const sid = 'SM' + randomUUID().replaceAll('-', '')
    const receipt = await f.prisma.smsReceipt.create({ data: { accountSid: f.number.accountSid, messageSid: sid,
      allocationId: allocation.id, kind: 'inbound', senderAdmissionStatus: 'denied', processedAt,
      fields: { AccountSid: f.number.accountSid, MessageSid: sid, From: 'Apple', To: f.number.number,
        Body: 'Historical synthetic message', NumMedia: '0', nessieOccurredAt: processedAt.toISOString() } } })
    await f.prisma.smsOperation.create({ data: { organizationId: f.organizationId, numberId: f.number.id,
      actorUserId: f.actor.userId, kind: 'inbound_sync', state: 'active', key: randomUUID(),
      input: { checkedAt: new Date().toISOString() } } })
    await sweepSmsInboxRecovery(f.prisma, { accountSid: 'AC' + 'a'.repeat(32) })
    assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: sid } }), 0)
    const now = new Date()
    await Promise.all([1, 2].map(() => sweepSmsInboxRecovery(f.prisma, {
      accountSid: f.number.accountSid, now, log: (_id, error) => { throw error },
    })))
    const jobs = await f.prisma.queueJob.findMany({ where: {
      idempotencyKey: { startsWith: `sms-inbox-recovery:${receipt.id}:` } } })
    assert.equal(jobs.length, 1)
    await sweepSmsInboxRecovery(f.prisma, { accountSid: f.number.accountSid,
      now: new Date(now.getTime() + 3600000) })
    assert.equal(await f.prisma.queueJob.count({ where: {
      idempotencyKey: { startsWith: `sms-inbox-recovery:${receipt.id}:` } } }), 2,
    'An unprojected receipt gets another bounded attempt without editing the original job')
    await processSmsReceipt(f.prisma, { receiptId: receipt.id, recoverInbox: true,
      onEligibleInbound: async () => { assert.fail('Recovery cannot wake an agent') } })
    assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: sid } }), 1)
    const after = await f.prisma.smsReceipt.findUniqueOrThrow({ where: { id: receipt.id } })
    assert.deepEqual(after, receipt)
    assert.equal((await sweepSmsInboxRecovery(f.prisma, { accountSid: f.number.accountSid })).due, 0)
    assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `personal-sms:${receipt.id}` } }), 0)
  }))

test('personal passive messages stay in the captured owner home with no person identity or team inbox', async () =>
  withSmsNumber(async f => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'Personal SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const ownerSubject = `sms-owner-${randomUUID()}`
    const owner = await f.prisma.user.create({ data: { uoaSub: ownerSubject } })
    const team = f.teams[0]!
    const agent = await f.prisma.agent.create({ data: { organizationId: f.organizationId, teamId: team.id,
      projectId: team.projectId, name: 'Personal Assistant', role: 'assistant', agentKind: 'personal_assistant',
      systemManaged: true, surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
    const home = await f.prisma.channel.create({ data: { organizationId: f.organizationId, teamId: team.id,
      projectId: team.projectId, label: 'Personal Assistant', type: 'dm', visibility: 'private',
      systemChannelType: 'personal_assistant', dmKey: personalAssistantHomeKey({ organizationId: f.organizationId,
        teamId: team.id, userId: owner.id }), members: { create: { userId: owner.id } },
      agentBindings: { create: { agentId: agent.id } } } })
    try {
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { personalOwnerSub: ownerSubject, startedAt: new Date(Date.now() - 10000) } })
      const sid = 'SM' + randomUUID().replaceAll('-', '')
      const receiptId = await captureSmsReceipt(f.prisma, { kind: 'inbound', accountSid: f.number.accountSid,
        allocationId: allocation.id, readInboundCreation: async () => new Date(Date.now() - 5000), fields: {
          AccountSid: f.number.accountSid, MessageSid: sid, From: 'Apple', To: f.number.number,
          Body: 'Private synthetic message', NumMedia: '0', nessieRecovered: 'true',
        } })
      await Promise.all([1, 2].map(() => processSmsReceipt(f.prisma, { receiptId, recoverInbox: true })))
      const messages = await f.prisma.message.findMany({ where: { clientMessageId: `sms-inbox:${receiptId}` },
        include: { thread: true } })
      assert.equal(messages.length, 1)
      assert.equal(messages[0]!.thread.channelId, home.id)
      assert.equal(messages[0]!.userId, null)
      assert.equal(messages[0]!.agentId, null)
      assert.equal(messages[0]!.role, 'user', 'Provider data must never become a system instruction')
      assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: sid } }), 0)
      assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `personal-sms:${receiptId}` } }), 0)
      await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { personalOwnerSub: null } })
      await processSmsReceipt(f.prisma, { receiptId, recoverInbox: true })
      assert.equal(await f.prisma.commsMessage.count({ where: { providerMessageId: sid } }), 0,
        'Removing the personal owner cannot publish private history into Clients')
    } finally {
      await f.prisma.channel.delete({ where: { id: home.id } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
      await f.prisma.user.delete({ where: { id: owner.id } })
    }
  }))
