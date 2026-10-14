import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { drainPendingThreadMessages } from '@nessie/db'
import { parseInboundEmail } from '@nessie/agent-mail'
import {
  AuthorizedActionContextSchema, CLIENTS_REPLY_PURPOSE, CardPostToolInputSchema, CommsAgentWakeJobPayloadSchema,
} from '@nessie/schemas'
import { CommsQuestionError, prepareCommsQuestionAnswer, setCommsEndpointAgentAccess } from '@nessie/team-admin'
import { withEmail, message, conversationOf, type MailFixture } from '../../worker/test/db/clients-email-fixture.js'
import { withSmtp } from '../../worker/test/db/clients-email-smtp-fixture.js'
import { runClientsAskTool } from '../../worker/src/run/pa-tools/clients-question.js'
import { runClientsReadTool, runClientsReplyTool } from '../../worker/src/run/pa-tools/clients-tools.js'
import { wakeClientsConversation } from '../../worker/src/control/clients-reply-run.js'
import { queueClientsReplyRun } from '../../worker/src/control/clients-reply-run.js'
import { rerenderClientsReplyKickoff } from '../../worker/src/control/clients-reply-kickoff.js'
import { evaluateClientsSendGate } from '../../worker/src/run/execute/clients-send-gate.js'
import { runKbPageReadTool } from '../../worker/src/run/pa-tools/knowledge.js'
import { runCardPostTool } from '../../worker/src/run/pa-tools/cards.js'
import type { RunContext } from '../../worker/src/run/execute/types.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import type { RouteDeps } from '../src/routes/types.js'
import { consumeQuestionAnswerWake } from './clients-question-wake-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const origin = 'http://localhost:5455'
const receipt = async (context: ReturnType<MailFixture['toolContext']>) => {
  const read = await runClientsReadTool(context, {})
  const token = /replyToken: (\S+)/.exec(read.outputPreview)?.[1]
  assert.ok(token)
  return token
}

const withQuestion = (run: (fixture: Awaited<ReturnType<typeof setup>>) => Promise<void>) => withEmail(async (mail) => {
  const fixture = await setup(mail)
  try { await run(fixture) } finally {
    await fixture.app.close()
    const questions = await mail.prisma.commsQuestion.findMany({
      where: { agentId: mail.agentId }, select: { id: true },
    })
    await mail.prisma.queueJob.deleteMany({ where: { idempotencyKey: {
      in: questions.map(row => `clients-question-answer:${row.id}`),
    } } })
    await mail.prisma.user.delete({ where: { id: fixture.staff.id } })
  }
})

const setup = async (mail: MailFixture) => {
  const { prisma, organizationId, teamId, agentId, endpointId, memberId } = mail
  const project = await prisma.project.create({ data: { organizationId, teamId, name: 'Book catalogue' } })
  const channel = await prisma.channel.create({ data: { organizationId, teamId, projectId: project.id,
    label: 'Book questions', slug: 'book-questions', visibility: 'public', agentBindings: { create: { agentId } } } })
  await setCommsEndpointAgentAccess(prisma, { organizationId, endpointId, agentId, actorUserId: memberId,
    mode: 'draft', questionChannelId: channel.id })
  await mail.activate()
  await prisma.mailboxConnection.update({ where: { id: mail.mailboxId }, data: { mailAutomationSettings: {} } })
  const incoming = message({ body: 'Máte podepsanou Babičku? pls check ty', from: 'book-customer@example.test' })
  await mail.sync([incoming])
  const conversation = await conversationOf(mail)
  const initialRun = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: conversation.agentThreadId! } })
  const room = await prisma.channel.findUniqueOrThrow({ where: { id: (await prisma.commsEndpoint.findUniqueOrThrow({
    where: { id: endpointId },
  })).roomChannelId! } })
  const contextFor = (runId: string) => {
    const context = mail.toolContext({ conversationId: conversation.id, runId })
    context.channel = { ...room, owningTeamId: teamId } as typeof context.channel
    context.actorContext = AuthorizedActionContextSchema.parse({ ...context.actorContext,
      tenant: { ...context.actorContext.tenant, teamId } })
    context.run.threadId = initialRun.threadId!
    context.runContext = { ...context.runContext, agent: { id: agentId, agentKind: 'shared' }, channel: context.channel,
      boundAgentIds: [agentId], run: context.run, consumedSources: context.consumedSources } as unknown as RunContext
    return context
  }
  const context = contextFor(initialRun.id)
  const staff = await prisma.user.create({ data: { displayName: 'Colleague', email: `${randomUUID()}@example.test`,
    organizationMembers: { create: { organizationId, role: 'member' } },
    teamMembers: { create: { teamId } } } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: staff.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId, projectId: project.id }, actionContext: { requestId: randomUUID() } })
  const app = Fastify({ logger: false })
  const routeDeps = { ...createRequestHelpers(prisma), prisma, config: { mode: 'local' },
    allowedCorsOrigins: new Set([origin]), parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true, requireUserActor: () => true, requireActorContext: () => actor,
    dashboardCredentials: {}, mcpSecretStore: {}, messageMemoryCaptureConfig: null,
    realtimeHub: { publishWs: async () => undefined },
  } as unknown as RouteDeps & { dashboardCredentials: never }
  registerAgentCardRoutes(app, routeDeps)
  registerCustomerCommsEndpointAgentRoutes(app, routeDeps)
  const ask = async () => {
    const result = await runClientsAskTool(context, { replyToken: await receipt(context),
      question: 'Máme podepsanou Babičku skladem? Odpověď je pro tohoto zákazníka.' })
    return JSON.parse(result.outputPreview) as { cardId: string }
  }
  const share = (cardId: string, answer = 'Jo, jeden podepsaný výtisk máme. rezervujem ho, np 🙂') => app.inject({
    method: 'POST', url: `/api/agent-cards/${cardId}/respond`, headers: { origin },
    payload: { actionKey: 'share_answer', values: { answer } },
  })
  return { ...mail, project, channel, staff, actor, app, initialRun, context,
    contextFor, conversation, incoming, ask, share }
}

