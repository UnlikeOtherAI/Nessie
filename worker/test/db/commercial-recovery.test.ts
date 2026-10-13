import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { CommercialEventV1, ProductEntitlementV1 } from '@unlikeotherai/billing-statement-protocol'
import { deliverCommercialNotice, resolveCommercialRecipient } from '../../src/control/commercial-delivery.js'
import { synchronizeCommercialStorage } from '../../src/control/commercial-storage-sync.js'
import { sweepCommercialRecovery } from '../../src/control/commercial-recovery-sweep.js'
import { recoverCommercialPhoneRelease, type CommercialPhoneDeps } from '../../src/control/commercial-phone-release.js'
import { SmsProviderError } from '@nessie/team-admin'
import type { createCommercialClient } from '@nessie/runtime'

// This focused gate deliberately fails when the caller forgot its isolated database.
test.before(() => { assert.ok(process.env.DATABASE_URL, 'commercial recovery requires DATABASE_URL') })
const fixture = async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const { org, user, team, agent } = await prisma.$transaction(async tx => {
  const org = await tx.organization.create({ data: { name: 'Recovery fixture', externalOrgId: suffix } })
  const user = await tx.user.create({ data: {
    email: `${suffix}@example.test`, displayName: 'Local fixture', uoaSub: `sub-${suffix}`,
  } })
  await tx.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'admin' } })
  const project = await tx.project.create({ data: { organizationId: org.id, name: 'Recovery team' } })
  const team = await tx.team.create({ data: { name: 'Recovery team', projectId: project.id } })
  await tx.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await tx.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const agent = await tx.agent.create({ data: { organizationId: org.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user',
  } })
  return { org, user, team, agent }
  }, { timeout: 15_000 }).catch(async error => { await prisma.$disconnect(); throw error })
  const recipient = { userId: user.id, teamId: team.id, agentId: agent.id }
  const event: CommercialEventV1 = { product: 'nessie', organisation_id: suffix, event_id: `evt-${suffix}`,
    incident_id: `incident-${suffix}`, category: 'storage', stage: 'initial',
    failed_at: new Date().toISOString(), occurred_at: new Date().toISOString(),
    grace_ends_at: new Date(Date.now() + 86400_000).toISOString(), resource_id: null,
    recipient_user_ids: [user.uoaSub!], channels: ['alert', 'personal_assistant', 'email'],
  }
  return { prisma, org, user, team, agent, recipient, event, cleanup: async () => {
    await prisma.$executeRaw`DELETE FROM commercial_phone_releases WHERE organization_id = ${org.id}::uuid`
    await prisma.smsAllocation.deleteMany({ where: { number: { organizationId: org.id } } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: org.id } })
    await prisma.smsOperation.deleteMany({ where: { organizationId: org.id } })
    await prisma.smsNumber.deleteMany({ where: { organizationId: org.id } })
    await prisma.smsApplication.deleteMany({ where: { business: { organizationId: org.id } } })
    await prisma.smsBusiness.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  } }
}

test('concurrent deliveries commit only one own-PA message and alert, never an email receipt', async () => {
  const f = await fixture()
  try {
    const deliveries = await Promise.all(Array.from({ length: 4 }, () =>
      deliverCommercialNotice(f.prisma, f.org.id, f.event, f.user.uoaSub!, f.recipient)))
    assert.ok(deliveries.every(rows => rows.length === 2))
    assert.deepEqual(deliveries[0], deliveries[1])
    const alerts = await f.prisma.userAlert.findMany({ where: { organizationId: f.org.id } })
    const messages = await f.prisma.message.findMany({ where: { thread: { channel: { organizationId: f.org.id } } },
      include: { thread: { include: { channel: { include: { members: true } } } } } })
    assert.equal(alerts.length, 1)
    assert.equal(alerts[0]!.billingTeamId, f.team.id)
    assert.equal(messages.length, 1)
    assert.equal(messages[0]!.content, 'commercial.payment_recovery')
    assert.equal(messages[0]!.agentId, f.agent.id)
    assert.deepEqual(messages[0]!.thread.channel.members.map(member => member.userId), [f.user.id])
    assert.equal(await f.prisma.queueJob.count({ where: { payload: { path: ['threadId'], equals: messages[0]!.threadId } } }), 0)
    assert.equal((await f.prisma.$queryRaw<Array<{ channel: string }>>`SELECT channel
      FROM commercial_delivery_receipts WHERE organization_id = ${f.org.id}::uuid`).length, 2)
    const revoked = await resolveCommercialRecipient(f.prisma, f.org.id, f.user.uoaSub!,
      async () => ({ status: 'denied' }))
    assert.equal(revoked, null)
  } finally { await f.cleanup() }
})

