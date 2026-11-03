import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  APPROVAL_ACTIONS,
  CLIENTS_SERVICE_START_JOB,
  ClientsServiceStartJobSchema,
  CommsServiceRequestActivityDetailSchema,
  type CommsServiceCapability,
  type CommsServiceFields,
} from '@nessie/schemas'

import { CLIENTS_SERVICE_REQUEST_THREAD_KEY } from '../../src/control/clients-service-request-thread.js'
import { loadClientsKickoffFacts } from '../../src/control/clients-reply-kickoff.js'
import { runClientsReadTool } from '../../src/run/pa-tools/clients-tools.js'
import {
  CLIENTS_SERVICE_CUSTOMER_LIMIT,
  CLIENTS_SERVICE_NOT_THIS_RUN,
  CLIENTS_SERVICE_UNAVAILABLE,
  CLIENTS_SERVICE_UNKNOWN,
  runClientsServiceRequestTool,
  runClientsServicesTool,
} from '../../src/run/pa-tools/clients-service-request.js'
import { CUSTOMER_TEXT, withClients, type ClientsFixture } from './clients-fixture.js'

/*
 * The customer run's service tools against the database
 * (docs/standards/clients-services.md → "The customer run"): what a proposal
 * refuses by name, the request it writes under the conversation's locks, the
 * per-customer day it counts, the one proposal per message, the start job of
 * an automatic service, and where an `ask` service's approval card lands.
 * The customer's words are Czech, Japanese and misspelled: mapping them to
 * fields is the model's job, and only the typed values are checked here.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

const TABLE_FIELDS: CommsServiceFields = [
  { name: 'Datum', type: 'date', required: true },
  { name: 'Čas', type: 'time', required: true },
  { name: 'Hosté', type: 'integer', required: true },
  { name: 'Místo', type: 'enum', options: ['Uvnitř', 'Terasa'], required: false },
  { name: 'Poznámka', type: 'text', maxLength: 40, required: false },
]
const BROWSER: CommsServiceCapability = { kind: 'team_browser', origins: ['https://booking.example.com'] }

const addService = (fixture: ClientsFixture, input: {
  name: string; approval: 'ask' | 'automatic'; identity?: 'sender' | 'none'; paused?: boolean
  limits?: { perCustomerPerDay: number; perEndpointPerHour: number }; grantedByUserId?: string
}) => fixture.prisma.commsEndpointService.create({ data: {
  organizationId: fixture.organizationId, teamId: fixture.teamId, endpointId: fixture.facebookEndpointId,
  name: input.name, procedure: 'Open the booking page, pick the date and time, and book the table.',
  fields: TABLE_FIELDS, capability: BROWSER, effect: 'act', identity: input.identity ?? 'sender',
  approval: input.approval, limits: input.limits ?? { perCustomerPerDay: 5, perEndpointPerHour: 20 },
  grantedByUserId: input.grantedByUserId ?? fixture.memberId, ...(input.paused ? { pausedAt: new Date(), healthReason: 'paused' } : {}),
}, select: { id: true } })

/** A customer conversation the agent has been woken for, with its room and thread, and a fresh token. */
const openConversation = async (fixture: ClientsFixture, text: string = CUSTOMER_TEXT.czech) => {
  await fixture.grant('auto')
  // Intake wakes the agent in its own transaction, which opens the conversation's thread in the room.
  const { conversationId, customerId } = await fixture.customerWrites(text)
  await fixture.prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
  return { conversationId, customerId }
}

const readToken = async (fixture: ClientsFixture, conversationId: string): Promise<string> => {
  const output = (await runClientsReadTool(fixture.toolContext({ conversationId }), { conversationId })).outputPreview
  const match = /^replyToken: (\S+)$/m.exec(output)
  assert.ok(match, output)
  return match[1]!
}

const request = (fixture: ClientsFixture, conversationId: string, args: Record<string, unknown>) =>
  runClientsServiceRequestTool(fixture.toolContext({ conversationId }), args)

const TABLE_FOR_FOUR = { Datum: '2026-11-20', Čas: '19:30', Hosté: '4', Místo: 'Terasa', Poznámka: '窓際の席をお願いします' }

