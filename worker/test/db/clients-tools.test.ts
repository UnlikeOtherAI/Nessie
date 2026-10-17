import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { COMMS_ATTENTION_ALERT_TOPIC } from '@nessie/schemas'
import { UoaRosterUnavailableError } from '@nessie/team-admin'

import {
  CLIENTS_CUSTOMER_TEXT_NOTICE,
  CLIENTS_NO_CHANNEL,
  CLIENTS_NOT_FOUND,
} from '../../src/run/pa-tools/clients-conversations.js'
import {
  CLIENTS_CHANGED,
  CLIENTS_PAUSED_AT_LIMIT,
  runClientsHandoverTool,
  runClientsListTool,
  runClientsReadTool,
  runClientsReplyTool,
} from '../../src/run/pa-tools/clients-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { CUSTOMER_TEXT, withClients, type ClientsFixture } from './clients-fixture.js'

/*
 * The four Clients tools against the database
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §4): what an agent
 * without a channel is told, the stamped read, the reply token pinning a reply
 * to what was read, the send itself, the limit, the hand-over and the send key.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const rosterPrivateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString()
const rosterSettings = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(rosterPrivateKey).toString('base64'),
  UOA_CONFIG_JWT_KID: 'clients-test-key',
  UOA_CLIENT_SECRET: 'clients-roster-test-secret',
}

const withRosterSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(rosterSettings).map((key) => [key, process.env[key]]))
  Object.assign(process.env, rosterSettings)
  try {
    await run()
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

const tokenOf = (output: string): string => {
  const match = /^replyToken: (\S+)$/m.exec(output)
  assert.ok(match, output)
  return match[1]!
}

/** A conversation the channel's agent is working on, with the customer's messages in it. */
const openConversation = async (fixture: ClientsFixture) => {
  await fixture.grant('auto')
  const first = await fixture.customerWrites(CUSTOMER_TEXT.czech)
  await fixture.customerWrites(CUSTOMER_TEXT.injection, first.customerId)
  // The wake is not under test here: its run is finished so nothing waits on it.
  await fixture.prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
  return first.conversationId
}

const read = async (fixture: ClientsFixture, conversationId: string, context?: BuiltinToolRuntimeContext) => {
  const tool = context ?? fixture.toolContext({ conversationId })
  return { context: tool, output: (await runClientsReadTool(tool, { conversationId })).outputPreview }
}

const reply = (fixture: ClientsFixture, token: string, context?: BuiltinToolRuntimeContext) =>
  runClientsReplyTool(context ?? fixture.toolContext(), {
    replyToken: token, text: 'Dobrý den, Babičku máme skladem 📚 Vyzvednout si ji můžete zítra od 9:00.',
  })

const alertsFor = (prisma: PrismaClient, conversationId: string) => prisma.queueJob.findMany({
  where: { topic: COMMS_ATTENTION_ALERT_TOPIC, idempotencyKey: { contains: conversationId } },
  select: { payload: true },
})

databaseTest('an agent without a channel is told so, and a conversation off its channels does not exist', async () => {
  await withClients(async (fixture) => {
    const conversationId = await (async () => {
      const { conversationId: id } = await fixture.customerWrites(CUSTOMER_TEXT.slang)
      return id
    })()
    const noChannel = fixture.toolContext({ conversationId })
    assert.equal(await refusal(runClientsListTool(noChannel, {})), CLIENTS_NO_CHANNEL)
    assert.equal(await refusal(runClientsReadTool(noChannel, { conversationId })), CLIENTS_NO_CHANNEL)
    assert.deepEqual(noChannel.consumedSources?.list(), [], 'nothing was read')

    // Added to Instagram only: the Facebook conversation is not found, in the
    // same words as an id that does not exist at all.
    await fixture.grant('on_request', fixture.instagramEndpointId)
    const onInstagram = fixture.toolContext()
    const offChannel = await refusal(runClientsReadTool(onInstagram, { conversationId }))
    const unknown = await refusal(runClientsReadTool(onInstagram, { conversationId: randomUUID() }))
    const malformed = await refusal(runClientsReadTool(onInstagram, { conversationId: 'dana-whitfield' }))
    assert.deepEqual([offChannel, unknown, malformed], [CLIENTS_NOT_FOUND, CLIENTS_NOT_FOUND, CLIENTS_NOT_FOUND])
    assert.equal(await refusal(runClientsHandoverTool(onInstagram, { conversationId, reason: 'Needs a refund' })),
      CLIENTS_NOT_FOUND)
    assert.deepEqual(onInstagram.consumedSources?.list(), [])
    const listed = (await runClientsListTool(onInstagram, {})).outputPreview
    assert.ok(!listed.includes(conversationId), 'the list shows only the agent\'s channels')
  })
})