test('all phone warning stages have distinct durable receipts and a delayed final warning grants at least 24 hours', async () => {
  const f = await fixture()
  try {
    f.event.category = 'phone'
    f.event.resource_id = randomUUID()
    f.event.grace_ends_at = new Date(Date.now() - 86400_000).toISOString()
    const before = Date.now()
    for (const stage of ['initial', 'reminder', 'final_warning'] as const) {
      f.event.stage = stage
      await deliverCommercialNotice(f.prisma, f.org.id, f.event, f.user.uoaSub!, f.recipient)
      await deliverCommercialNotice(f.prisma, f.org.id, f.event, f.user.uoaSub!, f.recipient)
    }
    const alerts = await f.prisma.userAlert.findMany({ where: { organizationId: f.org.id } })
    assert.equal(alerts.length, 3)
    const messages = await f.prisma.message.findMany({ where: { thread: { channel: { organizationId: f.org.id } } } })
    assert.equal(messages.length, 3)
    const final = alerts.map(row => row.metadata as { commercialNotice: { stage: string; graceEndsAt: string } })
      .find(row => row.commercialNotice.stage === 'final_warning')
    assert.ok(final)
    assert.ok(Date.parse(final.commercialNotice.graceEndsAt) >= before + 86400_000)
    const receipts = await f.prisma.$queryRaw<Array<{ channel: string }>>`SELECT channel
      FROM commercial_delivery_receipts WHERE organization_id = ${f.org.id}::uuid`
    assert.equal(receipts.length, 6)
    assert.ok(receipts.every(row => row.channel !== 'email'))
  } finally { await f.cleanup() }
})

const entitlement = (orgId: string, capacity = '100000000'): ProductEntitlementV1 => ({
  schema_version: 1, product: 'nessie', organisation_id: orgId, viewer: 'background', subject: null,
  access: 'limited', full_access: false, history_window_days: 14, trial_ends_at: null,
  seats: { policy: 'free', capacity: 0, admitted: false, can_admit_members: false },
  storage: { capacity_bytes: capacity, used_bytes: null, observed_at: null,
    can_upload: true, expansion_setup_required: true },
  observed_at: new Date().toISOString(), valid_until: new Date(Date.now() + 60_000).toISOString(),
})

test('storage synchronizes retained daily bytes, monotonic revisions and stable block purchase after restart', async () => {
  const f = await fixture()
  try {
    await f.prisma.$executeRaw`INSERT INTO commercial_work_state (organization_id) VALUES (${f.org.id}::uuid)`
    await f.prisma.$executeRaw`INSERT INTO organization_storage_usage
      (organization_id, blob_bytes, database_bytes, database_measured_at, database_measure_version, revision)
      VALUES (${f.org.id}::uuid, 100, 100000001, NOW(), 1, 7)
      ON CONFLICT (organization_id) DO UPDATE SET blob_bytes = 100, database_bytes = 100000001,
        database_measured_at = NOW(), database_measure_version = 1, revision = 7`
    const observed: unknown[] = [], ensured: Array<{ id: string; bytes: bigint }> = []
    const authority = { observeStorage: async (body: unknown) => { observed.push(body) },
      entitlement: async () => entitlement(f.org.externalOrgId!),
      ensureStorage: async (_org: string, id: string, bytes: bigint) => { ensured.push({ id, bytes })
        return { schema_version: 1 as const, product: 'nessie', organisation_id: f.org.externalOrgId!,
          operation_id: id, state: 'setup_required' as const, capacity_bytes: '100000000',
          required_blocks: 1, grace_ends_at: null } },
    }
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    assert.equal(observed.length, 1, 'unchanged snapshot is not resent after restart')
    assert.equal(ensured.length, 2, 'new mandate/payment can resume without another measurement')
    assert.deepEqual(ensured[0], ensured[1])
    assert.equal(ensured[0]!.bytes, 1_000_000_000_000n)
    await f.prisma.$executeRaw`UPDATE organization_storage_usage SET blob_bytes = 200,
      revision = revision + 1 WHERE organization_id = ${f.org.id}::uuid`
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    assert.equal(observed.length, 2)
    assert.equal((observed[1] as { revision: string }).revision, '8')
    assert.equal((observed[1] as { database_bytes: string }).database_bytes, '100000001')
    assert.deepEqual(ensured[2], ensured[0], 'same whole block has same logical operation and request')
  } finally { await f.cleanup() }
})

