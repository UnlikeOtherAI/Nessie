import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { ModelConfigSchema } from '@nessie/config'
import type { ModelClient, ModelOptions, ModelMessage } from '@nessie/runtime'
import {
  BASIC_CATALOG_ID, CHAT_CARD_TEXT_COMPONENT, CHAT_CATALOG_ID, ChatSurfaceSchema, createChatSurface, parseThreadId,
  readChatComponents, type AuthorizedActionContext,
} from '@nessie/schemas'
import { modelPairKey } from '@nessie/team-admin'

import { registerThreadCardTextRoute } from '../src/routes/thread-card-text.js'
import { registerThreadReplyRoutes } from '../src/routes/thread-replies.js'
import type { ThreadMessageRecord } from '../src/contracts/messaging.js'
import { cardTextSource } from '../src/services/message-card-text-source.js'
import { cheapestCardModel, estimateCardTextInputTokens } from '../src/services/message-card-text.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const displayOnlyMetadata = {
  cardTextPresentation: { version: 1, cards: [{
    title: 'Demo delivery',
    fields: [
      { label: 'Previous day', value: 'Thursday' },
      { label: 'New day', value: 'Friday' },
      { label: 'Action required', value: false },
    ],
  }] },
}

test('the canonical assistant surface carries semantic-only cards without duplicating a visual card', () => {
  const id = randomUUID()
  const threadId = randomUUID()
  const semantic = createChatSurface(id, displayOnlyMetadata, threadId, 'assistant')
  assert.equal(ChatSurfaceSchema.parse(semantic).createSurface.components[1]?.component, CHAT_CARD_TEXT_COMPONENT)
  assert.deepEqual(readChatComponents(semantic, id, threadId), [])
  assert.equal(createChatSurface(id, displayOnlyMetadata, threadId, 'user'), undefined)
  const withVisual = createChatSurface(id, {
    ...displayOnlyMetadata,
    uiCards: [{ kind: 'integration', status: 'completed', title: 'Demo delivery' }],
  }, threadId, 'assistant')
  assert.deepEqual(readChatComponents(withVisual, id, threadId), ['IntegrationResults'])
})

test('a forward top-level widget can explain the visible message without reading opaque presentation values', () => {
  const id = randomUUID()
  const threadId = randomUUID()
  const message = { id, threadId, role: 'assistant', content: 'The delivery moved to Friday.',
    chatSurface: { version: '1.0', createSurface: {
      catalogId: CHAT_CATALOG_ID, surfaceId: `message/${id}`,
      dataModel: { source: { messageId: id, threadId }, opaque: 'PRIVATE_STRUCTURED_VALUE' },
      components: [
        { id: 'root', component: 'Column', '@catalogId': BASIC_CATALOG_ID, children: ['FutureWidget'] },
        { id: 'FutureWidget', component: 'FutureWidget', source: { '@path': '/source' } },
      ],
    } },
  } as unknown as ThreadMessageRecord
  const source = cardTextSource(message)
  assert.match(source ?? '', /The delivery moved to Friday/u)
  assert.doesNotMatch(source ?? '', /PRIVATE_STRUCTURED_VALUE|FutureWidget/u)
  assert.equal(cardTextSource({ ...message, content: '' }), null)
  assert.equal(cardTextSource({ ...message, threadId: parseThreadId(randomUUID()) }), null)
})

test('card text uses the lowest actual estimated cost of selectable model pairs', () => {
  const offers = [
    { model: 'low', provider: 'openai', selectable: true },
    { model: 'medium', provider: 'openai', selectable: true },
    { model: 'unknown', provider: 'openai', selectable: true },
    { model: 'private', provider: 'openai', selectable: false },
  ]
  const prices = new Map([
    [modelPairKey('openai', 'low'), { inputPerMillion: 4, outputPerMillion: 1 }],
    [modelPairKey('openai', 'medium'), { inputPerMillion: 1, outputPerMillion: 1 }],
    [modelPairKey('openai', 'unknown'), { inputPerMillion: null, outputPerMillion: 0 }],
    [modelPairKey('openai', 'private'), { inputPerMillion: 0, outputPerMillion: 0 }],
  ])
  assert.equal(cheapestCardModel(offers, prices, 2_000)?.model, 'medium')
  assert.equal(cheapestCardModel(offers, new Map(), 2_000)?.model, 'low')
  assert.equal(cheapestCardModel(offers.slice(3), prices, 2_000), null)
})