databaseTest('a read stamps its team first, quotes the customer between markers and hands back a token', async () => {
  await withClients(async (fixture) => {
    const conversationId = await openConversation(fixture)
    const { context, output } = await read(fixture, conversationId)
    const team = await fixture.prisma.commsEndpoint.findUniqueOrThrow({
      where: { id: fixture.facebookEndpointId }, select: { teamId: true },
    })
    assert.deepEqual(context.consumedSources?.list(), [{ scopeType: 'team', scopeId: team.teamId }])
    assert.match(output, /^Conversation \S+ with the customer "Jana Nováková" on Harbour Books on Facebook\./)
    assert.match(output, /State: needs a reply\. Handled by: no person; the channel's agent answers\./)
    assert.match(output, /Reply window: a reply is possible until \d{4}-\d{2}-\d{2}T/)
    assert.equal(output.split(CLIENTS_CUSTOMER_TEXT_NOTICE).length, 2, 'the notice once per call')
    const marker = /<<<(customer-[0-9a-f]{8})\n/.exec(output)?.[1]
    assert.ok(marker)
    assert.ok(output.includes(`<<<${marker}\n${CUSTOMER_TEXT.czech}\n${marker}>>>`))
    assert.ok(output.includes(`<<<${marker}\n${CUSTOMER_TEXT.injection}\n${marker}>>>`),
      'an attempt to steer the agent is quoted as the customer\'s message, like any other')
    assert.ok(tokenOf(output))

    await fixture.prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: fixture.memberId },
    })
    assert.match((await read(fixture, conversationId)).output,
      /Handled by: Dana Support, a person — do not reply\./,
      'the assignee label comes from the current channel-team roster')

    // The conversation's own thread defaults it, and the list shows it.
    assert.match((await runClientsReadTool(fixture.toolContext({ conversationId }), {})).outputPreview,
      new RegExp(`^Conversation ${conversationId}`))
    const listed = (await runClientsListTool(fixture.toolContext(), {})).outputPreview
    assert.match(listed, new RegExp(`^${conversationId} · customer "Jana Nováková" · Harbour Books on Facebook · needs a reply`, 'm'))
  })
})

databaseTest('attachments read as labels and an unsent message says so', async () => {
  await withClients(async (fixture) => {
    const conversationId = await openConversation(fixture)
    const stream = await fixture.prisma.commsConversationStream.findFirstOrThrow({ where: { conversationId } })
    await fixture.prisma.commsMessage.create({ data: {
      conversationId, streamId: stream.streamId, kind: 'inbound', body: '', occurredAt: new Date(),
      attachmentSummary: [{ kind: 'image' }], providerMessageId: `m_${randomUUID()}`,
    } })
    await fixture.prisma.commsMessage.create({ data: {
      conversationId, streamId: stream.streamId, kind: 'inbound', body: '', occurredAt: new Date(),
      providerDeletedAt: new Date(), noReplyNeededAt: new Date(), providerMessageId: `m_${randomUUID()}`,
    } })
    const { output } = await read(fixture, conversationId)
    assert.match(output, /\n\[Photo\]\n/)
    assert.match(output, /\n\[unsent by the customer\]\n/)
  })
})

databaseTest('a read that fails after its stamp has still stamped the run', async () => {
  await withClients(async (fixture) => {
    const conversationId = await openConversation(fixture)
    const context = fixture.toolContext({ conversationId })
    const failing = new Proxy(fixture.prisma, {
      get: (target, property, receiver) => property === 'commsMessage'
        ? new Proxy(target.commsMessage, {
          get: (delegate, name, inner) => name === 'findMany'
            ? async () => { throw new Error('connection lost mid-read') }
            : Reflect.get(delegate, name, inner),
        })
        : Reflect.get(target, property, receiver),
    }) as PrismaClient
    await assert.rejects(
      runClientsReadTool({ ...context, prisma: failing }, { conversationId }),
      /connection lost mid-read/,
    )
    assert.equal(context.consumedSources?.list().length, 1)
    assert.equal(context.consumedSources?.list()[0]!.scopeType, 'team')
  })
})

