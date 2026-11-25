import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { allocateSmsNumber } from '../../packages/team-admin/src/sms-number-allocation.js'
import { withSmsNumber } from '../../packages/team-admin/test/sms-domain-support.js'
import { recordPhoneAssistantText, phoneCallListWhere } from '../src/services/voice/telephony/phone-call-transcript.js'
import { readPhoneCallUsage } from '../src/services/voice/telephony/phone-call-usage.js'
import { admitIncomingPhoneCall } from '../../packages/team-admin/src/phone-call-incoming.js'
import { phoneBillingGrant } from '../src/services/voice/telephony/phone-paid-admission.js'
import { recordPhoneCallStatus } from '../src/services/voice/telephony/phone-call-status.js'

if (!process.env.DATABASE_URL) throw new Error('Telephone lifecycle tests require DATABASE_URL')

test('concurrent transcript replay is one immutable row and a parent admits one transfer', async () =>
  withSmsNumber(async f => {
    const teamId = f.teams[0]!.id
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId, name: 'Telephone lifecycle', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
      where: { numberId: f.number.id, endedAt: null },
    })
    const call = await f.prisma.phoneCall.create({ data: { organizationId: f.organizationId, teamId,
      allocationId: allocation.id, bindingRevision: 0, accountSid: f.number.accountSid,
      direction: 'outbound', fromNumber: f.number.number, toNumber: '+447700900456',
      initiatedBySubject: 'test-owner', billingState: 'settled',
      consumedCredits: '1.250000' } })
    const historicalPrivate = await f.prisma.phoneCall.create({ data: { organizationId: f.organizationId, teamId,
      allocationId: allocation.id, bindingRevision: 0, accountSid: f.number.accountSid,
      direction: 'inbound', fromNumber: '+447700900789', toNumber: f.number.number,
      callerSubject: 'previous-owner', callerAccessScope: 'personal_owner' } })
    const shared = await f.prisma.phoneCall.create({ data: { organizationId: f.organizationId, teamId,
      allocationId: allocation.id, bindingRevision: 0, accountSid: f.number.accountSid,
      direction: 'inbound', fromNumber: '+447700900987', toNumber: f.number.number,
      callerSubject: 'teammate', callerAccessScope: 'team_member' } })
    try {
      const fields = { AccountSid: f.number.accountSid, CallSid: `CA${randomUUID().replaceAll('-', '')}`,
        From: f.number.number, To: '+447700900456', CallStatus: 'completed', SequenceNumber: '1' }
      assert.equal(await recordPhoneCallStatus(f.prisma, { callId: call.id,
        accountSid: f.number.accountSid, fields }), 'recorded')
      assert.equal(await recordPhoneCallStatus(f.prisma, { callId: call.id,
        accountSid: f.number.accountSid, fields: { ...fields, CallDuration: '61' } }), 'recorded')
      assert.equal((await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })).durationSeconds, 61)
      assert.equal((await f.prisma.phoneCallEvent.findUniqueOrThrow({ where: { callId_sequenceNumber: {
        callId: call.id, sequenceNumber: 1,
      } } })).durationSeconds, 61)
      // Reassignment cannot relabel the historical personal call as shared.
      await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { personalOwnerSub: 'previous-owner' } })
      await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { personalOwnerSub: null } })
      const visible = await f.prisma.phoneCall.findMany({ where: phoneCallListWhere({
        organizationId: f.organizationId, teamId, subject: 'other-manager', canManageTeam: true,
      }), select: { id: true } })
      assert.deepEqual(visible.map(row => row.id), [shared.id])
      const own = await f.prisma.phoneCall.findMany({ where: phoneCallListWhere({
        organizationId: f.organizationId, teamId, subject: 'previous-owner', canManageTeam: false,
      }), select: { id: true } })
      assert.deepEqual(own.map(row => row.id), [historicalPrivate.id])
      await Promise.all(Array.from({ length: 5 }, () => recordPhoneAssistantText(f.prisma, call.id,
        { itemId: 'provider-item', contentIndex: 0, text: 'Generated answer' })))
      assert.equal(await f.prisma.phoneCallTranscript.count({ where: { callId: call.id } }), 1)
      await assert.rejects(recordPhoneAssistantText(f.prisma, call.id,
        { itemId: 'provider-item', contentIndex: 0, text: 'Conflicting answer' }))
      const requests = await Promise.allSettled(Array.from({ length: 2 }, () => f.prisma.phoneCallTransfer.create({
        data: { id: randomUUID(), callId: call.id, requestedBySubject: 'test-owner', fromNumber: f.number.number,
          toNumber: '+447700900456', deadline: new Date(Date.now() + 60_000), maxDurationSeconds: 60,
          fingerprint: 'test-fingerprint', durationSeconds: 1, billingState: 'settled',
          consumedCredits: '0.250000' },
      })))
      assert.equal(requests.filter(result => result.status === 'fulfilled').length, 1)
      assert.equal(await f.prisma.phoneCallTransfer.count({ where: { callId: call.id } }), 1)
      const usage = await readPhoneCallUsage(f.prisma, { organizationId: f.organizationId, teamId,
        month: new Date().toISOString().slice(0, 7) })
      assert.deepEqual(usage.people.find(row => row.subject === 'test-owner'), {
        subject: 'test-owner', calls: 1, connectedSeconds: 61, billedMinutes: 3,
        phoneCredits: '1.5', unsettledCalls: 0,
      })
      assert.equal(usage.people.find(row => row.subject === 'teammate')?.unsettledCalls, 1)
    } finally {
      await f.prisma.phoneCallTranscript.deleteMany({ where: { callId: call.id } })
      await f.prisma.phoneCallEvent.deleteMany({ where: { callId: call.id } })
      await f.prisma.phoneCallTransfer.deleteMany({ where: { callId: call.id } })
      await f.prisma.phoneCall.deleteMany({ where: { id: { in: [call.id, historicalPrivate.id, shared.id] } } })
    }
  }))