test('due daily measurement preserves observations and purchased headroom, then resumes expansion after scan recovery', async () => {
  const f = await fixture()
  try {
    await f.prisma.$executeRaw`INSERT INTO commercial_work_state (organization_id) VALUES (${f.org.id}::uuid)`
    await f.prisma.$executeRaw`INSERT INTO organization_storage_usage
      (organization_id, blob_bytes, database_bytes, database_measured_at, database_measure_version, revision)
      VALUES (${f.org.id}::uuid, 100, 100000001, NOW() - INTERVAL '2 days', 1, 7)
      ON CONFLICT (organization_id) DO UPDATE SET blob_bytes = 100, database_bytes = 100000001,
        database_measured_at = NOW() - INTERVAL '2 days', database_measure_version = 1, revision = 7`
    const observed: Array<{ database_bytes: string; observed_at: string; revision: string }> = []
    const ensured: Array<{ id: string; bytes: bigint }> = []
    let capacity = '100000000', reads = 0
    const authority = {
      observeStorage: async (body: { database_bytes: string; observed_at: string; revision: string }) => {
        observed.push(body)
      },
      entitlement: async () => { reads++; return entitlement(f.org.externalOrgId!, capacity) },
      ensureStorage: async (_org: string, id: string, bytes: bigint) => { ensured.push({ id, bytes })
        return { schema_version: 1 as const, product: 'nessie', organisation_id: f.org.externalOrgId!,
          operation_id: id, state: 'setup_required' as const, capacity_bytes: capacity,
          required_blocks: 1, grace_ends_at: null } },
    }
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    assert.equal(ensured.length, 0, 'a due or failed daily scan never purchases capacity from its retained snapshot')
    assert.equal(observed.length, 1, 'the last complete snapshot remains observable without redundant revisions')
    assert.equal(observed[0]!.database_bytes, '100000001', 'failed measurement is never reported as zero')
    assert.ok(Date.parse(observed[0]!.observed_at) < Date.now() - 86400_000)
    capacity = '1000000000000'
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    assert.equal(reads, 3, 'authoritative purchased headroom is still read during the measurement hold')
    assert.equal(ensured.length, 0)
    capacity = '100000000'
    await f.prisma.$executeRaw`UPDATE organization_storage_usage SET database_measured_at = NOW(),
      revision = revision + 1 WHERE organization_id = ${f.org.id}::uuid`
    await synchronizeCommercialStorage(f.prisma, authority, f.org.id, f.org.externalOrgId!)
    assert.equal(observed.length, 2)
    assert.equal(observed[1]!.revision, '8')
    assert.deepEqual(ensured, [{ id: `nessie-storage-capacity:${f.org.externalOrgId}:1`, bytes: 1_000_000_000_000n }])
  } finally { await f.cleanup() }
})

