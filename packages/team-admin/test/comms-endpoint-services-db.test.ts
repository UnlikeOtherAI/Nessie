import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { CommsEndpointServiceInputBody } from '@nessie/schemas'

import {
  CommsEndpointServiceError,
  deleteCommsEndpointService,
  findCommsServiceEndpoint,
  setCommsEndpointService,
  setCommsEndpointServicePaused,
  type CommsServiceWriter,
} from '../src/comms-endpoint-services.js'
import { listCommsEndpointServices, prepareCommsServiceGrantAuthority } from '../src/comms-endpoint-service-records.js'
import { importCommsMetaEvents } from '../src/comms-meta-intake.js'
import { graphId, metaEvent, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

/*
 * The services writer (docs/standards/clients-services.md): who may define a
 * channel's services, the decided defaults, the revision every save bumps,
 * and the refusals — by code, never by message text.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const browserDeps = (available = true) => ({ teamBrowserAvailable: async () => available })

const booking = (overrides: Partial<CommsEndpointServiceInputBody> = {}): CommsEndpointServiceInputBody => ({
  name: 'Rezervace stolu',
  procedure: 'Open the booking page, pick the date, time and party size, book it and report the reference.',
  fields: [
    { name: 'Datum', type: 'date' },
    { name: '人数', type: 'integer' },
    { name: 'Poznámka', type: 'text', required: false, maxLength: 120 },
  ],
  capability: { kind: 'team_browser', origins: ['https://Booking.Example.com/'] },
  effect: 'act',
  identity: 'sender',
  ...overrides,
})

type People = { manager: CommsServiceWriter; admin: CommsServiceWriter; owner: CommsServiceWriter
  member: CommsServiceWriter; memberManager: CommsServiceWriter }

/** The fixture plus one person of every standing; their user rows outlive the organisation's cleanup. */
const withPeople = async (run: (fixture: MetaChannelFixture, people: People) => Promise<void>) => {
  const prisma = new PrismaClient()
  const users: string[] = []
  try {
    await withMetaChannel(async (fixture) => {
      const writer = (userId: string, organizationAdmin: boolean): CommsServiceWriter => ({
        organizationId: fixture.organizationId, teamId: fixture.teamId, userId, organizationAdmin,
      })
      const person = async (role: string) => {
        const user = await prisma.user.create({ data: { email: `svc-${role}-${randomUUID()}@example.test`,
          displayName: `Service ${role}` } })
        users.push(user.id)
        await prisma.organizationMember.create({ data: { organizationId: fixture.organizationId, userId: user.id, role } })
        await prisma.teamMember.create({ data: { teamId: fixture.teamId, userId: user.id } })
        return user.id
      }
      const memberManager = await person('member')
      await prisma.commsEndpointGrant.create({ data: { endpointId: fixture.facebookEndpointId, userId: memberManager,
        role: 'manager', grantedByUserId: fixture.memberId } })
      await run(fixture, {
        manager: writer(fixture.memberId, true),
        admin: writer(await person('admin'), true),
        owner: writer(await person('owner'), true),
        member: writer(await person('member'), false),
        memberManager: writer(memberManager, false),
      })
    })
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  }
}

const save = (fixture: MetaChannelFixture, writer: CommsServiceWriter, service: CommsEndpointServiceInputBody,
  options: { serviceId?: string; endpointId?: string; available?: boolean } = {}) =>
  setCommsEndpointService(fixture.prisma, {
    writer, endpointId: options.endpointId ?? fixture.facebookEndpointId,
    serviceId: options.serviceId ?? randomUUID(), service,
  }, browserDeps(options.available))

const refusedWith = (code: string) => (error: unknown) => {
  assert.ok(error instanceof CommsEndpointServiceError, String(error))
  assert.equal(error.code, code)
  return true
}

const list = (fixture: MetaChannelFixture) => listCommsEndpointServices(fixture.prisma, {
  id: fixture.facebookEndpointId, organizationId: fixture.organizationId, teamId: fixture.teamId,
})

databaseTest('a manager saves services with the decided defaults, and every save is a new revision', async () => {
  await withPeople(async (fixture, { manager }) => {
    const { prisma } = fixture
    const serviceId = randomUUID()
    assert.deepEqual(await save(fixture, manager, booking(), { serviceId }), { serviceId, revision: 0 })
    const lookup = randomUUID()
    await save(fixture, manager, booking({ name: '注文の確認', effect: 'read', identity: 'sender',
      capability: { kind: 'team_browser', origins: ['https://orders.example.com'] } }), { serviceId: lookup })

    const [act, read] = (await list(fixture)).services
    assert.equal(act!.approval, 'ask', 'an act service asks a person first')
    assert.equal(read!.approval, 'automatic', 'a read service runs at once')
    assert.deepEqual(act!.capability, { kind: 'team_browser', origins: ['https://booking.example.com'] })
    assert.deepEqual(act!.limits, { perCustomerPerDay: 5, perEndpointPerHour: 20 })
    assert.deepEqual(act!.fields.map((field) => [field.name, field.required]),
      [['Datum', true], ['人数', true], ['Poznámka', false]])
    assert.equal(act!.authorized, true)
    assert.deepEqual(act!.originsWithoutTeamSignIn, ['https://booking.example.com'],
      'no team sign-in exists yet, so every origin says so')
    assert.equal(act!.todayCount, 0)
    assert.equal(act!.lastFailure, null)

    const edited = await save(fixture, manager, booking({ procedure: 'Book through the new widget instead.' }),
      { serviceId })
    assert.equal(edited.revision, 1, 'an edit invalidates requests pinned to the old revision')

    // A team sign-in its signer shared with the team clears the line.
    const connection = await prisma.cloudBrowserConnection.create({ data: {
      organizationId: fixture.organizationId, scope: 'team', teamId: fixture.teamId,
      apiKeyRef: `secret_browserbase_${randomUUID()}`, createdByUserId: fixture.memberId,
    } })
    await prisma.agentBrowser.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId, kind: 'team', connectionId: connection.id,
      browserbaseContextId: `ctx_${randomUUID()}`,
      logins: { create: { organizationId: fixture.organizationId, userId: fixture.memberId,
        serviceHint: 'Booking — dana@example.test', teamShareConfirmedAt: new Date() } },
    } })
    assert.deepEqual((await list(fixture)).services[0]!.originsWithoutTeamSignIn, [])

    const audit = await prisma.auditLog.findMany({
      where: { organizationId: fixture.organizationId, action: 'clients.service.configured' },
      orderBy: { createdAt: 'asc' },
    })
    assert.deepEqual(audit.map((row) => (row.metadata as { change: string }).change), ['created', 'created', 'updated'])
    const written = JSON.stringify(audit.map((row) => row.metadata))
    for (const value of ['Rezervace', 'Datum', '人数', 'widget', 'booking.example.com']) {
      assert.ok(!written.includes(value), `the audit carries ids, never ${value}`)
    }
  })
})

