// From the repo root, with an exclusive, freshly migrated loopback DATABASE_URL
// whose database name begins card_conversation_: node admin/e2e/chat-surface/card-conversation.mjs
// Requires the installed workspace, generated Prisma client and built embedded worker.
// Uses a scripted HTTP model. The dedicated DB retains the run and tool receipts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { API_URL } from '../navigation/lib/config.mjs'
import { call } from '../navigation/lib/seed.mjs'
import { readBootstrapToken, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { choice, form, postCard, recall, recallReply, startCardModel } from './card-conversation-model.mjs'

const stale = 'discarded socket beside the east window'
const post = (path, token, body) => call(path, { token, method: 'POST', body })

async function waitFor(label, read) {
  const end = Date.now() + 120_000
  do {
    const result = await read()
    if (result) return result
    await delay(250)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}

async function seed(api) {
  const bootstrapToken = readBootstrapToken(api)
  assert.ok(bootstrapToken, 'expected a fresh local bootstrap')
  const { token } = await post('/api/auth/bootstrap', null, {
    bootstrapToken, displayName: 'Workshop organiser', email: 'organiser@example.test', password: randomUUID(),
  })
  await post('/api/v1/messaging/personal-assistant/bootstrap', token, {}).catch(error => {
    if (!error.message.includes('AGENT_AVATAR_GENERATION_UNAVAILABLE')) throw error
  })
  const assistant = await call('/api/v1/messaging/personal-assistant', { token })
  const member = { email: 'colleague@example.test', password: randomUUID() }
  await post('/api/v1/identity/users', token, { ...member, displayName: 'Workshop colleague', role: 'member' })
  const colleague = await post('/api/auth/session', null, member)
  assert.equal((await call('/api/auth/me', { token: colleague.token })).user.email, member.email)
  return { token, outsider: colleague.token, threadId: assistant.thread.id, channelId: assistant.channel.id }
}

async function exercise(prisma, model, { token, outsider, threadId, channelId }) {
  const messages = '/api/v1/messaging/threads/' + threadId + '/messages'
  const view = async id => (await call(messages + '/' + id, { token })).message
  const waiting = async () => (await call('/api/v1/agents/threads/' + threadId + '/waiting-card?channelId=' + channelId, { token })).card
  const readCard = id => call('/api/v1/agents/agent-cards/' + id, { token })
  const pressPath = id => '/api/v1/agents/agent-cards/' + id + '/respond'
  const catalog = await fetch(API_URL + '/api/v1/agents/agent-cards/catalog', { headers: { authorization: 'Bearer ' + token } })
  assert.equal(catalog.status, 200)
  const definition = await catalog.json()
  assert.ok(definition.components.AgentCard)

  async function ask(name, prompt, card) {
    model.begin(name, () => postCard(card, name))
    const { message } = await post(messages, token, { content: prompt })
    const parked = await waitFor(name + ' waiting_input', async () => {
      const run = await prisma.run.findFirst({ where: { threadId, triggerMessageId: message.id },
        select: { id: true, status: true } })
      if (run && ['completed', 'failed', 'cancelled'].includes(run.status)) {
        throw new Error(name + ' ended ' + run.status + ' before the card wait (' + run.id + ')')
      }
      return run?.status === 'waiting_input' && run
    })
    const pointer = await waiting()
    assert.ok(pointer, name + ' is waiting on the requester')
    const presented = await readCard(pointer.cardId)
    assert.equal(presented.title, card.title)
    assert.equal(presented.status, 'open')
    assert.equal(presented.action, 'respond')
    const messageRow = await view(pointer.messageId)
    assert.equal(messageRow.metadata.agentCard.cardId, pointer.cardId)
    const surface = messageRow.chatSurface.createSurface
    assert.equal(surface.catalogId, definition.catalogId)
    assert.deepEqual(surface.dataModel.source, { threadId, messageId: pointer.messageId })
    assert.ok(surface.components.some(node => node.component === 'AgentCard'))
    const calls = await prisma.toolCall.findMany({ where: { runId: parked.id }, orderBy: { startedAt: 'asc' } })
    assert.deepEqual(calls.map(c => [c.toolName, c.success]),
      [['tool_catalog', true], ['tool_catalog', true], ['card_post', true]])
    assert.match(calls[0].outputPreview, /card_post/)
    return presented
  }

  async function answer(card, body, values, expectedWords, reply) {
    const requests = model.begin('continue-' + body.actionKey, () => [{ text: reply }])
    const receipt = await post(pressPath(card.cardId), token, body)
    assert.equal(receipt.status, 'resolved')
    assert.equal(await waiting(), null)
    const settled = await readCard(card.cardId)
    assert.equal(settled.action, 'none')
    assert.deepEqual(settled.resolution.values, values)
    const human = await view(receipt.responseMessageId)
    assert.equal(human.role, 'user')
    assert.equal(human.metadata.agentCardResponse.cardId, card.cardId)
    assert.ok(human.content.includes(expectedWords))
    assert.ok(!human.content.includes(stale))
    const { resumedByRunId } = await prisma.agentCard.findUniqueOrThrow({ where: { id: card.cardId } })
    assert.ok(resumedByRunId, 'the press resumed the parked run')
    await completed(resumedByRunId)
    assert.ok(requests.some(request => request.some(m => m.content?.includes(expectedWords))),
      'the continuation model received the submitted answer')
    assert.ok(requests.every(request => !JSON.stringify(request).includes(stale)))
    await visibleAnswer(reply)
  }

  async function completed(id) {
    await waitFor('continuation or recall ' + id, async () => {
      const run = await prisma.run.findUniqueOrThrow({ where: { id }, select: { status: true } })
      assert.ok(!['failed', 'cancelled'].includes(run.status), id + ' ended ' + run.status)
      return run.status === 'completed'
    })
  }
  async function visibleAnswer(content) {
    // The continuation may be placed as a reply. Read the persisted ID through
    // the viewer's exact-message API, which applies the same disclosure checks.
    const row = await prisma.message.findFirstOrThrow({ where: { threadId, role: 'assistant', content } })
    assert.equal((await view(row.id)).content, content)
  }

  const room = await ask('room', 'Help me pick a workshop room. Explain why I might choose each one.', choice)
  assert.equal(room.message, choice.message)
  assert.deepEqual(room.blocks.map(b => b.type), ['choice'])
  assert.deepEqual(room.blocks[0].options.map(o => o.label), choice.options)
  const roomAnswer = { actionKey: 'submit', values: { answer: 'Alder' } }
  await assert.rejects(call('/api/v1/agents/agent-cards/' + room.cardId, { token: outsider }), /404.*CARD_NOT_FOUND/)
  await assert.rejects(post(pressPath(room.cardId), outsider, roomAnswer), /404.*CARD_NOT_FOUND/)
  await answer(room, roomAnswer, roomAnswer.values, 'Choose a workshop room: Alder', 'I recorded Alder.')

  const equipment = await ask('equipment', 'Ask if we need a projector. If we do, ask where to plug it in.', form)
  assert.deepEqual(equipment.blocks[1].showWhen, { field: 'projector', equals: true })
  await assert.rejects(post(pressPath(equipment.cardId), token, { actionKey: 'save', values: { projector: true } }),
    /422.*CARD_INVALID_VALUES/)
  assert.equal((await waiting()).cardId, equipment.cardId)
  await answer(equipment, { actionKey: 'save', values: { projector: false, socket: stale } },
    { projector: false }, 'Bring a projector: no', 'I recorded that no projector is needed.')

  const requests = model.begin('recall', recall)
  const { message } = await post(messages, token, { content: 'Which room did I choose and what accessibility feature did it have?' })
  const run = await waitFor('recall admission', () => prisma.run.findFirst({ where: { threadId, triggerMessageId: message.id } }))
  await completed(run.id)
  const history = await prisma.toolCall.findMany({ where: { runId: run.id, toolName: 'message_history' } })
  assert.equal(history.length, 1)
  assert.equal(history[0].success, true)
  assert.deepEqual(JSON.parse(history[0].inputSummary), { cardRef: room.messageId })
  assert.ok(requests[0].some(m => m.content?.includes('Alder [Alder]')), 'recall retained the selected answer')
  assert.ok(requests.at(-1).some(m => m.role === 'tool' && m.content.includes(choice.message)),
    'the authorized history read returned the original covering prose to the model')
  assert.ok(!JSON.stringify(requests).includes(stale))
  await visibleAnswer(recallReply)
}

const database = new URL(process.env.DATABASE_URL || 'about:blank')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)
  && /^\/card_conversation_[a-z0-9_]+$/.test(database.pathname), 'use a dedicated loopback card_conversation_* database')
