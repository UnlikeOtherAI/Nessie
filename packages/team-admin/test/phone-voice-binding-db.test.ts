import assert from 'node:assert/strict'
import test from 'node:test'

import { randomUUID } from 'node:crypto'
import { pauseSmsNumber } from '../src/sms-number-lifecycle.js'
import { configureSmsNumberRouting } from '../src/sms-number-routing.js'
import { admitIncomingPhoneCall } from '../src/phone-call-incoming.js'
import { listPhoneVoiceAgentCandidates, setPhoneVoiceAgent } from '../src/phone-voice-binding.js'
import { setPhoneNumberOwner } from '../src/phone-number-owner.js'
import { SmsDomainError } from '../src/sms-domain.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { withSmsNumber } from './sms-domain-support.js'

if (!process.env.DATABASE_URL) throw new Error('Voice binding tests require DATABASE_URL')

for (const smsCapable of [true, false]) test(`explicit voice binding and consent with SMS capability ${smsCapable}`, async () =>
  withSmsNumber(async (f) => {
    const teamId = f.teams[0]!.id
    const agent = await f.prisma.agent.create({ data: {
      name: 'Telephone agent', organizationId: f.organizationId, teamId, visibility: 'team',
    } })
    const channel = await f.prisma.channel.create({ data: {
      label: 'Telephone test', slug: 'telephone-test', organizationId: f.organizationId, teamId,
      projectId: f.teams[0]!.projectId, visibility: 'public',
    } })
    await f.prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    if (!smsCapable) await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: {
      smsCapable: false, routingReady: false, registrationReady: false, serviceSid: null,
    } })
    let dialingEnabled = false
    let permissionWrites = 0
    const provider = { ...f.deps.provider, fetchImpl: async (url: string | URL | Request,
      init?: RequestInit) => {
      const path = String(url)
      if (path.includes('/IncomingPhoneNumbers/')) return new Response(JSON.stringify({
        sid: f.number.providerSid, account_sid: f.number.accountSid,
        phone_number: f.number.number, capabilities: { sms: smsCapable, voice: true },
      }))
      if (path.endsWith('/DialingPermissions/Countries/GB')) return new Response(JSON.stringify({
        iso_code: 'GB', low_risk_numbers_enabled: dialingEnabled,
        high_risk_special_numbers_enabled: false, high_risk_tollfraud_numbers_enabled: false,
      }))
      assert.ok(path.endsWith('/DialingPermissions/BulkCountryUpdates'))
      assert.equal(init?.method, 'POST')
      assert.deepEqual(JSON.parse(new URLSearchParams(String(init?.body)).get('UpdateRequest')!),
        [{ iso_code: 'GB', low_risk_numbers_enabled: 'true',
          high_risk_special_numbers_enabled: 'false', high_risk_tollfraud_numbers_enabled: 'false' }])
      permissionWrites += 1
      dialingEnabled = true
      return new Response(JSON.stringify({ update_count: 1 }), { status: 201 })
    } }
    const deps = { ...f.deps, provider, noBundleRequired: async () => true }
    const revision = async () => (await f.prisma.smsNumber.findUniqueOrThrow({
      where: { id: f.number.id }, select: { revision: true },
    })).revision
    const choose = async (agentId: string | null, allowed: boolean) => setPhoneVoiceAgent(
      deps, f.actor, { numberId: f.number.id, teamId, revision: await revision(),
        agentId, allowed, authorizeTeamManagement: async () => true })
    try {
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
        teamId, name: 'Telephone', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: {
        numberId: f.number.id, endedAt: null,
      } })
      await assert.rejects(choose(null, true), (error: unknown) =>
        error instanceof SmsDomainError && error.code === 'VOICE_DESTINATION_REQUIRED')
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } }))
        .voiceAllowed, false)
      assert.equal((await f.prisma.smsAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).voiceBindingAgentId, null)
      assert.equal(permissionWrites, 1)
      await choose(agent.id, true)
      assert.equal((await f.prisma.smsAllocation.findUniqueOrThrow({
        where: { id: allocation.id },
      })).voiceBindingAgentId, agent.id)
      assert.equal(permissionWrites, 1)
      if (!smsCapable) {
        const candidates = await listPhoneVoiceAgentCandidates(f.prisma, { organizationId: f.organizationId,
          teamId, userId: f.actor.userId })
        assert.ok(candidates.agents.some(item => item.agentId === agent.id))
        await assert.rejects(configureSmsNumberRouting(deps, f.actor, { numberId: f.number.id,
          revision: await revision(), idempotencyKey: randomUUID() }), { code: 'NUMBER_UNAVAILABLE' })
        const boundRevision = await revision()
        await choose(agent.id, true)
        assert.equal(await revision(), boundRevision)
        const incoming = () => admitIncomingPhoneCall(f.prisma, { accountSid: f.number.accountSid,
          fields: { AccountSid: f.number.accountSid, CallSid: 'CA' + randomUUID().replaceAll('-', ''),
            To: f.number.number, From: '+447700900456' } })
        const pause = (paused: boolean, revision: number) => pauseSmsNumber(deps, f.actor, {
          numberId: f.number.id, paused, revision })
        assert.equal((await pause(true, await revision())).status, 'paused')
        assert.equal(await incoming(), null)
        const resumed = await pause(false, await revision())
        assert.equal(resumed.status, 'active')
        assert.equal(resumed.routingReady, false)
        assert.equal(resumed.registrationReady, false)
        assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: allocation.endpointId } })).status,
          'disconnected')
        const call = await incoming()
        assert.equal(call?.teamId, teamId)
        assert.equal(call?.agentId, agent.id)
        await f.prisma.phoneCall.delete({ where: { id: call!.id } })
      }
      await choose(null, false)
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } }))
        .voiceAllowed, false)
      assert.equal((await f.prisma.smsAllocation.findUniqueOrThrow({ where: { id: allocation.id } })).voiceBindingAgentId, null)
      await setPhoneNumberOwner(deps, f.actor, { numberId: f.number.id, teamId,
        revision: await revision(), ownerSubject: 'owner-uoa-subject',
        authorizeTeamManagement: async () => true, authorizeOwner: async () => true })
      await choose(null, true)
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } }))
        .voiceAllowed, true)
      await assert.rejects(setPhoneVoiceAgent(deps, f.actor, { numberId: f.number.id,
        teamId, revision: await revision(), agentId: agent.id, allowed: false,
        authorizeTeamManagement: async () => true }),
      (error: unknown) => error instanceof SmsDomainError
        && error.code === 'INVALID_VOICE_DESTINATION')
    } finally {
      await f.prisma.smsAllocation.updateMany({ where: { voiceBindingAgentId: agent.id }, data: { voiceBindingAgentId: null, voiceBinding: undefined } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
      await f.prisma.channel.delete({ where: { id: channel.id } })
    }
  }))

test('a personal number cannot be claimed by another person until an admin removes its owner', async () =>
  withSmsNumber(async (f) => {
    const teamId = f.teams[0]!.id
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId, name: 'Personal line', description: '' })
    const revision = async () => (await f.prisma.smsNumber.findUniqueOrThrow({
      where: { id: f.number.id }, select: { revision: true },
    })).revision
    const setOwner = async (ownerSubject: string | null) => setPhoneNumberOwner(f.deps, f.actor, {
      numberId: f.number.id, teamId, revision: await revision(), ownerSubject,
      authorizeTeamManagement: async () => true, authorizeOwner: async () => true,
    })
    await setOwner('owner-a')
    await assert.rejects(setOwner('owner-b'), (error: unknown) =>
      error instanceof SmsDomainError && error.code === 'PERSONAL_NUMBER_CLAIMED')
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: {
      numberId: f.number.id, endedAt: null,
    } })
    assert.equal(allocation.personalOwnerSub, 'owner-a')
    await setOwner(null)
    await setOwner('owner-b')
    assert.equal((await f.prisma.smsAllocation.findUniqueOrThrow({ where: {
      id: allocation.id,
    } })).personalOwnerSub, 'owner-b')
  }))