test('lost acknowledgement resumes committed receipts and fresh revoked recipients receive nothing', async () => {
  const f = await fixture()
  try {
    const acknowledged: string[] = []
    let failing = true, revoked = false
    const authority = { events: async () => ({ schema_version: 1, events: revoked ? [] : [f.event] }),
      entitlement: async () => entitlement(f.org.externalOrgId!), observeStorage: async () => undefined,
      acknowledge: async (body: { channel: string; receipt_id: string }) => {
        assert.notEqual(body.channel, 'email')
        if (failing) throw new Error('lost UOA acknowledgement')
        acknowledged.push(body.receipt_id)
      },
    } as unknown as ReturnType<typeof createCommercialClient>
    const deps = { prisma: f.prisma, authority, resolveRecipient: async () => f.recipient }
    await sweepCommercialRecovery(deps, { organizationIds: [f.org.id] })
    failing = false
    await f.prisma.$executeRaw`UPDATE commercial_work_state SET next_poll_at = NOW()
      WHERE organization_id = ${f.org.id}::uuid`
    await sweepCommercialRecovery(deps, { organizationIds: [f.org.id] })
    assert.equal(acknowledged.length, 2)
    assert.equal(await f.prisma.userAlert.count({ where: { organizationId: f.org.id } }), 1)
    assert.equal(await f.prisma.message.count({ where: { thread: { channel: { organizationId: f.org.id } } } }), 1)
    f.event.stage = 'final_warning'
    deps.resolveRecipient = async () => { revoked = true; return f.recipient }
    await f.prisma.$executeRaw`UPDATE commercial_work_state SET next_poll_at = NOW()
      WHERE organization_id = ${f.org.id}::uuid`
    await sweepCommercialRecovery(deps, { organizationIds: [f.org.id] })
    assert.equal(await f.prisma.userAlert.count({ where: { organizationId: f.org.id } }), 1)
  } finally { await f.cleanup() }
})

test('durable tenant scheduling gives a failed company no starvation or duplicate concurrent claim', async () => {
  const failed = await fixture(), healthy = await fixture()
  try {
    await failed.prisma.$executeRaw`INSERT INTO commercial_work_state (organization_id, next_poll_at)
      VALUES (${failed.org.id}::uuid, NOW() - INTERVAL '2 days'),
        (${healthy.org.id}::uuid, NOW() - INTERVAL '1 day')`
    const polled: string[] = []
    const authority = { events: async (organizationId: string) => {
      polled.push(organizationId)
      if (organizationId === failed.org.externalOrgId) throw new Error('isolated company authority outage')
      return { schema_version: 1, events: [] }
    } } as unknown as ReturnType<typeof createCommercialClient>
    const deps = { prisma: failed.prisma, authority }
    const options = { limit: 1, organizationIds: [failed.org.id, healthy.org.id] }
    assert.equal(await sweepCommercialRecovery(deps, options), 1)
    assert.equal(await sweepCommercialRecovery(deps, options), 1)
    assert.deepEqual(polled, [failed.org.externalOrgId, healthy.org.externalOrgId])
    polled.length = 0
    await failed.prisma.$executeRaw`UPDATE commercial_work_state SET next_poll_at = NOW()
      WHERE organization_id IN (${failed.org.id}::uuid, ${healthy.org.id}::uuid)`
    await Promise.all([sweepCommercialRecovery(deps, options), sweepCommercialRecovery(deps, options)])
    assert.equal(polled.length, 2)
    assert.equal(new Set(polled).size, 2, 'replicas cannot both claim the same due company')
  } finally { await failed.cleanup(); await healthy.cleanup() }
})

const phoneFixture = async (f: Awaited<ReturnType<typeof fixture>>) => {
    const business = await f.prisma.smsBusiness.create({ data: { organizationId: f.org.id, details: {} } })
    const application = await f.prisma.smsApplication.create({ data: {
      businessId: business.id, country: 'GB', fields: {}, requirements: {}, issues: [],
    } })
    const accountSid = `AC${'1'.repeat(32)}`, providerSid = `PN${'2'.repeat(32)}`
    const number = await f.prisma.smsNumber.create({ data: { organizationId: f.org.id, businessId: business.id,
      applicationId: application.id, accountSid, providerSid, number: '+447700900001', country: 'GB', name: 'Exact',
    } })
    const acquisition = await f.prisma.smsOperation.create({ data: { organizationId: f.org.id,
      actorUserId: f.user.id, key: randomUUID(), kind: 'acquire', state: 'succeeded', numberId: number.id, input: {},
    } })
    f.event.category = 'phone'; f.event.stage = 'release_due'; f.event.resource_id = acquisition.id
    return { number, accountSid, providerSid, acquisition }
}

