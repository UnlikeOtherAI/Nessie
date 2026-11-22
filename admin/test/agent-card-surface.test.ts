import assert from 'node:assert/strict'
import test from 'node:test'

import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { createAgentCardSurface, pickerChoice, type CardFrame } from '../src/components/features/channels/agent-card-surface.ts'
import { cardActionEvent, readCardAction, readCardBinding, readChoiceChange } from '../src/components/features/channels/agent-card-events.ts'

const words = { provided: 'Provided', notProvided: 'Not provided' }
const frame: CardFrame = { title: 'Plan', status: { label: 'Open', tone: 'accent' }, signIn: true,
  brand: true, error: true, review: true, portrait: false, announceReceipt: false,
  buttons: [{ command: 'respond', key: 'approve', label: 'Approve', disabled: false, style: 'primary' }] }
const choice = { type: 'choice', key: 'days', label: 'Which days?', mode: 'multiple',
  options: [{ label: 'Monday', value: 'm', description: 'First day' }, { label: 'Friday', value: 'f' }] } as const
const blocks: PresentedAgentCardBlock[] = [
  { type: 'text', markdown: '**Draft**' },
  { type: 'fields', items: [{ label: 'Room', value: 'Library' }] },
  { type: 'chips', label: 'Guests', items: ['Ada', 'Lee'] },
  { type: 'details', summary: 'Travel', blocks: [{ type: 'link', label: 'Map', href: 'https://example.com' }] },
  { type: 'image', attachmentId: '559f4870-88cf-497d-bc67-3bb54f9c57b2', alt: 'Library', caption: 'East door' },
  { type: 'secret', key: 'credential', label: 'Code', destinationLabel: 'example.com', delivery: 'page' },
  { type: 'portrait', styles: ['photo'], locked: true },
  { type: 'diagram', nodes: [{ id: 'planner', label: 'Planner', kind: 'agent', status: 'ready', detail: 'Available' }], edges: [] },
  { ...choice, options: [...choice.options] },
]
const make = (changes: Partial<Parameters<typeof createAgentCardSurface>[1]> = {}, chrome?: CardFrame) =>
  createAgentCardSurface('agent-card/example', { blocks, disabled: false, settled: false, quickChoiceKey: null,
    values: { days: ['m'], credential: 'PRIVATE' }, ownAnswers: { days: 'Sunday', credential: 'PRIVATE' },
    providedSecretKeys: ['credential'], ...changes }, words, chrome)

test('expands authored blocks, nested disclosures, header and footer into one connected graph', () => {
  const graph = make({}, frame)
  const seen = new Set<string>()
  function visit(id: string) {
    const node = graph.nodes.get(id)
    assert.ok(node)
    assert.ok(!seen.has(id), id)
    seen.add(id)
    if ('children' in node) node.children.forEach(visit)
    if ('child' in node) visit(node.child)
  }
  visit('root')
  const surface = graph.surface.createSurface
  assert.equal(seen.size, surface.components.length)
  assert.equal(graph.nodes.get('root')?.component, 'Card')
  assert.deepEqual(new Set(surface.components.map(n => n.component)), new Set([
    'Card', 'Row', 'Column', 'List', 'Text', 'Markdown', 'Disclosure', 'AttachmentImage', 'SecureCapture',
    'TeamDiagram', 'Portrait', 'Button', 'ChoicePicker', 'ServiceMark', 'BrowserSignIn', 'SubmissionError', 'ComputerReview',
  ]))
  const field = graph.nodes.get('field-days')
  assert.ok(field?.component === 'ChoicePicker')
  assert.equal(pickerChoice(field)?.options[0]?.description, 'First day')
  assert.deepEqual(surface.dataModel.fields.days, ['m'])
  assert.equal(surface.dataModel.ownAnswers.days, 'Sunday')
  assert.equal(surface.sendDataModel, false)
  assert.doesNotMatch(JSON.stringify(graph.surface), /PRIVATE/)
})