databaseTest('owners and admins configure ask services alike; only a channel manager lets one run alone', async () => {
  await withPeople(async (fixture, people) => {
    for (const writer of [people.owner, people.admin]) {
      await save(fixture, writer, booking({ name: `Ask ${writer.userId}` }))
      await assert.rejects(save(fixture, writer, booking({ name: `Auto ${writer.userId}`, approval: 'automatic' })),
        refusedWith('AUTOMATIC_NEEDS_MANAGER'))
      await assert.rejects(save(fixture, writer, booking({ name: `Read ${writer.userId}`, effect: 'read' })),
        refusedWith('AUTOMATIC_NEEDS_MANAGER'), 'a read service defaults to automatic')
    }
    await assert.rejects(save(fixture, people.member, booking({ name: 'Member' })), refusedWith('NOT_FOUND'))
    await save(fixture, people.memberManager, booking({ name: 'Manager auto', approval: 'automatic' }))
    assert.equal(await findCommsServiceEndpoint(fixture.prisma, people.member, fixture.facebookEndpointId), null)
    assert.equal(await findCommsServiceEndpoint(fixture.prisma, { ...people.manager, teamId: randomUUID() },
      fixture.facebookEndpointId), null, 'another selected team never reaches the channel')

    await fixture.prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: fixture.organizationId, userId: people.memberManager.userId } },
    data: { deactivatedAt: new Date() } })
    await assert.rejects(save(fixture, people.memberManager, booking({ name: 'Gone' })), refusedWith('NOT_FOUND'))
  })
})