test('the price quote weighs estimated prompt tokens against the output reservation', () => {
  const offers = [
    { model: 'cheap-output', provider: 'openai', selectable: true },
    { model: 'cheap-input', provider: 'openai', selectable: true },
  ]
  const prices = new Map([
    [modelPairKey('openai', 'cheap-output'), { inputPerMillion: 4, outputPerMillion: 0.1 }],
    [modelPairKey('openai', 'cheap-input'), { inputPerMillion: 1, outputPerMillion: 8 }],
  ])
  const ascii = 'x'.repeat(1_500)
  const asciiEstimate = estimateCardTextInputTokens([{ content: ascii }])
  const unicodeEstimate = estimateCardTextInputTokens([{ content: 'é'.repeat(1_500) }])
  assert.equal(cheapestCardModel(offers, prices, asciiEstimate)?.model, 'cheap-output')
  assert.equal(cheapestCardModel(offers, prices, unicodeEstimate)?.model, 'cheap-input')
  assert.equal(cheapestCardModel(offers, prices, Buffer.byteLength(ascii))?.model, 'cheap-input')
})

dbTest('the thread endpoint explains scoped card facts and coalesces calls for current evidence', async t => {
  const prisma = new PrismaClient()
  const { id: organizationId } = await prisma.organization.create({ data: { name: `cards-${randomUUID()}` } })
  const { id: projectId } = await prisma.project.create({ data: { organizationId, name: 'Cards' } })
  const { id: teamId } = await prisma.team.create({ data: { projectId, name: 'Cards' } })
  const { id: userId } = await prisma.user.create({ data: { email: `card-text-${randomUUID()}@example.com` } })
  const { id: channelId } = await prisma.channel.create({ data: {
    organizationId, projectId, teamId, label: 'Cards', slug: `cards-${randomUUID()}`, visibility: 'private',
    members: { create: { userId } },
  } })
  const { id: threadId } = await prisma.thread.create({ data: { channelId } })
  const { id: messageId } = await prisma.message.create({ data: {
    threadId, role: 'assistant', content: '',
    metadata: {
      hiddenRunNotes: 'Do not include internal instructions or model traces.',
      uiCards: [{
        kind: 'integration', title: 'Demo delivery', status: 'completed', summary: 'The delivery date changed.',
        fields: [{ label: 'Old day', value: 'Thursday' }, { label: 'New day', value: 'Friday' },
          { label: 'Password', value: 'unrecognizable secret' }],
        actions: [{ label: 'Open record', href: 'https://example.com/details?token=PRIVATE_LINK' }],
      }, {
        version: '1.0',
        createSurface: {
          catalogId: BASIC_CATALOG_ID, surfaceId: 'dispatch-note',
          components: [
            { id: 'root', component: 'Column', children: ['note', 'future'] },
            { id: 'note', component: 'Text', text: { '@path': '/delivery' } },
            { id: 'future', component: 'FutureWidget', text: { '@path': '/unused' } },
          ],
          dataModel: {
            delivery: 'Deliver to the west entrance.',
            unused: { private: 'PRIVATE_UNUSED_DATA_BINDING' },
          },
        },
      }],
      webSearch: {
        schemaVersion: 1, provider: 'test', query: 'Demo delivery', page: 1, count: 1, results: [],
        answer: 'No action is required.', hasMore: false,
      },
    },
  } })
  const { id: plainMessageId } = await prisma.message.create({ data: {
    threadId, role: 'assistant', content: 'Just text.',
  } })
  const { id: futureMessageId } = await prisma.message.create({ data: {
    threadId, role: 'assistant', content: '',
    metadata: {
      futureWidget: { internalState: { authToken: 'PRIVATE_INVISIBLE_WIDGET_STATE' } },
      ...displayOnlyMetadata,
    },
  } })
  const { id: opaqueMessageId } = await prisma.message.create({ data: {
    threadId, role: 'assistant', content: 'The demo delivery is due Friday.',
    metadata: { uiCards: [{ version: '1.0', createSurface: {
      catalogId: BASIC_CATALOG_ID, surfaceId: 'opaque-only',
      dataModel: { hidden: 'PRIVATE_OPAQUE_TEXT' },
      components: [{ id: 'root', component: 'FutureWidget', text: { '@path': '/hidden' } }],
    } }] },
  } })
  t.after(async () => {
    await prisma.message.deleteMany({ where: { threadId } })
    await prisma.thread.delete({ where: { id: threadId } })
    await prisma.channel.delete({ where: { id: channelId } })
    await prisma.team.delete({ where: { id: teamId } })
    await prisma.project.delete({ where: { id: projectId } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.delete({ where: { id: userId } })
    await prisma.$disconnect()
  })

  const actor = {
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId, teamId, projectId },
  } as AuthorizedActionContext
  const requests: Array<{ prompt: string; options?: ModelOptions }> = []
  let answer = 'The demo delivery moved from Thursday to Friday. No action is required.'
  const fakeClient = () => ({
    close() {},
    async chatJson(messages: ModelMessage[], options?: ModelOptions) {
      requests.push({ prompt: messages.map(message => message.content).join('\n'), options })
      // Only the first generation needs to overlap the request from the other replica.
      if (requests.length === 1) await setTimeout(400)
      return { text: answer }
    },
  }) as ModelClient
  const makeApp = () => {
    const app = Fastify()
    const deps = {
      prisma, config: { model: ModelConfigSchema.parse({
        modelName: 'card-fixture', provider: 'openai', apiKey: 'fixture',
      }) }, ledgerIdentity: null, requireActorContext: () => actor, requireUserActor: () => true,
    } as unknown as Parameters<typeof registerThreadCardTextRoute>[1]
    registerThreadCardTextRoute(app, deps, fakeClient)
    registerThreadReplyRoutes(app, deps)
    t.after(() => app.close())
    return app
  }
  const app = makeApp()
  const replica = makeApp()
  const messageUrl = `/api/threads/${threadId}/messages/${messageId}`
  const readMessage = () => app.inject({ method: 'GET', url: messageUrl })
  const ask = (server = app, locale = 'en-GB', id = messageId) => server.inject({
    method: 'POST', url: `/api/threads/${threadId}/messages/${id}/card-text`, payload: { locale },
  })

  const readable = await readMessage()
  assert.equal(readable.statusCode, 200, readable.body)
  assert.equal(readable.json().data.message.id, messageId)
  assert.match(readable.body, /Demo delivery/u)
  const concurrent = await Promise.all([ask(), ask(replica)])
  for (const response of concurrent) {
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, { text: answer })
    assert.equal(response.headers['cache-control'], 'private, no-store')
  }
  assert.equal(requests.length, 1)
  const sent = requests[0]!
  assert.match(sent.prompt, /Thursday.*Friday/su)
  assert.match(sent.prompt, /No action is required/u)
  assert.match(sent.prompt, /Deliver to the west entrance/u)
  assert.doesNotMatch(sent.prompt,
    /PRIVATE_LINK|Open record|hiddenRunNotes|model traces|unrecognizable secret|PRIVATE_UNUSED_DATA_BINDING/u)
  assert.equal(sent.options?.model, 'card-fixture')
  assert.equal(sent.options?.maxTokens, 240)
  assert.equal(sent.options?.usage?.teamId, teamId)
  assert.equal(sent.options?.usage?.projectId, projectId)
  assert.equal(sent.options?.usage?.threadId, threadId)
  assert.equal((await ask()).json().data.text, answer)
  assert.equal(requests.length, 1)

  // Exercise both HTTP entries against the same existing target and caller
  // after the current resource grant is withdrawn, while the positive result
  // can still be cached. Restore the grant to check the same source again.
  await prisma.channelMember.deleteMany({ where: { channelId, userId } })
  for (const denied of [await readMessage(), await ask(replica)]) {
    assert.equal(denied.statusCode, 404, denied.body)
    assert.equal(denied.json().error.code, 'THREAD_NOT_FOUND')
    assert.doesNotMatch(denied.body, /Demo delivery|Thursday|Friday/u)
  }
  assert.equal(requests.length, 1)
  assert.equal(await prisma.run.count({ where: { threadId } }), 0)
  await prisma.channelMember.create({ data: { channelId, userId } })
  assert.equal((await readMessage()).statusCode, 200)
  assert.equal((await ask()).json().data.text, answer)
  assert.equal(requests.length, 1)
  assert.deepEqual((await ask(app, 'en', plainMessageId)).json().data, { text: null })
  assert.equal((await ask(app, 'en', randomUUID())).statusCode, 404)
  assert.equal((await ask(app, 'not a language')).statusCode, 400)
  assert.equal((await app.inject({
    method: 'POST', url: `/api/threads/${threadId}/messages/${messageId}/card-text`,
    payload: { locale: 'en-GB', prompt: 'unrelated text' },
  })).statusCode, 400)
  assert.equal(requests.length, 1)

  await prisma.message.update({ where: { id: messageId }, data: {
    metadata: { uiCards: [{ kind: 'integration', status: 'completed', title: 'Monday delivery' }] },
  } })
  answer = 'The demo delivery now arrives on Monday.'
  assert.equal((await ask()).json().data.text, answer)
  assert.equal(requests.length, 2)
  assert.match(requests[1]!.prompt, /Monday delivery/u)
  answer = '<script>unexpected</script>'
  assert.deepEqual((await ask(app, 'fr')).json().data, { text: null })
  assert.deepEqual((await ask(replica, 'fr')).json().data, { text: null })
  assert.equal(requests.length, 3)
  assert.match(requests[2]!.prompt, /"locale":"fr"/u)

  answer = 'The demo delivery moved from Thursday to Friday. No action is required.'
  assert.deepEqual((await ask(app, 'en-GB', futureMessageId)).json().data, { text: answer })
  assert.match(requests[3]!.prompt, /Thursday.*Friday.*"Action required","value":false/su)
  assert.doesNotMatch(requests[3]!.prompt, /futureWidget|PRIVATE_INVISIBLE_WIDGET_STATE/u)
  await prisma.messageBasisScope.create({ data: {
    organizationId, messageId: futureMessageId, scopeType: 'user', scopeId: randomUUID(),
  } })
  assert.deepEqual((await ask(app, 'en-GB', futureMessageId)).json().data, { text: null })

  answer = 'The demo delivery is due Friday.'
  assert.deepEqual((await ask(app, 'en-GB', opaqueMessageId)).json().data, { text: answer })
  assert.match(requests[4]!.prompt, /The demo delivery is due Friday/u)
  assert.doesNotMatch(requests[4]!.prompt, /PRIVATE_OPAQUE_TEXT/u)
  await prisma.message.update({ where: { id: opaqueMessageId }, data: { content: '' } })
  assert.deepEqual((await ask(app, 'en-GB', opaqueMessageId)).json().data, { text: null })

  await prisma.operationReceipt.create({ data: {
    scopeKind: 'team_inference_model_availability',
    scopeId: teamId,
    operationKey: 'openai\x1fcard-fixture',
    status: 'disabled',
    payload: {
      teamId, provider: 'openai', model: 'card-fixture', enabled: false,
      createdByActorId: userId, updatedByActorId: userId,
    },
  } })
  assert.deepEqual((await ask()).json().data, { text: null })
  assert.equal(requests.length, 5)

  await prisma.channelMember.deleteMany({ where: { channelId, userId } })
  assert.equal((await ask()).statusCode, 404)
  assert.equal(requests.length, 5)
  assert.equal(await prisma.run.count({ where: { threadId } }), 0)
})