databaseTest('unknown customer answer preserves document provenance, shares only intentional staff words and sends once', async () => {
  await withQuestion(async f => {
    const { prisma, context, conversation, agentId } = f
    const space = await prisma.knowledgeSpace.create({ data: { organizationId: f.organizationId,
      teamId: f.teamId, projectId: f.project.id, createdBy: f.memberId, name: 'Book catalogue', visibility: 'project' } })
    const document = await prisma.knowledgePage.create({ data: { organizationId: f.organizationId,
      projectId: f.project.id, spaceId: space.id, createdBy: f.memberId, title: 'Signed books', status: 'published',
      versions: { create: { versionNumber: 1, authorType: 'user', authorId: f.memberId,
        body: '<p>Signed-copy stock is not tracked here. Ask the books team.</p>' } } }, include: { versions: true } })
    await prisma.knowledgePage.update({ where: { id: document.id },
      data: { publishedVersionId: document.versions[0]!.id } })
    const lookup = await runKbPageReadTool(context, { pageId: document.id })
    assert.ok(lookup.outputPreview.includes('Signed-copy stock is not tracked here'), lookup.outputPreview)
    const { cardId } = await f.ask()
    assert.equal((await f.ask()).cardId, cardId, 'a repeated question reuses its exact card')
    assert.equal(await prisma.commsQuestion.count({ where: { conversationId: conversation.id } }), 1)
    assert.ok(await prisma.runBasisScope.findFirst({ where: { runId: f.initialRun.id,
      scopeType: 'project', scopeId: f.project.id } }), 'the original document provenance remains durable')
    const gate = await evaluateClientsSendGate(prisma, context.runContext!, { purpose: CLIENTS_REPLY_PURPOSE,
      args: { replyToken: await receipt(context) } })
    assert.equal(gate.required, true, 'the original protected project read never gains question-answer authority')
    assert.ok(gate.externalSources.some(scope => scope.scopeType === 'project' && scope.scopeId === f.project.id))
    await assert.rejects(runClientsReplyTool(context, { replyToken: await receipt(context), text: 'Unverified answer' }),
      /Wait for the colleague/)
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })
    const presented = await f.app.inject({ method: 'GET', url: `/api/agent-cards/${cardId}` })
    assert.equal(presented.statusCode, 200, presented.body)
    assert.equal(JSON.parse(presented.body).data.clientsQuestion, true)
    assert.equal(await prisma.commsEndpointGrant.count({ where: { endpointId: f.endpointId, userId: f.staff.id } }), 0,
      'the intentional answer does not require or grant broad Clients conversation access')
    const noOrigin = await f.app.inject({ method: 'POST', url: `/api/agent-cards/${cardId}/respond`,
      payload: { actionKey: 'share_answer', values: { answer: 'Untrusted submission' } } })
    assert.equal(noOrigin.statusCode, 403)
    await prisma.message.create({ data: { threadId: card.threadId, role: 'user', userId: f.staff.id,
      content: 'btw ten soukromej dodavatel zase zmenil cenu lol', rootMessageId: card.messageId } })
    assert.equal(await prisma.commsMessage.count({ where: { conversationId: conversation.id, kind: 'note' } }), 0)
    assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })).status, 'open')
    const results = await Promise.all([f.share(cardId), f.share(cardId)])
    assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409])
    assert.equal(await prisma.commsMessage.count({ where: { conversationId: conversation.id, kind: 'note' } }), 1)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `clients-question-answer:${
      (await prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })).id}` } }), 1)
    const note = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id, kind: 'note' } })
    assert.ok(note.body.includes('Jo, jeden podepsaný výtisk máme.'))
    assert.ok(!note.body.includes('soukromej dodavatel'), 'incidental staff chatter is never released')
    const question = await prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
    const answerWake = await prisma.queueJob.findUniqueOrThrow({ where: {
      idempotencyKey: `clients-question-answer:${question.id}`,
    } })
    const answerPayload = CommsAgentWakeJobPayloadSchema.parse(answerWake.payload)
    assert.equal(answerPayload.questionAnswerId, question.id)
    await consumeQuestionAnswerWake(prisma, answerWake.id)
    assert.ok(await prisma.runThreadPendingMessage.findFirst({ where: {
      agentId, threadId: f.initialRun.threadId!,
    } }), 'a real queued staff answer survives while the original customer run still owns its slot')
    await prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    const resumedId = await drainPendingThreadMessages(prisma, { agentId, threadId: f.initialRun.threadId! })
    assert.ok(resumedId)
    const resumed = await prisma.run.findUniqueOrThrow({ where: { id: resumedId } })
    assert.equal((await prisma.commsQuestion.findUniqueOrThrow({ where: { id: question.id } }))
      .answerKickoffMessageId, resumed.triggerMessageId, 'the exact server-created wake owns answer reply authority')
    assert.deepEqual(await wakeClientsConversation(prisma, answerPayload), { kind: 'folded' },
      'redelivery cannot bind another fresh run to the answer')
    assert.equal(resumed.continuationOfRunId, null, 'a fresh customer wake never borrows the old document checkpoint')
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `run:batch:${resumedId}` } })
    assert.equal(AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
      .actionContext.purpose, CLIENTS_REPLY_PURPOSE)
    const answering = f.contextFor(resumedId)
    const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: resumed.triggerMessageId! } })
    const prompt = await rerenderClientsReplyKickoff(prisma, { messageId: kickoff.id, metadata: kickoff.metadata,
      agentId, threadId: resumed.threadId! })
    assert.match(prompt!, /fresh question-answer wake.*without another Send/,
      'the actual rerendered Draft kickoff must tell the model about its narrow Share-answer authority')
    assert.ok(!prompt!.includes('A person approves your proposed reply'), 'ordinary Draft advice cannot contradict this scope')
    const read = await runClientsReadTool(answering, {})
    assert.ok(read.outputPreview.includes('Jo, jeden podepsaný výtisk máme.'))
    assert.deepEqual(answering.consumedSources!.list(), [{ scopeType: 'team', scopeId: f.teamId }])
    const token = await receipt(answering)
    assert.equal((await evaluateClientsSendGate(prisma, answering.runContext!, {
      purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: token },
    })).required, false)
    const protectedAnswering = f.contextFor(resumedId)
    const protectedRead = await runKbPageReadTool(protectedAnswering, { pageId: document.id })
    assert.ok(protectedRead.outputPreview.includes('Signed-copy stock is not tracked here'))
    assert.equal((await evaluateClientsSendGate(prisma, protectedAnswering.runContext!, {
      purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: token },
    })).reason, 'external_disclosure', 'Share answer never releases new arbitrary project material')
    await assert.rejects(runClientsReplyTool(protectedAnswering, {
      replyToken: token, text: 'Unreviewed project material',
    }), /could not be sent/)
    await withSmtp(async (send, received) => {
      answering.commsMailboxSend = send
      const args = { replyToken: token, text: 'Ano, podepsaný výtisk je skladem a rezervujeme jej pro vás.' }
      assert.equal((await runClientsReplyTool(answering, args)).outputPreview, 'Sent to the customer.')
      await runClientsReplyTool(answering, args)
      assert.equal(received.length, 1)
      const sent = await parseInboundEmail(received[0]!)
      assert.ok(sent.toAddresses.includes('book-customer@example.test'))
      assert.ok(received[0]!.includes(`From: ${f.address}`))
      assert.ok(received[0]!.includes(`In-Reply-To: <${f.incoming.messageId}>`))
    })
  })
})