test('inbound calls on a calls-only allocation require its active agent grant', async () =>
  withSmsNumber(async f => {
    const teamId = f.teams[0]!.id
    await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: {
      smsCapable: false, registrationReady: false, routingReady: false, serviceSid: null,
      voiceAllowed: true, voiceCapable: true,
    } })
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0, teamId,
      name: 'Calls only', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const agent = await f.prisma.agent.create({ data: { organizationId: f.organizationId, teamId, name: 'Call agent' } })
    try {
      const binding = await f.prisma.phoneVoiceBinding.create({ data: { allocationId: allocation.id,
        agentId: agent.id, inboundEnabled: true, providerVerifiedAt: new Date() } })
      const call = await admitIncomingPhoneCall(f.prisma, { accountSid: f.number.accountSid, fields: {
        AccountSid: f.number.accountSid, CallSid: 'CA' + randomUUID().replaceAll('-', ''),
        From: '+447700900456', To: f.number.number,
      } })
      assert.ok(call)
      assert.equal(call.agentId, agent.id)
      await assert.rejects(phoneBillingGrant(f.prisma, call, async () => assert.fail('no scoped grant')),
        /Telephone grant unavailable/)
      const resource = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'acquire' } })
      const grantId = randomUUID()
      await f.prisma.smsOperation.create({ data: { organizationId: f.organizationId, numberId: f.number.id,
        key: randomUUID(), kind: 'voice_grant', state: 'active', input: { allocationId: allocation.id,
          numberId: f.number.id, resourceId: resource.id, agentId: agent.id, revision: 1,
          bindingRevision: binding.revision, ownerSubject: null, direction: 'inbound', destinations: [], grantId } } })
      const result = await phoneBillingGrant(f.prisma, call, async body => {
        assert.deepEqual(body, { product: 'nessie', grant_id: grantId })
        return { id: grantId, state: 'active', purpose: 'agent_call', direction: 'inbound',
          number_id: resource.id, allocation_id: allocation.id, delegate_id: agent.id,
          max_duration_seconds: 240, max_concurrent_calls: 1, destinations: [],
          billing_origin: { organisation_id: f.organizationId, team_id: teamId, subject: 'test-operator',
            token_version: 1, expires_at: new Date(Date.now() + 60000).toISOString() } }
      })
      assert.equal(result.grant.id, grantId)
    } finally {
      await f.prisma.phoneCall.deleteMany({ where: { allocationId: allocation.id } })
      await f.prisma.phoneVoiceBinding.deleteMany({ where: { allocationId: allocation.id } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
    }
  }))