test('writes resolve only on the declared type and field, including clearing a select and number', () => {
  const inputs: PresentedAgentCardBlock[] = [
    { type: 'input', key: 'notes', input: 'textarea', label: 'Notes', maxLength: 3 },
    { type: 'input', key: 'name', input: 'text', label: 'Name' },
    { type: 'input', key: 'count', input: 'number', label: 'Count' },
    { type: 'input', key: 'done', input: 'checkbox', label: 'Done' },
    { type: 'input', key: 'date', input: 'date', label: 'Date' },
    { type: 'input', key: 'day', input: 'select', label: 'Day', options: [...choice.options] },
  ]
  const graph = make({ blocks: inputs })
  const write = (key: string, value: unknown) => readCardBinding(graph, 'field-' + key, '/fields/' + key, value)
  assert.equal(write('notes', 'abc'), 'abc')
  assert.equal(write('notes', 'abcd'), undefined)
  assert.equal(write('count', '0'), 0)
  assert.equal(write('count', ''), '')
  assert.equal(write('count', '1e999'), undefined)
  assert.equal(write('done', false), false)
  assert.equal(write('done', 'true'), undefined)
  assert.equal(write('date', '2028-02-29'), '2028-02-29')
  assert.equal(write('date', '2027-02-29'), undefined)
  assert.equal(write('day', []), '')
  assert.equal(write('day', ['m']), 'm')
  assert.equal(write('day', ['m', 'f']), undefined)
  assert.equal(readCardBinding(graph, 'field-day', '/fields/name', ['m']), undefined)
  assert.equal(readCardBinding(make(), 'field-credential', '/fields/credential', 'PRIVATE'), undefined)
})

test('multiple-choice edits can be reversed, preserve authored order and keep free text separate', () => {
  const graph = make()
  const field = graph.nodes.get('field-days')
  assert.ok(field?.component === 'ChoicePicker')
  const change = (values: unknown) => readChoiceChange(graph, field, { values, ownAnswer: 'Sunday' })
  assert.deepEqual(change(['f', 'm']), { values: ['m', 'f'], ownAnswer: 'Sunday' })
  assert.deepEqual(change([]), { values: [], ownAnswer: 'Sunday' })
  assert.equal(change(['m', 'm']), undefined)
  assert.equal(change(['w']), undefined)
  assert.equal(change('m'), undefined)
  assert.equal(cardActionEvent(graph, field), undefined)
})

test('quick answers and footer presses resolve only for the current enabled source and action', () => {
  const graph = make({ blocks: [{ ...choice, mode: 'single', options: [...choice.options] }], quickChoiceKey: 'days' }, frame)
  const quick = graph.nodes.get('field-days')
  assert.ok(quick?.component === 'ChoicePicker')
  assert.equal(readChoiceChange(graph, quick, { ownAnswer: 'Sunday', values: ['m'] }), undefined)
  assert.equal(readCardAction(graph, cardActionEvent(graph, quick))?.name, 'quickAnswer')
  const event = cardActionEvent(graph, graph.nodes.get('respond-approve')!)
  assert.ok(event)
  assert.equal(readCardAction(graph, event)?.context.key, 'approve')
  for (const mismatch of [{ surfaceId: 'other' }, { sourceComponentId: 'field-days' },
    { context: { key: 'dismiss' } }, { context: { key: 'approve', token: 'PRIVATE' } }, { name: 'quickAnswer' }]) {
    assert.equal(readCardAction(graph, { ...event, action: { ...event.action, ...mismatch } }), undefined)
  }
  const pending = make({ disabled: true }, { ...frame, buttons: frame.buttons.map(b => ({ ...b, disabled: true })) })
  assert.equal(readCardAction(pending, event), undefined)
  assert.equal(readCardBinding(pending, 'field-days', '/fields/days', ['m']), undefined)
})

test('settled inputs produce readable receipts and expose no writable bindings', () => {
  const graph = make({ settled: true })
  const wire = JSON.stringify(graph.surface)
  assert.match(wire, /Provided · example.com/)
  assert.match(wire, /Monday, “Sunday”/)
  assert.doesNotMatch(wire, /SecureCapture|ChoicePicker|PRIVATE|@path/)
  assert.deepEqual(Object.keys(graph.surface.createSurface.dataModel.fields), [])
})


test('toggling a conditional field removes its binding and keeps following disclosure IDs stable', () => {
  const note = { type: 'input', input: 'text', key: 'note', label: 'Note' } as const
  const details = { type: 'details', summary: 'Details', blocks: [{ type: 'text', markdown: 'Explanation' }] } as const
  const fold: PresentedAgentCardBlock = { ...details, blocks: [...details.blocks] }
  const blocks = [note, fold]
  const active = make({ blocks, values: { note: 'Existing note' } })
  const hidden = make({ blocks, visibleBlocks: new Set([fold]), values: { note: 'Existing note' } })
  assert.ok(active.nodes.get('block-1')?.component === 'Disclosure')
  assert.ok(hidden.nodes.get('block-1')?.component === 'Disclosure')
  assert.doesNotMatch(JSON.stringify(hidden.surface), /Existing note|field-note/)
  assert.equal(readCardBinding(hidden, 'field-note', '/fields/note', 'changed'), undefined)
})