databaseTest('simultaneous customer questions release each answer only into its own customer conversation', async () => {
  await withQuestion(async f => {
    const second = await f.prisma.commsConversation.create({ data: { organizationId: f.organizationId,
      topic: 'Another customer', streams: { create: { stream: { create: { endpointId: f.endpointId,
        externalStreamId: randomUUID(), customerAddress: 'second-customer@example.test', subject: 'Second book' } } } } },
    include: { streams: true } })
    const inbound = await f.prisma.commsMessage.create({ data: { conversationId: second.id,
      streamId: second.streams[0]!.streamId, kind: 'inbound', body: 'is the other book signed??',
      rfcMessageId: `${randomUUID()}@example.test`, occurredAt: new Date(Date.now() + 2000) } })
    await f.prisma.$transaction(tx => queueClientsReplyRun(tx, { organizationId: f.organizationId,
      endpointId: f.endpointId, conversationId: second.id, streamId: inbound.streamId!, messageId: inbound.id }))
    const secondRun = await f.prisma.run.findFirstOrThrow({ where: { agentId: f.agentId,
      thread: { commsConversation: { id: second.id } } } })
    const context = f.contextFor(secondRun.id)
    context.run.threadId = secondRun.threadId!
    context.runContext!.run.threadId = secondRun.threadId!
    context.runContext!.commsConversationId = second.id
    const [firstCard, secondPosted] = await Promise.all([f.ask(), runClientsAskTool(context, {
      replyToken: await receipt(context), question: 'Can we sell a signed copy of this second book?' })])
    const secondCard = JSON.parse(secondPosted.outputPreview) as { cardId: string }
    assert.notEqual(firstCard.cardId, secondCard.cardId)
    const answers = await Promise.all([f.share(firstCard.cardId, 'První kniha je skladem.'),
      f.share(secondCard.cardId, 'second one is out rn, sry')])
    assert.deepEqual(answers.map(answer => answer.statusCode), [200, 200], answers.map(answer => answer.body).join('\n'))
    const firstNote = await f.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: f.conversation.id, kind: 'note' } })
    const secondNote = await f.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: second.id, kind: 'note' } })
    assert.ok(firstNote.body.includes('První kniha je skladem.'))
    assert.ok(!firstNote.body.includes('second one'))
    assert.ok(secondNote.body.includes('second one is out rn, sry'))
    assert.ok(!secondNote.body.includes('První kniha'))
  })
})

