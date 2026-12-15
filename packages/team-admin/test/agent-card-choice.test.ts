import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AgentCardSpecSchema, type AgentCardSpec } from '@nessie/schemas'

import { AgentCardValueError, validateAgentCardSubmission } from '../src/agent-card-values.js'
import {
  buildAgentCardStateNote,
  isAgentCardChatAnswer,
  renderAgentCardPlainText,
  renderAgentCardResponseText,
} from '../src/agent-card-presentation.js'

/**
 * A question with listed answers (docs/standards/agent-cards.md → "A question
 * with listed answers is a `choice`"). Every row of the plan's validation
 * table, both modes, and the two places a choice reads as text.
 */

const options = [
  { value: 'drill', label: 'Makita drill — £189.00', description: 'Screwfix, 14 March' },
  { value: 'hose', label: 'Garden hose — £24.99' },
  { value: 'ink', label: 'Printer ink — £41.50' },
]

const spec = (choice: Record<string, unknown>, extra: Record<string, unknown>[] = []): AgentCardSpec =>
  AgentCardSpecSchema.parse({
    schemaVersion: 1,
    title: 'Expenses',
    blocks: [{ type: 'choice', key: 'expenses', label: 'Which are business expenses?', options, ...choice }, ...extra],
    actions: [
      { key: 'send', label: 'Send', style: 'primary', submits: true },
      { key: 'later', label: 'Later', style: 'secondary', submits: false },
    ],
  })

const single = spec({ mode: 'single' })
const multiple = spec({ mode: 'multiple' })
const closed = spec({ allowOwnAnswer: false, mode: 'single' })

test('a choice titled with its question has one question and keeps its instructions in plain text', () => {
  const question = 'Which are business expenses?'
  const text = renderAgentCardPlainText({ ...multiple, title: question, message: 'Review the receipts.' })
  assert.equal(text.split(question).length - 1, 1)
  assert.ok(text.startsWith('Review the receipts.\n\n' + question))
  assert.match(text, /Choose any\nA\) Makita drill/)
})

const submit = (
  card: AgentCardSpec,
  values: Record<string, unknown>,
  ownAnswers?: Record<string, string>,
  actionKey = 'send',
) => validateAgentCardSubmission({
  actionKey,
  secrets: {},
  spec: card,
  values,
  ...(ownAnswers ? { ownAnswers } : {}),
})

/** The refusal names the field as the card labels it, and points at its key. */
const refusedFor = (key: string, label: RegExp) => (error: unknown) =>
  error instanceof AgentCardValueError && error.fieldKeys.includes(key) && label.test(error.message)

test('a navigation-only review link cannot be submitted as an answer', () => {
  const card = AgentCardSpecSchema.parse({ schemaVersion: 1, title: 'Review automatic replies',
    blocks: [{ type: 'text', markdown: 'Only the owner can allow this permission.' }],
    actions: [{ key: 'review', label: 'Review permission', style: 'primary', submits: false,
      href: '/admin/automations/triggers/00000000-0000-4000-8000-000000000001' }],
  })
  assert.throws(() => submit(card, {}, undefined, 'review'), /opens a page; it does not answer/)
})

test('a single choice takes exactly one listed answer or the person’s own words', () => {
  assert.deepEqual(submit(single, { expenses: 'hose' }), { ownAnswers: {}, secrets: {}, values: { expenses: 'hose' } })
  assert.deepEqual(
    submit(single, {}, { expenses: '  the van service  ' }),
    { ownAnswers: { expenses: 'the van service' }, secrets: {}, values: {} },
  )
  assert.throws(() => submit(single, { expenses: 'hose' }, { expenses: 'both' }),
    refusedFor('expenses', /"Which are business expenses\?".*not both/))
  assert.throws(() => submit(single, {}), refusedFor('expenses', /Please fill in: Which are business expenses\?/))
  assert.throws(() => submit(single, { expenses: 'van' }), refusedFor('expenses', /listed answers/))
  assert.throws(() => submit(single, { expenses: ['hose'] }), refusedFor('expenses', /one answer, not a list/))
  assert.throws(() => submit(single, { expenses: 2 }), refusedFor('expenses', /listed answers/))
})

