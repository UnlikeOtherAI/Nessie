import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatSurface, readChatComponents, chatCatalogDefinition } from '../chat-surface.js'
import { readTicketWorkStarted } from '../ticket-work-thread.js'
import { AGENT_CARD_MAX_MESSAGE_CHARS, AgentCardSpecSchema, CardPostToolInputSchema, agentCardFieldIsVisible } from '../agent-card.js'

const id = '24ba74b6-104b-4a8e-a74b-b5739e64e3c5'
const thread = '30728d9c-6641-42ef-9c4f-6f968dec5479'
const metadata = { taskListPresentation: { schemaVersion: 1, taskIds: [id] },
  agentCard: { cardId: id, schemaVersion: 1 }, runStop: { runId: id, checkpointId: id, continuable: true, stopReason: 'wound_down' }, arbitrary: 'private text' }

test('the wire exposes source references and ordered components for the projected message', () => {
  const surface = createChatSurface(id, metadata, thread)!
  assert.deepEqual(readChatComponents(surface, id, thread), ['Tickets', 'ContinueRun', 'AgentCard'])
  assert.deepEqual(surface.createSurface.dataModel.source, { messageId: id, threadId: thread })
  assert.doesNotMatch(JSON.stringify(surface), /private text|taskIds|cardId/)
  for (const name of readChatComponents(surface, id, thread)!) {
    assert.ok(Object.hasOwn(chatCatalogDefinition.components, name))
  }
})

test('ordinary, retired and malformed card payloads keep the plain transcript', () => {
  for (const metadata of [undefined, { taskPresentation: { taskId: id } }, { documentRef: {} },
    { card: { kind: 'gmail_draft' } }, { uiCards: [{ kind: 'deep_research' }] }, { agentCard: {} }, { webSearch: {} }, { taskListPresentation: {} }]) {
    assert.equal(createChatSurface(id, metadata, thread), undefined)
  }
})

test('unsupported catalogs, cross-message references and broken graphs fall back as a whole', () => {
  const surface = createChatSurface(id, metadata, thread)!
  assert.equal(readChatComponents(surface, thread, id), undefined)
  for (const change of [
    { catalogId: 'future' }, { dataModel: { source: { threadId: thread, messageId: 'elsewhere' } } },
    { components: [...surface.createSurface.components, surface.createSurface.components[1]] },
  ]) {
    const changed = { ...surface, createSurface: { ...surface.createSurface, ...change } }
    assert.equal(readChatComponents(changed, id, thread), undefined)
  }
})

test('record lists belong to an assistant message and carry only that message reference', () => {
  const metadata = { referenceList: { schemaVersion: 1, kind: 'documents' } }
  for (const role of ['user', 'system', 'tool']) {
    assert.equal(createChatSurface(id, metadata, thread, role), undefined)
  }
  const surface = createChatSurface(id, metadata, thread, 'assistant')
  assert.deepEqual(readChatComponents(surface, id, thread), ['RecordList'])
  assert.doesNotMatch(JSON.stringify(surface), /documents/)
})

test('a started-work acknowledgement is the agent\'s own card and carries only its pointer', () => {
  const work = 'b3a9a0f4-5d1e-4a43-9a8e-3f7f8a1c2d11'
  const ticket = 'c0a1d2e3-4f56-4789-8abc-def012345678'
  const metadata = { ticketWorkStarted: { schemaVersion: 1, workId: work, taskId: ticket } }
  for (const role of ['user', 'system', 'tool', undefined]) {
    assert.equal(createChatSurface(id, metadata, thread, role), undefined)
  }
  const surface = createChatSurface(id, metadata, thread, 'assistant')
  assert.deepEqual(readChatComponents(surface, id, thread), ['TicketWorkStarted'])
  assert.doesNotMatch(JSON.stringify(surface), new RegExp([work, ticket, 'workId', 'taskId'].join('|')))
  assert.deepEqual(readTicketWorkStarted(metadata), metadata.ticketWorkStarted)
  const progress = { ticketWorkStarted: { schemaVersion: 2, taskId: ticket } }
  assert.equal(readTicketWorkStarted(progress), null)
  assert.equal(createChatSurface(id, progress, thread, 'user'), undefined)
  const pointer = createChatSurface(id, progress, thread, 'assistant')
  assert.deepEqual(readChatComponents(pointer, id, thread), ['TicketWorkStarted'])
  assert.ok(!JSON.stringify(pointer).includes(ticket))
  for (const broken of [{ ...metadata.ticketWorkStarted, schemaVersion: 2 }, { workId: work, taskId: ticket },
    { ...metadata.ticketWorkStarted, title: 'Fix login' }, { ...metadata.ticketWorkStarted, taskId: 'not-a-ticket' }]) {
    assert.equal(readTicketWorkStarted({ ticketWorkStarted: broken }), null)
    assert.equal(createChatSurface(id, { ticketWorkStarted: broken }, thread, 'assistant'), undefined)
  }
})

test('a compact question expands through the same card contract and cannot name privileged blocks', () => {
  const macro = { card: { macro: 'choice.v1', title: 'Which report?', options: ['March', 'April'], submit: 'Choose' }, wait: true }
  const proseOnly = CardPostToolInputSchema.safeParse({ message: 'Please pick a report.' })
  assert.equal(proseOnly.success, false)
  if (!proseOnly.success) {
    const hint = proseOnly.error.issues[0]!.message
    const sample = /use (\{.*\})\./.exec(hint)?.[1]
    assert.ok(sample, 'give the model a valid retry when it supplies only prose')
    assert.equal(CardPostToolInputSchema.parse(JSON.parse(sample)).wait, true)
  }
  const parsed = CardPostToolInputSchema.parse(macro)
  assert.deepEqual(AgentCardSpecSchema.parse(parsed.card), parsed.card)
  assert.equal(parsed.wait, true)
  const withMessage = (message: string) => CardPostToolInputSchema.safeParse({ card: { ...macro.card, message } })
  assert.deepEqual(withMessage(' Context ').data?.card, { ...parsed.card, message: 'Context' })
  assert.equal(withMessage(' ').success, false)
  assert.equal(withMessage('x'.repeat(AGENT_CARD_MAX_MESSAGE_CHARS + 1)).success, false)
  assert.ok(JSON.stringify(macro).length < JSON.stringify(parsed).length / 2)
  assert.equal(CardPostToolInputSchema.safeParse({ card: { ...macro.card, actions: [] } }).success, false)
  assert.equal(CardPostToolInputSchema.safeParse({ card: { ...macro.card, macro: 'unknown' } }).success, false)
  assert.equal(CardPostToolInputSchema.safeParse({ card: { ...macro.card, options: ['March', 'March'] } }).success, false)
})

test('conditional inputs follow the same unchecked and selected states as the controls', () => {
  const field = { type: 'input', showWhen: { field: 'onsite', equals: false } }
  assert.equal(agentCardFieldIsVisible(field, {}), true)
  assert.equal(agentCardFieldIsVisible(field, { onsite: false }), true)
  assert.equal(agentCardFieldIsVisible(field, { onsite: true }), false)
})
