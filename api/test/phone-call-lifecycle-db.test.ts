import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { RunExecuteJobPayloadSchema, parseUserId } from '@nessie/schemas'
import { revalidateUnattendedTriggerRunAdmission } from '../../worker/src/run/execute/scheduled-trigger-admission.js'
import { admitSponsoredChild } from '../../worker/test-harness/nested-sponsored-start.js'
import { allocateSmsNumber } from '../../packages/team-admin/src/sms-number-allocation.js'
import { withSmsNumber } from '../../packages/team-admin/test/sms-domain-support.js'
import { recordPhoneAssistantText, phoneCallListWhere } from '../src/services/voice/telephony/phone-call-transcript.js'
import { readPhoneCallUsage } from '../src/services/voice/telephony/phone-call-usage.js'
import { admitIncomingPhoneCall } from '../../packages/team-admin/src/phone-call-incoming.js'
import { requestPersonalGuestBooking } from '../../packages/team-admin/src/personal-guest-booking.js'
import { personalSmsOwnerHome } from '../../packages/team-admin/src/personal-sms-scope.js'
import { captureSmsReceipt } from '../../packages/team-admin/src/sms-receipt-intake.js'
import { verifySmsWebhook } from '../../packages/team-admin/src/sms-provider-webhook.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { phoneBillingGrant } from '../src/services/voice/telephony/phone-paid-admission.js'
import { recordPhoneCallStatus } from '../src/services/voice/telephony/phone-call-status.js'

if (!process.env.DATABASE_URL) throw new Error('Telephone lifecycle tests require DATABASE_URL')