const cleanUpServiceRows = async (fixture: ClientsFixture) => {
  const requests = await fixture.prisma.commsServiceRequest.findMany({
    where: { organizationId: fixture.organizationId }, select: { id: true },
  })
  for (const { id } of requests) {
    await fixture.prisma.queueJob.deleteMany({ where: { idempotencyKey: `clients-service-start:${id}` } })
  }
  await fixture.prisma.approvalRequest.deleteMany({ where: { organizationId: fixture.organizationId } })
  await fixture.prisma.commsServiceRequest.deleteMany({ where: { organizationId: fixture.organizationId } })
}

const withServices = (run: (fixture: ClientsFixture) => Promise<void>) => withClients(async (fixture) => {
  try {
    await run(fixture)
  } finally {
    await cleanUpServiceRows(fixture)
  }
})

databaseTest('an automatic service writes one request, its thread and activity, and queues its start', async () => {
  await withServices(async (fixture) => {
    const { prisma } = fixture
    const service = await addService(fixture, { name: 'Rezervace stolu', approval: 'automatic' })
    const { conversationId, customerId } = await openConversation(fixture, 'dobrej den, stul pro 4 na patek 19:30 prosim')
    const before = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId },
      select: { revision: true, sendFenceRevision: true } })
    const token = await readToken(fixture, conversationId)

    // The kickoff names the service, never its procedure.
    const facts = await loadClientsKickoffFacts(prisma, { conversationId, agentId: fixture.agentId })
    assert.deepEqual(facts?.services, [{ name: 'Rezervace stolu', approval: 'automatic' }])
    const listed = (await runClientsServicesTool(fixture.toolContext({ conversationId }), {})).outputPreview
    assert.match(listed, new RegExp(`serviceId: ${service.id} · "Rezervace stolu" · makes a change`))
    assert.match(listed, /"Poznámka" \(text, at most 40 characters, optional\)/)
    assert.ok(!listed.includes('booking page'), 'the procedure stays with the service run')

    const result = JSON.parse((await request(fixture, conversationId, {
      replyToken: token, serviceId: service.id, input: TABLE_FOR_FOUR,
    })).outputPreview) as { requestId: string; state: string; instruction: string }
    assert.equal(result.state, 'proposed')
    assert.match(result.instruction, /End this turn quietly and wait/)

    const row = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: result.requestId } })
    const stream = await prisma.commsStream.findFirstOrThrow({ where: { externalStreamId: customerId },
      select: { customerAddress: true } })
    assert.equal(row.status, 'proposed')
    assert.equal(row.customerAddress, stream.customerAddress, 'the address is the stream\'s, never typed text')
    assert.deepEqual(row.input, { ...TABLE_FOR_FOUR, Hosté: 4 })
    assert.equal(row.serviceRevision, 0)

    const after = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId },
      select: { revision: true, sendFenceRevision: true } })
    assert.deepEqual(after, { revision: before.revision + 1, sendFenceRevision: before.sendFenceRevision + 1 })

    const jobs = await prisma.queueJob.findMany({ where: { topic: CLIENTS_SERVICE_START_JOB,
      idempotencyKey: `clients-service-start:${result.requestId}` }, select: { payload: true } })
    assert.deepEqual(jobs.map((job) => ClientsServiceStartJobSchema.parse(job.payload)),
      [{ requestId: result.requestId, startedBy: 'grant' }])

    const activity = await prisma.commsActivity.findFirstOrThrow({ where: { conversationId, kind: 'service_request' },
      select: { detail: true, actorAgentId: true } })
    const detail = CommsServiceRequestActivityDetailSchema.parse(activity.detail)
    assert.deepEqual({ ...detail, threadId: undefined },
      { requestId: result.requestId, serviceId: service.id, status: 'proposed', threadId: undefined })
    assert.ok(!JSON.stringify(activity.detail).includes('Terasa'), 'ids and status, never values')
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: detail.threadId! },
      select: { metadata: true, agentId: true, channel: { select: { systemChannelType: true } } } })
    assert.deepEqual(thread.metadata, { [CLIENTS_SERVICE_REQUEST_THREAD_KEY]: { requestId: result.requestId } })
    assert.equal(thread.channel.systemChannelType, 'client_channel')
    assert.equal(thread.agentId, fixture.agentId)
    assert.equal(await prisma.approvalRequest.count({ where: { organizationId: fixture.organizationId } }), 0)
  })
})

