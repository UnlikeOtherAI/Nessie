import assert from 'node:assert/strict'
import test from 'node:test'

import { setPhoneVoiceAgent } from '../src/phone-voice-binding.js'
import { SmsDomainError } from '../src/sms-domain.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { withSmsNumber } from './sms-domain-support.js'

if (!process.env.DATABASE_URL) throw new Error('Voice binding tests require DATABASE_URL')

test('the selected call destination controls permission and binding in one revision', async () =>
  withSmsNumber(async (f) => {
    const teamId = f.teams[0]!.id
    const agent = await f.prisma.agent.create({ data: {
      name: 'Telephone agent', organizationId: f.organizationId, teamId, visibility: 'team',
    } })
    let dialingEnabled = false
    let permissionWrites = 0
    const provider = { ...f.deps.provider, fetchImpl: async (url: string | URL | Request,
      init?: RequestInit) => {
      const path = String(url)
      if (path.includes('/IncomingPhoneNumbers/')) return new Response(JSON.stringify({
        sid: f.number.providerSid, account_sid: f.number.accountSid,
        phone_number: f.number.number, capabilities: { sms: true, voice: true },
      }))
      if (path.endsWith('/DialingPermissions/Countries/GB')) return new Response(JSON.stringify({
        iso_code: 'GB', low_risk_numbers_enabled: dialingEnabled,
        high_risk_special_numbers_enabled: false, high_risk_tollfraud_numbers_enabled: false,
      }))
      assert.ok(path.endsWith('/DialingPermissions/BulkCountryUpdates'))
      assert.equal(init?.method, 'POST')
      assert.deepEqual(JSON.parse(new URLSearchParams(String(init?.body)).get('UpdateRequest')!),
        [{ iso_code: 'GB', low_risk_numbers_enabled: true }])
      permissionWrites += 1
      dialingEnabled = true
      return new Response(JSON.stringify({ update_count: 1 }), { status: 201 })
    } }
    const deps = { ...f.deps, provider }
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
      await choose(null, true)
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } }))
        .voiceAllowed, true)
      assert.equal(await f.prisma.phoneVoiceBinding.count({ where: { allocationId: allocation.id } }), 0)
      assert.equal(permissionWrites, 1)
      await choose(agent.id, true)
      assert.equal((await f.prisma.phoneVoiceBinding.findUniqueOrThrow({
        where: { allocationId: allocation.id },
      })).agentId, agent.id)
      assert.equal(permissionWrites, 1)
      await choose(null, false)
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } }))
        .voiceAllowed, false)
      assert.equal(await f.prisma.phoneVoiceBinding.count({ where: { allocationId: allocation.id } }), 0)
      await assert.rejects(setPhoneVoiceAgent(deps, f.actor, { numberId: f.number.id,
        teamId, revision: await revision(), agentId: agent.id, allowed: false,
        authorizeTeamManagement: async () => true }),
      (error: unknown) => error instanceof SmsDomainError
        && error.code === 'INVALID_VOICE_DESTINATION')
    } finally {
      await f.prisma.phoneVoiceBinding.deleteMany({ where: { agentId: agent.id } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
    }
  }))