databaseTest('refusals: a sender service on a website, no team browser, an unknown capability, a taken name', async () => {
  await withPeople(async (fixture, { manager }) => {
    const { prisma } = fixture
    const web = await prisma.commsEndpoint.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId, provider: 'web',
      externalAccountId: `web-${randomUUID()}`, label: 'Website chat', address: 'example.com', status: 'active',
      grants: { create: { userId: manager.userId, role: 'manager', grantedByUserId: manager.userId } },
    } })
    await assert.rejects(save(fixture, manager, booking(), { endpointId: web.id }), refusedWith('SENDER_ON_WEBSITE'))
    await save(fixture, manager, booking({ name: 'Otevírací doba', identity: 'none', effect: 'read' }),
      { endpointId: web.id })

    await assert.rejects(save(fixture, manager, booking(), { available: false }), refusedWith('NO_TEAM_BROWSER'))
    await assert.rejects(save(fixture, manager, booking({ capability: { kind: 'connector', instanceId: randomUUID(),
      toolNames: ['orders_lookup'] } })), refusedWith('CAPABILITY_UNAVAILABLE'))
    await assert.rejects(save(fixture, manager, booking({ capability: { kind: 'calendar', accountId: randomUUID(),
      calendarId: 'primary', operations: ['freebusy'] } })), refusedWith('CAPABILITY_UNAVAILABLE'))

    await save(fixture, manager, booking())
    await assert.rejects(save(fixture, manager, booking()), refusedWith('NAME_TAKEN'))
    await assert.rejects(save(fixture, manager, booking({ name: 'Elsewhere' }), {
      endpointId: fixture.instagramEndpointId, serviceId: (await list(fixture)).services[0]!.id,
    }), refusedWith('NOT_FOUND'), 'an id belongs to one channel')

    await prisma.commsEndpoint.update({ where: { id: fixture.instagramEndpointId }, data: { status: 'disconnected' } })
    await assert.rejects(save(fixture, manager, booking(), { endpointId: fixture.instagramEndpointId }),
      refusedWith('SERVICES_UNAVAILABLE'))
    assert.equal(await prisma.commsEndpointService.count({ where: { organizationId: fixture.organizationId } }), 2)
  })
})