for (const revoked of ['binding', 'target', 'manager', 'role', 'staff', 'customer', 'new_message'] as const) databaseTest(
  `sharing refuses a revoked ${revoked} without writing a note or waking the customer`, async () => {
    await withQuestion(async f => {
      const { cardId } = await f.ask()
      if (revoked === 'binding') await f.prisma.agentBinding.deleteMany({ where: { channelId: f.channel.id, agentId: f.agentId } })
      if (revoked === 'target') await f.prisma.channel.update({ where: { id: f.channel.id }, data: { archivedAt: new Date() } })
      if (revoked === 'manager') await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.endpointId, userId: f.memberId } })
      if (revoked === 'role') await f.grant('on_request', f.endpointId)
      if (revoked === 'staff') await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teamId, userId: f.staff.id } } })
      if (revoked === 'customer') await f.prisma.commsStream.updateMany({ where: { endpointId: f.endpointId },
        data: { customerAddress: 'different-customer@example.test' } })
      if (revoked === 'new_message') {
        await f.sync([f.incoming, message({ body: 'Actually cancel that; I need a different book.',
          from: 'book-customer@example.test', receivedAt: new Date().toISOString(),
          arrivedAt: new Date(Date.now() + 5000).toISOString() })])
      }
      const refused = await f.share(cardId)
      assert.ok([404, 409].includes(refused.statusCode), refused.body)
      assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id, kind: 'note' } }), 0)
      assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })).status, 'open')
      if (revoked === 'new_message') {
        const fresh = await f.ask()
        assert.notEqual(fresh.cardId, cardId, 'a newer customer request gets its own fresh question')
        assert.equal((await f.share(fresh.cardId, 'The different book is available.')).statusCode, 200)
      }
    })
  })

