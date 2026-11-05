import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { CommsSmsRuntime, SmsPrepaidAuthority } from '@nessie/team-admin'
import type { CommsFixture } from './comms-fixture.js'

/** Synthetic provider and prepaid ports around the real SMS claim, readiness, dispatch and receipt path. */
export const createOutboxSmsFixture = async (f: CommsFixture) => {
  const { prisma, organizationId, teamId, memberId } = f
  const sid = (prefix: string) => prefix + randomUUID().replaceAll('-', '')
  const accountSid = sid('AC'), providerSid = sid('PN'), serviceSid = sid('MG')
  const business = await prisma.smsBusiness.create({ data: { organizationId, details: {} } })
  const application = await prisma.smsApplication.create({ data: { businessId: business.id, country: 'GB',
    requirements: {}, fields: {}, issues: [], status: 'approved' } })
  const number = await prisma.smsNumber.create({ data: { organizationId, businessId: business.id,
    applicationId: application.id, accountSid, providerSid, serviceSid, number: '+447700900123',
    country: 'GB', destinations: ['GB'], name: 'Sales texts', status: 'active',
    routingReady: true, registrationReady: true } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId, provider: 'sms',
    address: number.number, externalAccountId: providerSid, label: 'Sales texts', status: 'active' } })
  const allocation = await prisma.smsAllocation.create({ data: { numberId: number.id, endpointId: endpoint.id } })
  await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: memberId,
    grantedByUserId: memberId, role: 'responder' } })
  await prisma.smsOperation.create({ data: { organizationId, actorUserId: memberId, numberId: number.id,
    applicationId: application.id, key: randomUUID(), kind: 'acquire', state: 'succeeded', input: {} } })
  const sent: Array<{ body: string; to: string }> = []
  const reservations: string[] = []
  const prepaid: SmsPrepaidAuthority = {
    reserve: async binding => { assert.equal(binding.teamId, teamId); reservations.push(binding.dispatchId) },
    claim: async binding => ({ dispatch_id: binding.dispatchId, state: 'dispatching',
      dispatch_token: 'synthetic-dispatch-owner', message_sid: null }),
    receipt: async (binding, messageSid) => ({ dispatch_id: binding.dispatchId, state: 'settled',
      dispatch_token: null, message_sid: messageSid }),
    release: async () => undefined,
  }
  const runtime: CommsSmsRuntime = { prisma, quoteAuthority: null, noBundleRequired: async () => true,
    publicInboundUrl: 'https://api.example.test/sms/inbound', publicStatusUrl: 'https://api.example.test/sms/status',
    publicRegulatoryUrl: 'https://api.example.test/sms/regulatory',
    verifySenderReadiness: async () => true, verifyDestinationReadiness: async () => true,
    provider: { config: { accountSid, apiKeySid: sid('SK'), apiKeySecret: 'synthetic-key',
      webhookAuthToken: 'synthetic-token' }, fetchImpl: async (input, init) => {
      const url = new URL(String(input))
      let value: object
      if (url.pathname.endsWith('/Messages.json') && init?.method === 'POST') {
        const fields = new URLSearchParams(String(init.body))
        const to = fields.get('To')!
        sent.push({ body: fields.get('Body')!, to })
        value = { sid: sid('SM'), account_sid: accountSid, from: number.number, to, status: 'sent', error_code: null }
      } else if (url.pathname.includes('/IncomingPhoneNumbers/')) {
        value = { sid: providerSid, account_sid: accountSid, phone_number: number.number,
          sms_method: 'POST', sms_url: `https://api.example.test/sms/inbound?allocation=${allocation.id}` }
      } else if (url.pathname.includes('/PhoneNumbers/')) {
        value = url.pathname.startsWith('/v2/')
          ? { phone_number: decodeURIComponent(url.pathname.split('/').at(-1)!), country_code: 'GB' }
          : { sid: providerSid, account_sid: accountSid, service_sid: serviceSid, phone_number: number.number }
      } else if (url.pathname.endsWith(`/Services/${serviceSid}`)) {
        value = { sid: serviceSid, account_sid: accountSid, friendly_name: 'Sales texts',
          use_inbound_webhook_on_number: true, smart_encoding: number.smartEncoding,
          validity_period: number.validityPeriod }
      } else throw new Error(`Unexpected synthetic SMS provider path: ${url.pathname}`)
      return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })
    } },
  }
  return { endpoint, number, sent, reservations, prepaid, runtime, cleanup: async () => {
    const operations = await prisma.smsOperation.findMany({ where: { numberId: number.id }, select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: operations.map(row => `sms-financial:${row.id}`) } } })
    await prisma.smsReceipt.deleteMany({ where: { allocationId: allocation.id } })
    await prisma.commsConversation.deleteMany({ where: { organizationId } })
    await prisma.smsAllocation.delete({ where: { id: allocation.id } })
    await prisma.commsEndpoint.delete({ where: { id: endpoint.id } })
    await prisma.smsOperation.deleteMany({ where: { numberId: number.id } })
    await prisma.smsOptOut.deleteMany({ where: { numberId: number.id } })
    await prisma.smsNumber.delete({ where: { id: number.id } })
    await prisma.smsApplication.delete({ where: { id: application.id } })
    await prisma.smsBusiness.delete({ where: { id: business.id } })
  } }
}