databaseTest('pause and resume, counts and failures, and a delete that waits for open requests', async () => {
  await withPeople(async (fixture, { manager }) => {
    const { prisma } = fixture
    const serviceId = randomUUID()
    await save(fixture, manager, booking(), { serviceId })
    const agent = await prisma.agent.create({ data: { organizationId: fixture.organizationId, name: 'Juno',
      ownerUserId: manager.userId, teamId: fixture.teamId, visibility: 'team' } as never, select: { id: true } })
    try {
      const customerId = graphId()
      await importCommsMetaEvents(prisma, { endpointId: fixture.facebookEndpointId, mode: 'live',
        events: [metaEvent(fixture, { customerId, text: 'Chci rezervovat stul na zitra pro 4 lidi, diky' })] })
      const stream = await prisma.commsStream.findUniqueOrThrow({
        where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
        select: { id: true, conversations: { select: { conversationId: true } } },
      })
      const request = (status: 'running' | 'failed', failureReason: string | null = null) =>
        prisma.commsServiceRequest.create({ data: {
          organizationId: fixture.organizationId, teamId: fixture.teamId, endpointId: fixture.facebookEndpointId,
          serviceId, serviceRevision: 0, conversationId: stream.conversations[0]!.conversationId,
          inboundMessageId: randomUUID(), streamId: stream.id, agentId: agent.id, customerAddress: customerId,
          input: { Datum: '2026-11-04', 人数: 4 }, status, failureReason,
          settledAt: status === 'failed' ? new Date() : null,
        } })
      const failed = await request('failed', 'off_origin')
      const running = await request('running')
      const [row] = (await list(fixture)).services
      assert.equal(row!.todayCount, 2)
      assert.equal(row!.lastFailure?.requestId, failed.id)
      assert.deepEqual([row!.lastFailure?.status, row!.lastFailure?.reason], ['failed', 'off_origin'])

      const paused = await setCommsEndpointServicePaused(prisma, { writer: manager,
        endpointId: fixture.facebookEndpointId, serviceId, paused: true })
      assert.ok(paused.pausedAt)
      await prisma.commsEndpointService.update({ where: { id: serviceId }, data: { healthReason: 'no_connection' } })
      await setCommsEndpointServicePaused(prisma, { writer: manager, endpointId: fixture.facebookEndpointId,
        serviceId, paused: false })
      const resumed = await prisma.commsEndpointService.findUniqueOrThrow({ where: { id: serviceId } })
      assert.deepEqual([resumed.pausedAt, resumed.healthReason, resumed.revision], [null, null, 0],
        'resuming clears a health pause and changes no revision')

      const remove = () => deleteCommsEndpointService(prisma, { writer: manager,
        endpointId: fixture.facebookEndpointId, serviceId })
      await assert.rejects(remove(), refusedWith('OPEN_REQUESTS'))
      await prisma.commsServiceRequest.update({ where: { id: running.id }, data: { status: 'done' } })
      assert.deepEqual(await remove(), { deleted: true })
      assert.equal(await prisma.commsServiceRequest.count({ where: { serviceId } }), 0, 'its requests went with it')
      await assert.rejects(remove(), refusedWith('NOT_FOUND'))
    } finally {
      const conversations = await prisma.commsConversation.findMany({
        where: { organizationId: fixture.organizationId }, select: { id: true },
      })
      for (const { id } of conversations) {
        await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
      }
      await prisma.commsServiceRequest.deleteMany({ where: { agentId: agent.id } })
      await prisma.agent.delete({ where: { id: agent.id } })
    }
  })
})

databaseTest('a service stands on its saver: a manager for automatic, an owner or admin for ask', async () => {
  await withPeople(async (fixture, people) => {
    const { prisma, organizationId } = fixture
    const automatic = randomUUID()
    const asked = randomUUID()
    await save(fixture, people.memberManager, booking({ name: 'Auto', approval: 'automatic' }), { serviceId: automatic })
    await save(fixture, people.admin, booking({ name: 'Ask' }), { serviceId: asked })
    const stands = async (serviceId: string, revision?: number) =>
      (await prepareCommsServiceGrantAuthority(prisma, { organizationId, serviceId, revision }))(prisma as never)

    assert.equal(await stands(automatic), true)
    assert.equal(await stands(asked), true)
    assert.equal(await stands(automatic, 1), false, 'a request pinned to another revision does not stand')

    await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: {
      endpointId: fixture.facebookEndpointId, userId: people.memberManager.userId } } })
    assert.equal(await stands(automatic), false, 'the grantor lost the channel')
    assert.equal((await list(fixture)).services.find((row) => row.id === automatic)?.authorized, false)

    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId, userId: people.admin.userId } }, data: { role: 'member' } })
    assert.equal(await stands(asked), false, 'an admin who is no longer one no longer stands')
    assert.equal(await stands(randomUUID()), false)
  })
})
