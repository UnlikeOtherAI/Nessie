import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { personalAssistantHomeKey } from '@nessie/schemas'
import { personalSmsOwnerAt } from '@nessie/team-admin'
import { listClientsSmsNumbers, readClientsPersonalSms } from '../src/services/comms/clients-sms.js'
import { shareSmsNumber } from '../src/services/comms/share-sms.js'
import { loadCommsConversationAccess } from '../src/services/comms/access.js'
import { actor, commsRouteDeps, withFixture } from './comms-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('only the SMS owner can share verified outside exchanges, with funded team replies and private voice ownership', () =>
  withFixture(async f => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = f
    const ownerSub = randomUUID()
    await prisma.user.update({ where: { id: memberId }, data: { uoaSub: ownerSub } })
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId: memberId } }, data: { role: 'member' } })
    const owner = actor(organizationId, memberId)
    owner.actor.roles = ['member']
    const teammate = actor(organizationId, outsiderId)
    const deps = commsRouteDeps(f, memberId)
    const business = await prisma.smsBusiness.create({ data: { organizationId, details: {} } })
    const application = await prisma.smsApplication.create({ data: { businessId: business.id, country: 'GB', requirements: {}, fields: {}, issues: [] } })
    const accountSid = 'AC' + randomUUID().replaceAll('-', '')
    const number = await prisma.smsNumber.create({ data: { organizationId, businessId: business.id,
      applicationId: application.id, accountSid,
      providerSid: 'PN' + randomUUID().replaceAll('-', ''), number: '+447700900123', name: 'FullSend SMS', country: 'GB',
      status: 'active', routingReady: true, registrationReady: true } })
    const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, provider: 'sms', externalAccountId: randomUUID(),
      address: number.number, label: number.name, status: 'active' } })
    const allocation = await prisma.smsAllocation.create({ data: { numberId: number.id, endpointId: endpoint.id,
      personalOwnerSub: ownerSub } })
    try {
      const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
      const pa = await prisma.agent.create({ data: { organizationId, teamId, projectId: team.projectId, name: 'Personal Assistant',
        role: 'assistant', agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
      const home = await prisma.channel.create({ data: { organizationId, teamId, projectId: team.projectId, label: 'Private SMS',
        type: 'dm', visibility: 'private', systemChannelType: 'personal_assistant', dmKey: personalAssistantHomeKey({ organizationId, teamId, userId: memberId }),
        members: { create: { userId: memberId } }, agentBindings: { create: { agentId: pa.id } } } })
      for (const content of ['Customer inquiry', 'Personal request', 'Private booking', 'Withheld history']) {
        const sender = content === 'Personal request' ? ownerSub : randomUUID()
        const scope = sender === ownerSub ? 'personal_owner' : 'personal_guest'
        const thread = await prisma.thread.create({ data: { channelId: home.id, agentId: pa.id, title: content,
          metadata: { personalSmsAllocationId: allocation.id, personalSmsScope: scope,
            personalSmsSenderSubject: sender } } })
        const at = new Date(Date.now() - 3_600_000)
        const receipt = await prisma.smsReceipt.create({ data: { kind: 'inbound', accountSid, messageSid: 'SM' + randomUUID().replaceAll('-', ''),
          allocationId: allocation.id, personalOwnerSub: ownerSub, senderAdmissionStatus: 'admitted', senderAccessScope: scope, senderSubject: sender,
          senderTokenVersion: 1, fields: { From: '+447700900456', To: number.number, Body: content, nessieOccurredAt: at.toISOString(),
            ...(content === 'Withheld history' ? { nessieRecovered: 'true' } : {}) } } })
        await prisma.message.createMany({ data: [
          { threadId: thread.id, role: 'user', content, clientMessageId: 'personal-sms:' + receipt.id + ':inbound' },
          { threadId: thread.id, role: 'user', content: 'Private web note', clientMessageId: randomUUID() }] })
        if (content === 'Private booking') await prisma.smsOperation.create({ data: { organizationId, numberId: number.id,
          kind: 'personal_booking', key: randomUUID(), state: 'claimed', input: { receiptId: receipt.id } } })
      }
      assert.equal((await listClientsSmsNumbers(deps, owner, 'personal')).length, 1)
      assert.deepEqual(await listClientsSmsNumbers(deps, teammate, 'personal'), [])
      await assert.rejects(readClientsPersonalSms(deps, teammate, endpoint.id))
      assert.equal((await readClientsPersonalSms(deps, owner, endpoint.id)).items.length, 4)
      const choice = { id: allocation.id, address: number.number, revision: number.revision, teamId }
      await assert.rejects(shareSmsNumber(deps, owner, choice, null), { code: 'TEAM_SMS_FUNDING_REQUIRED' })
      const agent = await prisma.agent.create({ data: { organizationId, teamId, projectId: team.projectId,
        name: 'Team responder', role: 'assistant', agentKind: 'shared', visibility: 'team' } })
      const delegate = await prisma.commsEndpointAgentAccess.create({ data: { organizationId, endpointId: endpoint.id,
        mode: 'auto', agentId: agent.id, grantedByUserId: memberId } })
      const resourceId = randomUUID(), grantId = randomUUID()
      await prisma.smsOperation.create({ data: { organizationId, numberId: number.id, key: randomUUID(), kind: 'prepaid', state: 'active',
        input: { allocationId: allocation.id, resourceId, grantId, delegateId: delegate.id,
          delegateRevision: delegate.updatedAt.toISOString() } } })
      const binding = { number_id: resourceId, allocation_id: allocation.id, state: 'active' as const }
      const billing = { readGrant: async () => ({ ...binding, id: grantId, delegate_id: delegate.id,
        max_segments: 10 }),
        standingStatus: async () => ({ ...binding, id: randomUUID(), reserved_credits: '10' }) }
      await assert.rejects(shareSmsNumber(deps, teammate, choice, billing))
      const shared = await shareSmsNumber(deps, owner, choice, billing)
      assert.equal(shared.endpointId, endpoint.id)
      const texts = await prisma.commsMessage.findMany({ where: { stream: { endpointId: endpoint.id } } })
      assert.deepEqual(texts.map(message => message.body), ['Customer inquiry'])
      assert.ok((await loadCommsConversationAccess(prisma, teammate, texts[0]!.conversationId))?.permissions.canReply)
      const after = await prisma.smsAllocation.findUniqueOrThrow({ where: { id: allocation.id } })
      assert.equal(after.personalOwnerSub, ownerSub)
      assert.equal(personalSmsOwnerAt(after, new Date(after.messagingSharedAt!.getTime() - 1000)), ownerSub)
      assert.equal(personalSmsOwnerAt(after, after.messagingSharedAt!), null)
    } finally {
      await prisma.smsOperation.deleteMany({ where: { numberId: number.id } })
      await prisma.smsReceipt.deleteMany({ where: { allocationId: allocation.id } })
      await prisma.smsAllocation.delete({ where: { id: allocation.id } })
      await prisma.smsNumber.delete({ where: { id: number.id } })
      await prisma.smsApplication.delete({ where: { id: application.id } })
      await prisma.smsBusiness.delete({ where: { id: business.id } })
    }
  }))