databaseTest('bound Clients handler labels use the live exact-team roster and fail closed on revocation or outage', async () => {
  await withRosterSettings(async () => withClients(async (fixture) => {
    const bound = fixture.boundUoa
    assert.ok(bound)
    assert.notEqual(fixture.teamId, bound.externalTeamId)
    assert.notEqual(fixture.organizationId, bound.externalOrgId)
    assert.deepEqual([
      await fixture.prisma.organizationMember.count({ where: { organizationId: fixture.organizationId } }),
      await fixture.prisma.teamMember.count({ where: { teamId: fixture.teamId } }),
      await fixture.prisma.projectMember.count({ where: { project: { teamId: fixture.teamId } } }),
    ], [0, 0, 0], 'a bound fixture starts without copied membership projections')
    const copiedProfile = await fixture.prisma.user.findUniqueOrThrow({
      where: { id: fixture.memberId }, select: { email: true, displayName: true, avatarUrl: true },
    })
    assert.deepEqual(copiedProfile, { email: null, displayName: null, avatarUrl: null })
    const conversationId = await openConversation(fixture)
    await fixture.prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: fixture.memberId },
    })
    const rosterContext = fixture.toolContext({ conversationId })
    const rosterUrls: string[] = []
    rosterContext.uoaRosterDeps = {
      fetchImpl: async (input) => {
        rosterUrls.push(String(input))
        return new Response(JSON.stringify({ data: [{
          subject: bound.memberSubject, status: 'ACTIVE', displayName: 'Current UOA Name',
        }] }), { status: 200 })
      },
      resolveHost: async () => ['8.8.8.8'],
    }
    const live = await read(fixture, conversationId, rosterContext)
    assert.match(live.output, /Handled by: Current UOA Name, a person — do not reply\./)
    assert.ok(rosterUrls.length > 0)
    assert.ok(rosterUrls.every((url) => url.includes(
      `/org/organisations/${encodeURIComponent(bound.externalOrgId)}/teams/${encodeURIComponent(bound.externalTeamId)}/members`,
    )), 'every lookup targets the bound channel team, not local/session team metadata')
    const requestsAfterLiveRoster = rosterUrls.length

    await fixture.prisma.productAccountLink.update({
      where: { organizationId_userId_productSlug: {
        organizationId: fixture.organizationId, userId: fixture.memberId, productSlug: 'nessie',
      } }, data: { status: 'revoked' },
    })
    const storedContext = fixture.toolContext({ conversationId })
    delete storedContext.actorContext.actionContext.uoaIdentity
    storedContext.uoaRosterDeps = rosterContext.uoaRosterDeps
    const revoked = await read(fixture, conversationId, storedContext)
    assert.match(revoked.output, /Handled by: a person, a person — do not reply\./)
    assert.equal(rosterUrls.length, requestsAfterLiveRoster,
      'the revoked stored link is denied before another provider read')

    const outageContext = fixture.toolContext({ conversationId })
    outageContext.uoaRosterDeps = {
      fetchImpl: async () => { throw new Error('provider offline') },
      resolveHost: async () => ['8.8.8.8'],
    }
    await assert.rejects(read(fixture, conversationId, outageContext), UoaRosterUnavailableError)
  }, { boundUoa: true }))
})

databaseTest('a stale token is refused after a new message and after a role change', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const conversationId = await openConversation(fixture)
    const customerId = (await prisma.commsStream.findFirstOrThrow({
      where: { conversations: { some: { conversationId } } }, select: { externalStreamId: true },
    })).externalStreamId

    let token = tokenOf((await read(fixture, conversationId)).output)
    await fixture.customerWrites(CUSTOMER_TEXT.misspelled, customerId)
    await prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
    assert.equal(await refusal(reply(fixture, token)), CLIENTS_CHANGED, 'a new message')

    token = tokenOf((await read(fixture, conversationId)).output)
    await fixture.grant('draft')
    assert.equal(await refusal(reply(fixture, token)), CLIENTS_CHANGED, 'a role change')
    assert.equal(fixture.meta.callsTo('sendText').length, 0, 'nothing reached Meta')
    assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'outbound' } }), 0)
  })
})

databaseTest('a take-over between the agent\'s read and its reply refuses the send', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const conversationId = await openConversation(fixture)
    const token = tokenOf((await read(fixture, conversationId)).output)
    // What the claim route does: a person takes the conversation, which pauses
    // the agent and advances the send fence.
    await prisma.commsConversation.update({
      where: { id: conversationId },
      data: {
        assignedUserId: fixture.memberId, automationPausedAt: new Date(), automationPausedReason: 'person',
        revision: { increment: 1 }, sendFenceRevision: { increment: 1 },
      },
    })
    assert.equal(await refusal(reply(fixture, token)), CLIENTS_CHANGED)
    assert.equal(fixture.meta.callsTo('sendText').length, 0, 'nothing reached Meta')
    assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'outbound' } }), 0)
  })
})