databaseTest('a proposal refuses an unknown or paused service, a bad value, and another run', async () => {
  await withServices(async (fixture) => {
    const service = await addService(fixture, { name: 'Book a table', approval: 'automatic' })
    const paused = await addService(fixture, { name: 'Check an order', approval: 'automatic', paused: true })
    const { conversationId } = await openConversation(fixture, CUSTOMER_TEXT.misspelled)
    const token = await readToken(fixture, conversationId)

    for (const serviceId of [randomUUID(), paused.id]) {
      assert.equal(await refusal(request(fixture, conversationId, { replyToken: token, serviceId,
        input: TABLE_FOR_FOUR })), CLIENTS_SERVICE_UNKNOWN)
    }
    const tooLong = await refusal(request(fixture, conversationId, { replyToken: token, serviceId: service.id,
      input: { ...TABLE_FOR_FOUR, Poznámka: 'pls a table near teh windo, its my moms birthday, she loves the view!!' } }))
    assert.match(tooLong, /"Poznámka" is longer than the field allows/)
    const wrong = await refusal(request(fixture, conversationId, { replyToken: token, serviceId: service.id,
      input: { Datum: 'friday', Čas: '7.30pm', Hosté: 'four', Pokoj: '12' } }))
    assert.match(wrong, /"Datum" is not a date as YYYY-MM-DD/)
    assert.match(wrong, /"Čas" is not a time as HH:MM/)
    assert.match(wrong, /"Hosté" has the wrong type/)
    assert.match(wrong, /"Pokoj" is not a field of this service/)

    // Not a customer's wake, or another conversation's token: never a proposal.
    const person = fixture.toolContext({ conversationId, wake: false })
    assert.equal(await refusal(runClientsServiceRequestTool(person, { replyToken: token, serviceId: service.id,
      input: TABLE_FOR_FOUR })), CLIENTS_SERVICE_NOT_THIS_RUN)
    const elsewhere = fixture.toolContext({ conversationId: randomUUID() })
    assert.equal(await refusal(runClientsServiceRequestTool(elsewhere, { replyToken: token, serviceId: service.id,
      input: TABLE_FOR_FOUR })), CLIENTS_SERVICE_NOT_THIS_RUN)
    assert.equal(await fixture.prisma.commsServiceRequest.count({ where: { conversationId } }), 0)
  })
})

databaseTest('one proposal per customer message and service; the sixth of a customer\'s day is refused', async () => {
  await withServices(async (fixture) => {
    const { prisma } = fixture
    const service = await addService(fixture, { name: 'Book a table', approval: 'automatic' })
    const { conversationId } = await openConversation(fixture, CUSTOMER_TEXT.slang)
    const token = await readToken(fixture, conversationId)
    const first = JSON.parse((await request(fixture, conversationId, { replyToken: token, serviceId: service.id,
      input: TABLE_FOR_FOUR })).outputPreview) as { requestId: string }
    // The same message again — even with the token the first proposal spent — hands back the same request.
    const again = JSON.parse((await request(fixture, conversationId, { replyToken: token, serviceId: service.id,
      input: { ...TABLE_FOR_FOUR, Hosté: 6 } })).outputPreview) as { requestId: string; alreadyRequested?: boolean }
    assert.deepEqual([again.requestId, again.alreadyRequested], [first.requestId, true])
    assert.equal(await prisma.commsServiceRequest.count({ where: { conversationId } }), 1)

    // Four more earlier today make five; the customer's next message asks a sixth time.
    const row = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: first.requestId } })
    for (let index = 0; index < 4; index += 1) {
      await prisma.commsServiceRequest.create({ data: { ...row, id: randomUUID(), inboundMessageId: randomUUID(),
        input: row.input ?? {}, result: undefined } })
    }
    await fixture.customerWrites('a jeste jednou na sobotu prosim', (await prisma.commsStream.findUniqueOrThrow({
      where: { id: row.streamId }, select: { externalStreamId: true } })).externalStreamId)
    const fresh = await readToken(fixture, conversationId)
    assert.equal(await refusal(request(fixture, conversationId, { replyToken: fresh, serviceId: service.id,
      input: TABLE_FOR_FOUR })), CLIENTS_SERVICE_CUSTOMER_LIMIT)
    assert.equal(await prisma.commsServiceRequest.count({ where: { conversationId } }), 5)
  })
})