databaseTest('the signed-in mailbox manager sets the exact project target through the canonical UI route', async () => {
  await withQuestion(async f => {
    Object.assign(f.actor.actor, { actorId: f.memberId, roles: ['owner'] })
    const save = () => f.app.inject({ method: 'PUT',
      url: `/api/comms/endpoints/${f.endpointId}/agents/${f.agentId}`, headers: { origin },
      payload: { mode: 'draft', questionChannelId: f.channel.id } })
    const saved = await save()
    assert.equal(saved.statusCode, 200, saved.body)
    const selected = await f.prisma.commsEndpointAgentAccess.findUniqueOrThrow({
      where: { endpointId_agentId: { endpointId: f.endpointId, agentId: f.agentId } } })
    assert.equal(selected.questionChannelId, f.channel.id)
    await f.prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: f.organizationId, userId: f.memberId } }, data: { deactivatedAt: new Date() } })
    assert.equal((await save()).statusCode, 404, 'stored request roles cannot restore revoked current manager authority')
    assert.equal((await f.prisma.commsEndpointAgentAccess.findUniqueOrThrow({ where: { id: selected.id } }))
      .questionRevision, selected.questionRevision, 'refusal does not revise the selected target')
  })
})

for (const credential of ['agentCredentialId', 'agentId'] as const) databaseTest(
  `a user actor carrying ${credential} cannot release a colleague answer through HTTP or the service`, async () => {
    await withQuestion(async f => {
      const { cardId } = await f.ask()
      Object.assign(f.actor.actionContext, { [credential]: randomUUID() })
      const refused = await f.share(cardId)
      assert.equal(refused.statusCode, 403, refused.body)
      await assert.rejects(prepareCommsQuestionAnswer(f.prisma, { cardId, channelId: f.channel.id, actor: f.actor }),
        error => error instanceof CommsQuestionError && error.httpStatus === 409)
      assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id, kind: 'note' } }), 0)
      const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
      assert.equal(question.answeredAt, null)
      assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `clients-question-answer:${question.id}` } }), 0)
      assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })).status, 'open')
    })
  })

for (const status of ['unavailable', 'denied'] as const) databaseTest(
  `the under-lock answerer ${status} decision refuses before notes and wakes`, async () => {
    await withQuestion(async f => {
      const { cardId } = await f.ask()
      const share = await prepareCommsQuestionAnswer(f.prisma,
        { cardId, channelId: f.channel.id, actor: f.actor }, async (tx, principal, proof) => {
          assert.notEqual(tx, f.prisma, 'the answerer decision is revalidated inside the transaction')
          assert.equal(principal.userId, f.staff.id)
          assert.ok(proof && 'preparedUoaRead' in proof)
          return { status }
        })
      await assert.rejects(f.prisma.$transaction(tx => share(tx, 'An answer that must not be released.')),
        error => error instanceof CommsQuestionError && error.httpStatus === (status === 'unavailable' ? 503 : 409))
      assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id, kind: 'note' } }), 0)
      const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
      assert.equal(question.answeredAt, null)
      assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `clients-question-answer:${question.id}` } }), 0)
      assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })).status, 'open')
    })
  })