databaseTest('an automatic reply is sent as the agent, answers the customer and waits on them', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const conversationId = await openConversation(fixture)
    const token = tokenOf((await read(fixture, conversationId)).output)
    assert.deepEqual(await reply(fixture, token), { outputPreview: 'Sent to the customer.' })
    const sends = fixture.meta.callsTo('sendText')
    assert.equal(sends.length, 1)
    assert.equal((sends[0]!.input as { humanAgent: boolean }).humanAgent, false, 'an agent never uses the 7 days')
    const outbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'outbound' } })
    assert.deepEqual([outbound.authorAgentId, outbound.authorUserId, outbound.deliveryState],
      [fixture.agentId, null, 'sent'])
    assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'inbound', repliedAt: null } }), 0)
    assert.equal((await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })).state,
      'waiting_on_customer')
  })
})

databaseTest('a replayed tool call sends once: its key is the run and the call', async () => {
  await withClients(async (fixture) => {
    const conversationId = await openConversation(fixture)
    const token = tokenOf((await read(fixture, conversationId)).output)
    const runId = randomUUID()
    const toolCallId = `call_${randomUUID()}`
    const first = await reply(fixture, token, fixture.toolContext({ runId, toolCallId }))
    const again = await reply(fixture, token, fixture.toolContext({ runId, toolCallId }))
    assert.deepEqual([first, again], [{ outputPreview: 'Sent to the customer.' }, { outputPreview: 'Sent to the customer.' }])
    assert.equal(fixture.meta.callsTo('sendText').length, 1)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { conversationId, kind: 'outbound' } }), 1)
  })
})

databaseTest('the ninth automatic reply in an hour is refused, pauses the conversation and tells a person once', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const conversationId = await openConversation(fixture)
    const stream = await prisma.commsConversationStream.findFirstOrThrow({ where: { conversationId } })
    await prisma.commsMessage.createMany({ data: Array.from({ length: 8 }, (_, index) => ({
      conversationId, streamId: stream.streamId, kind: 'outbound' as const, body: `Odpověď ${index + 1}`,
      authorAgentId: fixture.agentId, occurredAt: new Date(Date.now() - 20 * 60_000), deliveryState: 'sent' as const,
      createdAt: new Date(Date.now() - 20 * 60_000),
    })) })
    const token = tokenOf((await read(fixture, conversationId)).output)
    assert.equal(await refusal(reply(fixture, token, fixture.toolContext({ conversationId }))), CLIENTS_PAUSED_AT_LIMIT)
    assert.equal(fixture.meta.callsTo('sendText').length, 0)
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    assert.equal(conversation.automationPausedReason, 'limit')
    const alerts = await alertsFor(prisma, conversationId)
    assert.deepEqual(alerts.map((alert) => alert.payload), [{
      reason: 'auto_replies_paused', conversationId, revision: conversation.revision, agentId: fixture.agentId,
    }])
  })
})

databaseTest('handing over writes the note, the pause, the activity and one alert — once', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const conversationId = await openConversation(fixture)
    const reason = 'Zákazník chce vrátit peníze za objednávku 1182 — refund needs a person'
    const handed = await runClientsHandoverTool(fixture.toolContext({ conversationId }), { reason })
    assert.match(handed.outputPreview, /^Handed to a person\./)
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: conversationId } })
    assert.deepEqual([conversation.automationPausedReason, conversation.automationPausedDetail, conversation.state],
      ['agent', reason, 'needs_reply'])
    const note = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'note' } })
    assert.deepEqual([note.body, note.authorAgentId, note.authorUserId], [reason, fixture.agentId, null])
    const activity = await prisma.commsActivity.findFirstOrThrow({ where: { conversationId, kind: 'automation_paused' } })
    assert.deepEqual([activity.actorAgentId, activity.actorUserId, activity.detail], [fixture.agentId, null, { reason: 'agent' }])
    assert.deepEqual((await alertsFor(prisma, conversationId)).map((alert) => alert.payload), [{
      reason: 'agent_needs_help', conversationId, revision: conversation.revision, agentId: fixture.agentId,
    }])

    const again = await runClientsHandoverTool(fixture.toolContext({ conversationId }), { reason })
    assert.equal(again.outputPreview, 'A person is already handling this conversation.')
    assert.equal(await prisma.commsMessage.count({ where: { conversationId, kind: 'note' } }), 1)
    assert.equal((await alertsFor(prisma, conversationId)).length, 1)
  })
})
