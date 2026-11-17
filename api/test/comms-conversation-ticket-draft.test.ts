import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { TicketContext } from '../src/services/comms/conversation-ticket-context.js'
import { ticketDraftFromAnswer, ticketDraftPrompt } from '../src/services/comms/conversation-ticket-draft.js'

/*
 * The ticket draft (docs/standards/clients-conversation-tickets.md): the model
 * sees indexes, never ids; what it answers is mapped back by index and an
 * index out of range is dropped. What the client wrote is never inspected by
 * code, so Czech, slang and misspelled English take the same path.
 */

const contextWith = (texts: string[]): TicketContext => {
  const fileId = randomUUID()
  const messages = texts.map((text, index) => ({
    id: randomUUID(), from: index % 2 === 0 ? 'client' as const : 'team' as const,
    at: new Date(Date.UTC(2026, 10, 17, 9, index)).toISOString(), text, files: index === 0 ? [0] : [],
  }))
  return {
    conversationId: randomUUID(), teamId: randomUUID(), organizationId: randomUUID(),
    board: { id: randomUUID(), name: 'Dev' },
    types: [{ id: randomUUID(), name: 'Bug' }, { id: randomUUID(), name: 'Feature' }],
    examples: [{ title: 'Login fails on Safari', summary: null, type: 'Bug', description: '## Problem\n…' }],
    client: { name: 'Jana Nováková', company: 'Kavárna U Mostu', stage: 'customer' },
    messages,
    files: [{ attachmentId: fileId, messageId: messages[0]!.id, name: 'chyba.png', contentType: 'image/png' }],
    truncated: false,
    fallbackLanguage: 'en-GB',
  }
}

const answer = (overrides: Record<string, unknown> = {}) => ({
  title: 'Export to PDF fails for invoices over 50 lines',
  summary: 'The client cannot export large invoices.',
  description: '## Problem',
  typeIndex: 0,
  priority: 'high' as const,
  language: 'en',
  span: { from: 0, to: 1 },
  fileIndexes: [0],
  ...overrides,
})

const fixtures = [
  'Export do PDF mi spadne u faktur nad 50 řádků.',
  'yo the pdf thing is busted again lol, cant send invoices',
  'expport to pdff dosnt wrk for big invocies',
]

for (const text of fixtures) {
  test(`the prompt carries indexes and data, never ids, for: ${text}`, () => {
    const context = contextWith([text, 'Thanks, we are looking into it.'])
    const prompt = ticketDraftPrompt(context, undefined)
    const serialized = JSON.stringify(prompt)
    for (const message of context.messages) assert.equal(serialized.includes(message.id), false)
    assert.equal(serialized.includes(context.files[0]!.attachmentId), false)
    assert.equal(serialized.includes(context.types[0]!.id), false)
    assert.equal(prompt.messages[0]!.text, text)
    assert.deepEqual(prompt.types.map((type) => type.name), ['Bug', 'Feature'])
    assert.equal('operatorInstruction' in prompt, false)
  })
}

test('the answer maps back to the board’s type, the messages and the files by index', () => {
  const context = contextWith(fixtures)
  const draft = ticketDraftFromAnswer(context, answer({ span: { from: 2, to: 0 } }))
  assert.equal(draft.draft.typeId, context.types[0]!.id)
  assert.equal(draft.draft.priority, 'high')
  // A reversed span is still the same messages, in order.
  assert.deepEqual(draft.span, { fromMessageId: context.messages[0]!.id, toMessageId: context.messages[2]!.id })
  assert.deepEqual(draft.files.map((file) => file.suggested), [true])
  assert.equal(draft.examplesUsed, 1)
})

test('an index out of range is dropped, never trusted', () => {
  const context = contextWith(fixtures)
  const outOfRange = answer({ typeIndex: 7, span: { from: 0, to: 99 }, fileIndexes: [3, -1] })
  const draft = ticketDraftFromAnswer(context, outOfRange)
  assert.equal(draft.draft.typeId, null)
  assert.equal(draft.span, null)
  assert.deepEqual(draft.files.map((file) => file.suggested), [false])
})

test('the operator’s own instruction travels as an instruction, separate from the conversation', () => {
  const prompt = ticketDraftPrompt(contextWith(fixtures), 'focus on the export bug')
  assert.equal(prompt.operatorInstruction, 'focus on the export bug')
})