test('a multiple choice takes distinct listed answers, its own words, or both — never nothing', () => {
  assert.deepEqual(submit(multiple, { expenses: ['drill', 'ink'] }).values, { expenses: ['drill', 'ink'] })
  assert.deepEqual(
    submit(multiple, { expenses: ['drill'] }, { expenses: 'the van service' }),
    { ownAnswers: { expenses: 'the van service' }, secrets: {}, values: { expenses: ['drill'] } },
  )
  // An empty list beside an own answer is the own answer alone.
  assert.deepEqual(submit(multiple, { expenses: [] }, { expenses: 'only the van' }).values, {})
  assert.throws(() => submit(multiple, { expenses: [] }), refusedFor('expenses', /Please fill in/))
  assert.throws(() => submit(multiple, {}), refusedFor('expenses', /Please fill in/))
  assert.throws(() => submit(multiple, { expenses: ['drill', 'drill'] }), refusedFor('expenses', /chosen twice/))
  assert.throws(() => submit(multiple, { expenses: ['drill', 'van'] }), refusedFor('expenses', /not listed/))
  assert.throws(() => submit(multiple, { expenses: 'drill' }), refusedFor('expenses', /list of the listed answers/))
})

test('an own answer is refused where the agent turned it off, and on a field that is not a choice', () => {
  assert.throws(() => submit(closed, {}, { expenses: 'something else' }),
    refusedFor('expenses', /listed answers only/))
  const withNote = spec({ mode: 'single' }, [{ type: 'input', key: 'note', label: 'Note', input: 'text' }])
  assert.throws(() => submit(withNote, { expenses: 'hose' }, { note: 'typed here' }), refusedFor('note', /own answer/))
  assert.throws(() => submit(single, { expenses: 'hose' }, { nowhere: 'x' }), refusedFor('nowhere', /own answer/))
  assert.throws(() => submit(single, {}, { expenses: 'x'.repeat(501) }), refusedFor('expenses', /1 to 500/))
})

test('a list is a multiple choice’s answer only: every other field refuses one', () => {
  const form = spec({ mode: 'single' }, [
    { type: 'input', key: 'amount', label: 'Amount', input: 'number' },
    { type: 'input', key: 'note', label: 'Note', input: 'text' },
  ])
  assert.throws(() => submit(form, { amount: [5], expenses: 'hose' }), refusedFor('amount', /"Amount" takes one answer/))
  assert.throws(() => submit(form, { expenses: 'hose', note: ['a'] }), refusedFor('note', /"Note" takes one answer/))
})

test('a button that does not submit ignores every value, as it always has', () => {
  assert.deepEqual(submit(single, { expenses: 'nonsense' }, { expenses: 'x' }, 'later'),
    { ownAnswers: {}, secrets: {}, values: {} })
})

test('a doorway that collects values keeps a partial choice without requiring it', () => {
  const draft = AgentCardSpecSchema.parse({
    ...multiple,
    actions: [
      { key: 'send', label: 'Send', style: 'primary', submits: true },
      { collectsValues: true, href: '/mail', key: 'edit', label: 'Edit', style: 'secondary', submits: false },
    ],
  })
  assert.deepEqual(submit(draft, {}, undefined, 'edit'), { ownAnswers: {}, secrets: {}, values: {} })
  assert.deepEqual(submit(draft, { expenses: ['ink'] }, undefined, 'edit').values, { expenses: ['ink'] })
  assert.throws(() => submit(draft, { expenses: ['van'] }, undefined, 'edit'), AgentCardValueError)
})

test('the response message names the chosen options by label, with own words in quotation marks', () => {
  const text = renderAgentCardResponseText({
    actionLabel: 'Send',
    ownAnswers: { expenses: 'the van\nservice' },
    secretKeys: [],
    spec: multiple,
    values: { expenses: ['drill', 'ink'] },
  })
  assert.equal(text, 'Send · Which are business expenses?: Makita drill — £189.00, Printer ink — £41.50, "the van service"')
  assert.doesNotMatch(text, /\bdrill\b,|\[ink\]/)
  assert.equal(
    renderAgentCardResponseText({ actionLabel: 'Send', ownAnswers: { expenses: 'neither' }, secretKeys: [], spec: single, values: {} }),
    'Send · Which are business expenses?: "neither"',
  )
})