test('phone release is exact, fresh, concurrent-safe and resumes lost provider success without another DELETE', async () => {
  const f = await fixture()
  try {
    const { number, accountSid, providerSid, acquisition } = await phoneFixture(f)
    let authorized = false, present = true, calls = 0, ends = 0
    const deps: CommercialPhoneDeps = { prisma: f.prisma,
      provider: { config: { accountSid } } as CommercialPhoneDeps['provider'],
      authority: { phoneRelease: async () => ({ schema_version: 1, product: 'nessie',
        organisation_id: f.org.externalOrgId!, incident_id: f.event.incident_id, authorized,
        resource_id: acquisition.id, account_sid: accountSid, phone_number_sid: providerSid,
        valid_until: new Date(Date.now() + 5000).toISOString(),
      }) },
      readNumber: async () => present
        ? { sid: providerSid, account_sid: accountSid, phone_number: number.number } : null,
      releaseNumber: async (_provider, sid) => { assert.equal(sid, providerSid); calls++; present = false
        throw new Error('provider succeeded but response lost') },
      endNumberBilling: async id => { assert.equal(id, acquisition.id); ends++ },
    }
    await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
    assert.equal(calls, 0, 'payment/warning veto forbids release')
    authorized = true
    await Promise.allSettled(Array.from({ length: 3 }, () =>
      recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)))
    await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
    assert.equal(calls, 1)
    assert.equal(ends, 1)
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: number.id } })).status, 'released')
    const receipt = await f.prisma.smsOperation.findFirstOrThrow({ where: {
      organizationId: f.org.id, kind: 'release',
    } })
    assert.equal(receipt.state, 'succeeded')
    assert.equal(receipt.actorUserId, null)
  } finally { await f.cleanup() }
})

test('pre-egress payment/expiry and definitive refusal restore the reversible hold, uncertainty never does', async () => {
  const f = await fixture()
  try {
    const { number, accountSid, providerSid, acquisition } = await phoneFixture(f)
    const initialStatus = number.status
    const endpoint = await f.prisma.commsEndpoint.create({ data: { organizationId: f.org.id,
      teamId: f.team.id, provider: 'sms', externalAccountId: number.id, address: number.number,
      label: 'Exact phone', status: 'active',
    } })
    await f.prisma.smsAllocation.create({ data: { numberId: number.id, endpointId: endpoint.id } })
    let reads = 0, mode = 'paid-before-egress', calls = 0, ended = 0, present = true
    const deps: CommercialPhoneDeps = { prisma: f.prisma,
      provider: { config: { accountSid } } as CommercialPhoneDeps['provider'],
      authority: { phoneRelease: async () => {
        reads++
        if (mode === 'concurrent-restriction' && reads % 2 === 0) {
          await f.prisma.commsEndpoint.update({ where: { id: endpoint.id }, data: { status: 'disconnected' } })
        }
        const authorized = mode !== 'paid'
          && !(['paid-before-egress', 'concurrent-restriction'].includes(mode) && reads % 2 === 0)
        return { schema_version: 1, product: 'nessie', organisation_id: f.org.externalOrgId!,
          incident_id: f.event.incident_id, resource_id: acquisition.id, authorized,
          account_sid: accountSid, phone_number_sid: providerSid,
          valid_until: new Date(Date.now() + (mode === 'expired-before-egress' && reads % 2 === 0 ? -1 : 5000)).toISOString() }
      } },
      readNumber: async () => present
        ? { sid: providerSid, account_sid: accountSid, phone_number: number.number } : null,
      releaseNumber: async () => { calls++
        if (mode === 'definite') throw new SmsProviderError('TWILIO_21211', false)
        throw new SmsProviderError('TRANSPORT_UNAVAILABLE', true)
      }, endNumberBilling: async () => { ended++ },
    }
    for (const next of ['paid-before-egress', 'expired-before-egress', 'definite']) {
      reads = 0; mode = next
      await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: number.id } })).status, initialStatus)
      assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpoint.id } })).status, 'active')
    }
    assert.equal(calls, 1, 'expiry/payment never sent DELETE')
    mode = 'concurrent-restriction'; reads = 0
    await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
    assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpoint.id } })).status, 'disconnected',
      'restoration cannot overwrite a concurrent deliberate endpoint restriction')
    mode = 'uncertain'; reads = 0
    await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
    mode = 'paid'
    await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: number.id } })).status, 'suspended')
    assert.equal(calls, 2, 'uncertainty never sends another DELETE, including after payment')
    assert.equal(ended, 0)
    present = false
    await recoverCommercialPhoneRelease(deps, f.org.id, f.org.externalOrgId!, f.event)
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: number.id } })).status, 'released')
    assert.equal(ended, 1)
  } finally { await f.cleanup() }
})