databaseTest('an ordinary run and a Share-style card cannot borrow the exact customer answer receipt', async () => {
  await withQuestion(async f => {
    const { cardId } = await f.ask()
    const real = await f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })
    const fakeResult = await runCardPostTool(f.context, { card: real.spec, wait: false })
    const fake = JSON.parse(fakeResult.outputPreview) as { cardId: string; messageId: string }
    assert.equal((await f.prisma.agentCard.findUniqueOrThrow({
      where: { id: fake.cardId },
    })).clientsQuestionCard, false)
    assert.equal(await f.prisma.commsQuestion.count({
      where: { cardId: fake.cardId },
    }), 0)
    const staffActor = { ...f.actor.actor }
    Object.assign(f.actor.actor, { actorId: f.memberId, roles: ['owner'] })
    const ordinaryPress = await f.share(fake.cardId, 'jo jasne, posli to')
    assert.equal(ordinaryPress.statusCode, 200, ordinaryPress.body)
    Object.assign(f.actor.actor, staffActor)
    assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id, kind: 'note' } }), 0,
      'ordinary card responses never release customer answer content')
    assert.equal((await f.share(cardId)).statusCode, 200)
    const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
    const wake = await f.prisma.queueJob.findUniqueOrThrow({ where: {
      idempotencyKey: `clients-question-answer:${question.id}`,
    } })
    await wakeClientsConversation(f.prisma, CommsAgentWakeJobPayloadSchema.parse(wake.payload))
    await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    const authorizedId = await drainPendingThreadMessages(f.prisma, {
      agentId: f.agentId, threadId: f.initialRun.threadId!,
    })
    assert.ok(authorizedId)
    const authorized = f.contextFor(authorizedId)
    const token = await receipt(authorized)
    const generic = await f.prisma.run.create({ data: { agentId: f.agentId,
      threadId: f.initialRun.threadId, triggerMessageId: fake.messageId, status: 'running' } })
    const borrowed = f.contextFor(generic.id)
    assert.equal((await evaluateClientsSendGate(f.prisma, borrowed.runContext!, {
      purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: token },
    })).required, true, 'the same signed customer receipt is not a bound Share-answer wake')
    let sent = 0
    borrowed.commsMailboxSend = async () => { sent += 1 }
    await assert.rejects(runClientsReplyTool(borrowed, { replyToken: token, text: 'Borrowed answer' }), /could not be sent/)
    assert.equal(sent, 0)
    const exactKickoff = await f.prisma.run.findUniqueOrThrow({ where: { id: authorizedId } })
    const cloned = await f.prisma.run.create({ data: { agentId: f.agentId, threadId: f.initialRun.threadId,
      triggerMessageId: exactKickoff.triggerMessageId, status: 'running' } })
    const cloneContext = f.contextFor(cloned.id)
    assert.equal((await evaluateClientsSendGate(f.prisma, cloneContext.runContext!, {
      purpose: CLIENTS_REPLY_PURPOSE, args: { replyToken: token },
    })).required, true, 'a second ordinary run cannot reuse even the original kickoff pointer')
  })
})

for (const revoked of ['binding', 'target', 'manager', 'role', 'staff', 'customer', 'new_message'] as const) databaseTest(
  `a queued Share-answer reply rechecks revoked ${revoked} before transport`, async () => {
    await withQuestion(async f => {
      const { cardId } = await f.ask()
      assert.equal((await f.share(cardId)).statusCode, 200)
      const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
      const wake = await f.prisma.queueJob.findUniqueOrThrow({ where: {
        idempotencyKey: `clients-question-answer:${question.id}`,
      } })
      await wakeClientsConversation(f.prisma, CommsAgentWakeJobPayloadSchema.parse(wake.payload))
      await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
      const runId = await drainPendingThreadMessages(f.prisma, { agentId: f.agentId, threadId: f.initialRun.threadId! })
      assert.ok(runId)
      const context = f.contextFor(runId)
      const token = await receipt(context)
      if (revoked === 'binding') await f.prisma.agentBinding.deleteMany({ where: { channelId: f.channel.id, agentId: f.agentId } })
      if (revoked === 'target') await f.prisma.channel.update({ where: { id: f.channel.id }, data: { archivedAt: new Date() } })
      if (revoked === 'manager') await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.endpointId, userId: f.memberId } })
      if (revoked === 'role') await f.grant('on_request', f.endpointId)
      if (revoked === 'staff') await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teamId, userId: f.staff.id } } })
      if (revoked === 'customer') await f.prisma.commsStream.updateMany({ where: { endpointId: f.endpointId },
        data: { customerAddress: 'different-customer@example.test' } })
      if (revoked === 'new_message') await f.sync([f.incoming, message({ from: 'book-customer@example.test',
        body: 'actually a different question now', receivedAt: new Date().toISOString(),
        arrivedAt: new Date(Date.now() + 5000).toISOString() })])
      let sent = 0
      context.commsMailboxSend = async () => { sent += 1 }
      await assert.rejects(runClientsReplyTool(context, { replyToken: token, text: 'The released answer' }))
      assert.equal(sent, 0)
      assert.equal(await f.prisma.commsMessage.count({ where: {
        conversationId: f.conversation.id, kind: 'outbound',
      } }), 0)
    })
  })

test('generic card arguments cannot manufacture trusted customer-question bindings', () => {
  assert.equal(CardPostToolInputSchema.safeParse({ clientsQuestionCard: true, card: { schemaVersion: 1,
    title: 'Forged', blocks: [{ type: 'text', markdown: 'Forged customer question' }],
    actions: [{ key: 'share_answer', label: 'Share answer', style: 'primary', submits: true }] }, wait: false }).success, false)
})