databaseTest('an ask service opens one approval, carded in the request thread and the manager\'s assistant', async () => {
  await withServices(async (fixture) => {
    const { prisma } = fixture
    const assistant = await prisma.agent.create({ data: { name: 'Assistant', organizationId: fixture.organizationId,
      agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user' }, select: { id: true } })
    const service = await addService(fixture, { name: 'Book a table', approval: 'ask' })
    const { conversationId } = await openConversation(fixture, 'こんにちは、金曜日の19時半に4人で予約できますか？')
    const token = await readToken(fixture, conversationId)
    const result = JSON.parse((await request(fixture, conversationId, { replyToken: token, serviceId: service.id,
      input: TABLE_FOR_FOUR })).outputPreview) as { requestId: string; state: string; instruction: string }
    assert.equal(result.state, 'awaiting_approval')
    assert.match(result.instruction, /A person decides/)

    const row = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: result.requestId } })
    const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: row.approvalRequestId! } })
    assert.equal(approval.action, APPROVAL_ACTIONS.clientsServiceRun)
    assert.equal(approval.status, 'pending')
    const recorded = (approval.context as { clientsService: Record<string, unknown> }).clientsService
    assert.equal(recorded['requestId'], result.requestId)
    assert.equal(recorded['customerAddress'], row.customerAddress)
    assert.equal(await prisma.queueJob.count({ where: { topic: CLIENTS_SERVICE_START_JOB,
      idempotencyKey: `clients-service-start:${result.requestId}` } }), 0, 'nothing starts before Approve')

    const cards = await prisma.message.findMany({
      where: { metadata: { path: ['approvalGate', 'approvalId'], equals: approval.id } },
      select: { threadId: true, content: true,
        thread: { select: { channel: { select: { systemChannelType: true } } } } },
    })
    const placements = cards.map((card) => card.thread.channel.systemChannelType).sort()
    assert.deepEqual(placements, ['client_channel', 'personal_assistant'])
    assert.equal(cards.find((card) => card.thread.channel.systemChannelType === 'client_channel')?.threadId,
      recorded['threadId'], 'the room copy is in the request\'s own thread')
    assert.ok(cards.every((card) => card.content.includes('"窓際の席をお願いします"')))

    // The same message again opens nothing new.
    const again = JSON.parse((await request(fixture, conversationId, { replyToken: token, serviceId: service.id,
      input: TABLE_FOR_FOUR })).outputPreview) as { requestId: string }
    assert.equal(again.requestId, result.requestId)
    assert.equal(await prisma.approvalRequest.count({ where: { organizationId: fixture.organizationId } }), 1)
    assert.ok(assistant.id, 'the assistant and its home go with the organisation')
  })
})

databaseTest('an automatic service whose saver no longer manages the channel writes and starts nothing', async () => {
  await withServices(async (fixture) => {
    const { prisma } = fixture
    const former = await prisma.user.create({ data: { email: `former-${randomUUID()}@example.test`,
      displayName: 'Lukáš Former' } })
    try {
      await prisma.organizationMember.create({ data: { organizationId: fixture.organizationId, userId: former.id,
        role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: fixture.teamId, userId: former.id } })
      // Saved while Lukáš managed the channel; the manager grant has since gone.
      const service = await addService(fixture, { name: 'Book a table', approval: 'automatic',
        grantedByUserId: former.id })
      const { conversationId } = await openConversation(fixture, CUSTOMER_TEXT.slang)
      const token = await readToken(fixture, conversationId)
      assert.equal(await refusal(request(fixture, conversationId, { replyToken: token, serviceId: service.id,
        input: TABLE_FOR_FOUR })), CLIENTS_SERVICE_UNAVAILABLE)
      // No request row, so no start job could name one, and the read token is not spent.
      assert.equal(await prisma.commsServiceRequest.count({ where: { conversationId } }), 0)
      assert.equal(await prisma.commsActivity.count({ where: { conversationId, kind: 'service_request' } }), 0)
      assert.equal(await readToken(fixture, conversationId), token)
    } finally {
      await prisma.commsEndpointService.deleteMany({ where: { grantedByUserId: former.id } })
      await prisma.organizationMember.deleteMany({ where: { userId: former.id } })
      await prisma.teamMember.deleteMany({ where: { userId: former.id } })
      await prisma.user.delete({ where: { id: former.id } })
    }
  })
})