test('signed guest SMS and voice intake each create one private owner booking review', async () =>
  withSmsNumber(async f => {
    const { prisma, number, organizationId } = f
    const teamId = f.teams[0]!.id
    await allocateSmsNumber(f.deps, f.actor, { numberId: number.id, revision: 0,
      teamId, name: 'Guest booking', description: '' })
    const ownerSubject = randomUUID()
    const guestSubject = randomUUID()
    const owner = await prisma.user.create({ data: { uoaSub: ownerSubject } })
    const orgSubject = randomUUID()
    const teamSubject = randomUUID()
    const allocation = await prisma.smsAllocation.findFirstOrThrow({ where: { numberId: number.id, endedAt: null } })
    try {
      await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId: orgSubject } })
      await prisma.team.update({ where: { id: teamId },
        data: { externalOrgId: orgSubject, externalTeamId: teamSubject } })
      await prisma.productAccountLink.create({ data: { organizationId, userId: owner.id, productSlug: 'nessie',
        status: 'linked', uoaSub: ownerSubject, uoaTokenVersion: 1 } })
      await prisma.smsAllocation.update({ where: { id: allocation.id }, data: { personalOwnerSub: ownerSubject } })
      // The synthetic provider is ready to receive SMS and calls.
      await prisma.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'active' } })
      await prisma.smsNumber.update({ where: { id: number.id }, data: {
        status: 'active', routingReady: true, voiceAllowed: true, voiceCapable: true,
      } })
      const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId, teamId, userId: owner.id })
      const specialist = await prisma.agent.create({ data: { organizationId, teamId, name: 'Guest responder' } })
      const resolvedHome = await personalSmsOwnerHome(prisma, { organizationId, teamId, ownerSubject })
      assert.equal(resolvedHome?.id, home.channelId)
      assert.equal(resolvedHome?.agentId, home.agentId)
      assert.equal(await personalSmsOwnerHome(prisma, { organizationId, teamId: f.teams[1]!.id, ownerSubject }), null)
      assert.ok(resolvedHome)
      const delegate = await prisma.commsEndpointAgentAccess.create({ data: { organizationId,
        endpointId: allocation.endpointId, agentId: specialist.id, grantedByUserId: owner.id, mode: 'auto' } })
      const voiceBinding = { id: randomUUID(), agentId: specialist.id, revision: 0, inboundEnabled: true,
        outboundEnabled: false, transferNumber: null, providerVerifiedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      await prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { voiceBindingAgentId: specialist.id, voiceBinding } })
      const from = '+447700900456'
      const sign = (publicUrl: string, fields: Record<string, string>) => {
        const authToken = f.deps.provider.config.webhookAuthToken
        const material = Object.keys(fields).sort().reduce((value, key) => value + key + fields[key], publicUrl)
        const signature = createHmac('sha1', authToken).update(material).digest('base64')
        assert.ok(verifySmsWebhook({ publicUrl, fields, authToken, signature }))
        assert.equal(verifySmsWebhook({ publicUrl: publicUrl + '?tampered=1', fields, authToken, signature }), false)
      }
      const capture = async () => {
        const fields = { AccountSid: number.accountSid, MessageSid: 'SM' + randomUUID().replaceAll('-', ''),
          From: from, To: number.number, Body: 'Book an appointment', NumMedia: '0' }
        sign(f.deps.publicInboundUrl + '?allocation=' + allocation.id, fields)
        return captureSmsReceipt(prisma, { kind: 'inbound', fields, accountSid: number.accountSid,
          allocationId: allocation.id, readInboundCreation: async () => new Date(),
          senderAdmission: { status: 'admitted', teamId, ownerSubject, subject: guestSubject,
            accessScope: 'personal_guest', tokenVersion: 1 } })
      }
      const receiptId = await capture()
      const fields = { AccountSid: number.accountSid, CallSid: 'CA' + randomUUID().replaceAll('-', ''),
        From: from, To: number.number }
      sign('https://api.example.test/api/voice/telephone/incoming', fields)
      const call = await admitIncomingPhoneCall(prisma, { accountSid: number.accountSid, fields })
      assert.ok(call)
      // Model the synthetic caller assurance and reserved transport at the booking tool boundary.
      await prisma.phoneCall.update({ where: { id: call.id }, data: {
        callerSubject: guestSubject, callerTokenVersion: 1, callerAccessScope: 'personal_guest',
        callerProofExpiresAt: new Date(Date.now() + 60_000), billingState: 'reserved',
      } })
      const booking = { title: 'Appointment', start: new Date(Date.now() + 3_600_000).toISOString(),
        end: new Date(Date.now() + 7_200_000).toISOString() }
      const input = { organizationId, teamId, allocationId: allocation.id, numberId: number.id,
        ownerUserId: owner.id, agentId: home.agentId, responderId: specialist.id, grantorUserId: owner.id,
        channelId: resolvedHome.id, projectId: resolvedHome.projectId, booking, authorize: async () => true }
      const sms = { kind: 'sms' as const, receiptId, delegateRevision: delegate.updatedAt.toISOString() }
      const voice = { kind: 'voice' as const, callId: call.id, toolCallId: randomUUID(), callerSubject: guestSubject,
        callerTokenVersion: 1, ownerSubject, bindingRevision: voiceBinding.revision }
      await assert.rejects(requestPersonalGuestBooking(prisma, { ...input, origin: sms, responderId: home.agentId }),
        { code: 'GUEST_BOOKING_BINDING_CHANGED' })
      for (const origin of [sms, voice]) {
        const [review, replay] = await Promise.all([
          requestPersonalGuestBooking(prisma, { ...input, origin }),
          requestPersonalGuestBooking(prisma, { ...input, origin }),
        ])
        assert.equal(review.status, 'awaiting_owner')
        assert.deepEqual(replay, review)
        const operation = await prisma.smsOperation.findUniqueOrThrow({
          where: { organizationId_key: { organizationId, key: review.requestId } },
        })
        assert.equal(operation.state, 'claimed')
        assert.equal(operation.kind, origin.kind === 'sms' ? 'personal_booking' : 'personal_voice_booking')
        const saved = operation.input as { runId: string; threadId: string; booking: unknown }
        assert.deepEqual(saved.booking, booking)
        const run = await prisma.run.findUniqueOrThrow({ where: { id: saved.runId }, include: {
          trigger: { include: { deliveries: true } },
          thread: { include: { channel: { include: { members: true } } } },
        } })
        assert.equal(run.agentId, home.agentId)
        assert.equal(run.threadId, saved.threadId)
        assert.equal(run.thread.startedByUserId, owner.id)
        assert.equal(run.thread.channel.id, home.channelId)
        assert.equal(run.thread.channel.visibility, 'private')
        assert.deepEqual(run.thread.channel.members.map(member => member.userId), [owner.id])
        assert.ok(await findThreadForUser(prisma, run.threadId, owner.id, organizationId, teamId))
        assert.equal(await findThreadForUser(prisma, run.threadId, guestSubject, organizationId, teamId), null)
        assert.equal(await findThreadForUser(prisma, run.threadId, owner.id, organizationId, f.teams[1]!.id), null)
        assert.equal(run.trigger?.guestBookingAllocationId, allocation.id)
        assert.equal(run.trigger?.guestBookingKind, origin.kind)
        assert.deepEqual(run.trigger?.deliveries.map(delivery => [delivery.id, delivery.status]),
          [[run.triggerDeliveryId, 'delivered']])
        assert.equal(run.triggerDeliveryId, review.requestId)
        const delivery = run.trigger!.deliveries[0]!
        const source = delivery.payload as Record<string, unknown>
        assert.equal(delivery.source, origin.kind === 'sms' ? 'personal_sms.booking_request' : 'personal_voice.booking_request')
        assert.deepEqual([source.actorId, source.uoaSubject, source.organizationId, source.teamId, source.responderId],
          [owner.id, ownerSubject, organizationId, teamId, specialist.id])
        assert.equal(source[origin.kind === 'sms' ? 'receiptId' : 'callId'],
          origin.kind === 'sms' ? origin.receiptId : origin.callId)
        const child = await admitSponsoredChild(prisma, run, {
          organizationId, teamId, root: delivery.id, subject: ownerSubject,
        })
        assert.equal(await prisma.toolCall.count({ where: { runId: run.id } }), 0)
        assert.equal(await prisma.approvalRequest.count({ where: { runId: run.id } }), 0)
        const job = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
        const { actorContext } = RunExecuteJobPayloadSchema.parse(job.payload)
        assert.equal(actorContext.actionContext.effectiveUserId, owner.id)
        assert.equal(await revalidateUnattendedTriggerRunAdmission(prisma,
          { run, channel: run.thread.channel, agent: { id: home.agentId } },
          { ...actorContext, actionContext: {
            ...actorContext.actionContext, effectiveUserId: parseUserId(guestSubject),
          } },
        ), 'cancelled', 'the transport caller cannot substitute for the review owner')
        await prisma.agentTrigger.update({ where: { id: delivery.triggerId }, data: { enabled: false } })
        await child.denied(/authorize it again/)
      }
      await prisma.commsEndpointAgentAccess.delete({ where: { id: delegate.id } })
      const newReceipt = { ...sms, receiptId: await capture() }
      await assert.rejects(requestPersonalGuestBooking(prisma, { ...input, origin: newReceipt }),
        { code: 'GUEST_BOOKING_BINDING_CHANGED' })
      await prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { voiceBinding: { ...voiceBinding, inboundEnabled: false } } })
      const newVoiceRequest = { ...voice, toolCallId: randomUUID() }
      await assert.rejects(requestPersonalGuestBooking(prisma, { ...input, origin: newVoiceRequest }),
        { code: 'GUEST_BOOKING_BINDING_CHANGED' })
      assert.equal(await prisma.smsOperation.count({ where: { organizationId,
        kind: { in: ['personal_booking', 'personal_voice_booking'] } } }), 2)
      assert.equal(await prisma.run.count({ where: { trigger: { guestBookingAllocationId: allocation.id } } }), 2)
    } finally {
      const runs = await prisma.run.findMany({
        where: { thread: { channel: { organizationId } } }, select: { id: true },
      })
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: runs.map(run => `run:${run.id}`) } } })
      await prisma.phoneCall.deleteMany({ where: { organizationId } })
      await prisma.smsAllocation.update({ where: { id: allocation.id }, data: { voiceBindingAgentId: null, voiceBinding: undefined } })
      await prisma.productAccountLink.deleteMany({ where: { organizationId, userId: owner.id } })
      await prisma.channelMember.deleteMany({ where: { channel: { organizationId }, userId: owner.id } })
      await prisma.user.delete({ where: { id: owner.id } })
    }
  }))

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
      const eventsList = ((await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })).events ?? []) as Array<{ sequenceNumber: number; durationSeconds: number | null }>
      assert.equal(eventsList.find((e) => e.sequenceNumber === 1)?.durationSeconds, 61)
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
      const callRow = await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
      assert.equal(Array.isArray(callRow.transcriptItems) ? callRow.transcriptItems.length : 0, 1)
      await assert.rejects(recordPhoneAssistantText(f.prisma, call.id,
        { itemId: 'provider-item', contentIndex: 0, text: 'Conflicting answer' }))
      const transferId = randomUUID()
      const now = new Date()
      const transferPayload = {
        id: transferId, callId: call.id, requestedBySubject: 'test-owner', fromNumber: f.number.number,
        toNumber: '+447700900456', state: 'completed', providerCallSid: null, providerStatus: null,
        lastProviderSequence: -1, reservationId: null, deadline: new Date(Date.now() + 60_000).toISOString(),
        maxDurationSeconds: 60, connectedAt: null, endedAt: null, durationSeconds: 1,
        billingState: 'settled', consumedCredits: '0.250000', fingerprint: 'test-fingerprint',
        lastError: null, createdAt: now.toISOString(), updatedAt: now.toISOString(),
      }
      const requests = await Promise.all(Array.from({ length: 2 }, () => f.prisma.phoneCall.updateMany({
        where: { id: call.id, transferId: null },
        data: {
          transferId,
          transferBillingState: 'settled',
          transferUpdatedAt: now,
          transfer: transferPayload,
        },
      })))
      assert.equal(requests.reduce((sum, r) => sum + r.count, 0), 1)
      const withTransfer = await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id }, select: { transferId: true } })
      assert.equal(withTransfer.transferId, transferId)
      const usage = await readPhoneCallUsage(f.prisma, { organizationId: f.organizationId, teamId,
        month: new Date().toISOString().slice(0, 7) })
      assert.deepEqual(usage.people.find(row => row.subject === 'test-owner'), {
        subject: 'test-owner', calls: 1, connectedSeconds: 61, billedMinutes: 3,
        phoneCredits: '1.5', unsettledCalls: 0,
      })
      assert.equal(usage.people.find(row => row.subject === 'teammate')?.unsettledCalls, 1)
    } finally {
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
      const binding = { id: randomUUID(), agentId: agent.id, revision: 0, inboundEnabled: true,
        outboundEnabled: false, transferNumber: null, providerVerifiedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { voiceBindingAgentId: agent.id, voiceBinding: binding } })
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
      await f.prisma.smsAllocation.update({ where: { id: allocation.id }, data: { voiceBindingAgentId: null, voiceBinding: undefined } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
    }
  }))