test('the state note names labels and values for a resolved choice and letters an open one', () => {
  const base = {
    expiresAt: null,
    resolvedAtLabel: '2026-10-05T09:00:00.000Z',
    resolvedByName: 'Ondrej',
    secretKeys: [],
    spec: multiple,
    waitingForNames: [],
  }
  const resolved = buildAgentCardStateNote({
    ...base,
    ownAnswers: { expenses: 'the van service' },
    resolutionValues: { expenses: ['drill', 'ink'] },
    resolvedActionKey: 'send',
    status: 'resolved',
  })
  assert.match(resolved, /resolved: Send by Ondrej/)
  assert.match(resolved, new RegExp(String.raw`expenses=Makita drill — £189\.00 \[drill\], `
    + String.raw`Printer ink — £41\.50 \[ink\], own answer "the van service"`))

  const open = buildAgentCardStateNote({ ...base, resolutionValues: {}, resolvedActionKey: null, status: 'open' })
  assert.match(open, new RegExp(String.raw`asks "Which are business expenses\?" \(any number of answers\): `
    + String.raw`A\) Makita drill — £189\.00 \[drill\], B\) Garden hose — £24\.99 \[hose\], `
    + String.raw`C\) Printer ink — £41\.50 \[ink\]; own answer allowed`))
  const openClosed = buildAgentCardStateNote({ ...base, resolutionValues: {}, resolvedActionKey: null, spec: closed, status: 'open' })
  assert.doesNotMatch(openClosed, /own answer allowed/)
})

test('a chat answer reads as answered in words, and a closed secret card never as a secret given', () => {
  const secretCard = AgentCardSpecSchema.parse({
    schemaVersion: 1,
    title: 'Xero client secret',
    blocks: [{
      type: 'secret', key: 'secret', label: 'Client secret',
      destination: { kind: 'vault_secret', name: 'XERO_CLIENT_SECRET', scopeType: 'personal' },
    }],
    actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
  })
  const base = {
    answeredInChat: true,
    expiresAt: null,
    resolutionValues: {},
    resolvedActionKey: null,
    resolvedAtLabel: '2026-10-05T09:00:00.000Z',
    resolvedByName: 'Ondrej',
    secretKeys: [],
    waitingForNames: [],
  }
  const answered = buildAgentCardStateNote({ ...base, spec: single, status: 'resolved' })
  assert.match(answered, new RegExp(String.raw`answered in chat by Ondrej 2026-10-05T09:00:00\.000Z: `
    + 'their message after this card is the answer'))
  assert.doesNotMatch(answered, /resolved:/)

  const closedCard = buildAgentCardStateNote({ ...base, spec: secretCard, status: 'cancelled' })
  assert.match(closedCard, /closed unanswered: Ondrej replied in chat .*instead/)
  assert.match(closedCard, /no secret was provided/)
  assert.doesNotMatch(closedCard, /: provided/)
})

test('a chat answer is the structural pair of a response message and no action', () => {
  const row = { resolvedActionKey: null, responseMessageId: 'message-1', status: 'resolved' }
  assert.equal(isAgentCardChatAnswer(row), true)
  assert.equal(isAgentCardChatAnswer({ ...row, status: 'cancelled' }), true)
  // A press, or a typed answer that took a prepared button, names its action.
  assert.equal(isAgentCardChatAnswer({ ...row, resolvedActionKey: 'send' }), false)
  // A cancelled run's card has no response message at all.
  assert.equal(isAgentCardChatAnswer({ ...row, responseMessageId: null, status: 'cancelled' }), false)
  assert.equal(isAgentCardChatAnswer({ ...row, status: 'open' }), false)
})

test('the card’s plain text asks the question with lettered options', () => {
  const text = renderAgentCardPlainText(single)
  assert.match(text, new RegExp(String.raw`Which are business expenses\? \(choose one\)\n`
    + String.raw`A\) Makita drill — £189\.00 — Screwfix, 14 March\nB\) Garden hose — £24\.99\n`
    + String.raw`C\) Printer ink — £41\.50`))
  assert.match(renderAgentCardPlainText(multiple), /\(choose any\)/)
})