// startApi inherits this standalone driver's environment. Pass the OS runtime
// and this database, excluding the operator's provider, vault and deployment settings.
const runtimeKeys = new Set([
  'DATABASE_URL', 'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'PRISMA_QUERY_ENGINE_LIBRARY',
])
for (const key of Object.keys(process.env)) if (!runtimeKeys.has(key.toUpperCase())) delete process.env[key]
const prisma = new PrismaClient()
let api, model, storage
try {
  assert.equal(await prisma.user.count(), 0, 'use a freshly migrated unbootstrapped database')
  model = await startCardModel()
  storage = await mkdtemp(join(tmpdir(), 'nessie-card-conversation-'))
  Object.assign(process.env, { NESSIE_API_HOST: '127.0.0.1', NESSIE_DB_POOL_MAX: '3', NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_EMBEDDING_BASE_URL: model.url + '/v1', NESSIE_STORAGE_LOCAL_PATH: storage,
    NESSIE_AUTH_SECRET: randomUUID(), NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: 'card-fixture',
    NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({ 'card-fixture': randomUUID() }) })
  api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
  assert.equal((await fetch(API_URL + '/api/health')).status, 200)
  await exercise(prisma, model, await seed(api))
  console.log('Scripted conversation passed: choice, private presenter, conditional response, both continuations and card recall.')
} finally {
  await stopProcess(api)
  await model?.close()
  await prisma.$disconnect()
  if (storage) await rm(storage, { recursive: true, force: true })
}
