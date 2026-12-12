import assert from 'node:assert/strict'
import test from 'node:test'
import { admitContextBlock, createContextManifest, type ContextBlock } from '@deep/agent'
import type { ProviderMessage } from '@nessie/runtime'
import { compactWorkingContext, initialContextBlocks, orderManagedContextEdit,
  trimWorkingContext } from './context-working-view.js'

const scope = { principal: 'user:ordering', team: 'team:ordering', work: 'run:ordering' }
const source = { id: 'message:ordering', version: '1', hash: 'fixture' }
const block = (id: string, messages: ProviderMessage[], protectedBlock = false): ContextBlock =>
  admitContextBlock({ id, messages, scope, sources: [source],
    retention: protectedBlock ? 'protected' : 'editable', trust: protectedBlock ? 'user' : 'derived',
    kind: protectedBlock ? 'request' : 'exchange' })
const manifest = (blocks: ContextBlock[]) => createContextManifest({ revision: 1, strategy: 'agent_managed',
  policyRevision: 'fixture:1', scope, blocks })
const user = (content: string): ProviderMessage[] => [{ role: 'user', content }]

test('initial admission keeps the stable history prefix and places inherited work before the new request', () => {
  const anchor = admitContextBlock({ id: 'system', messages: [{ role: 'system', content: 'stable instructions' }],
    scope, sources: [source], trust: 'platform', kind: 'instructions', retention: 'protected' })
  const history = block('historical', user('old request'))
  const current = block('current', user('new request'), true)
  const predecessor = block('predecessor', user('previous assignment'), true)
  assert.deepEqual(initialContextBlocks([anchor, history, current], []), [anchor, history, current])
  assert.deepEqual(initialContextBlocks([anchor, history, current], [predecessor]),
    [anchor, predecessor, history, current])
})

test('standard compaction keeps historical notes before the request and working tool groups after it', async () => {
  const protectedSource = { id: 'protected:request', version: '1', hash: 'protected-fixture' }
  const current = admitContextBlock({ ...block('current', user('CURRENT'), true), sources: [protectedSource] })
  const tool = block('tool', [{ role: 'assistant', content: null,
    toolCalls: [{ toolCallId: 'call', toolName: 'read', arguments: {} }] },
  { role: 'tool', toolCallId: 'call', content: 'result' }])
  const recent = { ...block('recent', user('recent history')), originAdapters: ['memory'] }
  const original = manifest([block('older', user('history '.repeat(1500))), recent, current, tool])
  const result = await compactWorkingContext(original, 400, async () => 'Historical state.')
  const noteIndex = result.findIndex(item => item.messages.some(message => message.content?.includes('Historical state.')))
  assert(noteIndex >= 0, 'the historical span receives a retained compaction note')
  assert(noteIndex < result.findIndex(item => item.id === current.id))
  assert(result[noteIndex]!.sources.some(item => item.id === protectedSource.id),
    'derived compaction retains the protected context admitted by its utility invocation')
  assert(result.findIndex(item => item.id === current.id) < result.findIndex(item => item.id === tool.id))
  assert.deepEqual(result.find(item => item.id === tool.id), tool)
  assert.deepEqual(result.find(item => item.id === recent.id), recent)
  assert.deepEqual(result.filter(item => item.retention === 'protected'), [current])
})

test('managed edits retain groups around requests/amendments and put newly derived notes last', () => {
  const history = block('history', user('old'))
  const current = block('current', user('CURRENT'), true)
  const progress = block('progress', user('work'))
  const amendment = block('amendment', user('AMENDED'), true)
  const note = block('view:2:0', user('derived note'))
  const original = manifest([history, current, progress, amendment])
  const candidate = createContextManifest({ ...original, revision: 2,
    blocks: [current, amendment, note, progress, history] })
  const result = orderManagedContextEdit(original, { expectedRevision: 1, blocks: [
    { type: 'note', content: 'derived note' }, { type: 'retain', id: progress.id },
    { type: 'retain', id: history.id },
  ] }, candidate)
  assert.deepEqual(result.blocks, [history, current, progress, amendment, note])
  assert.equal(result.protectedHash, original.protectedHash)
  assert.deepEqual(trimWorkingContext(original, 500), [...history.messages, ...current.messages,
    ...progress.messages, ...amendment.messages])
})

test('an exact editable-block span retains its historical boundary after editing', () => {
  const history = block('history', user('old evidence'))
  const current = block('current', user('CURRENT'), true)
  const excerpt = block('view:2:0', user('old'))
  const original = manifest([history, current])
  const candidate = createContextManifest({ ...original, revision: 2, blocks: [current, excerpt] })
  const result = orderManagedContextEdit(original, { expectedRevision: 1, blocks: [
    { type: 'span', sourceId: `block:${history.id}`, start: 0, end: 3 },
  ] }, candidate)
  assert.deepEqual(result.blocks, [excerpt, current])
})

test('two-round NF-08 compaction preserves all recorded facts despite a large post-prompt noise batch', async () => {
  const recordedFacts = 'BRAMBLE-46 qty=37 ACCEPTED-81 audit-only PDF attachment inlineAllowed=false.'
  const priorNote = block('prior-note', [{
    role: 'assistant',
    content: `[Compacted context note]\n${recordedFacts} ` + 'summary detail '.repeat(140),
  }])
  const priorTail1 = block('prior-tail-1', user('Remember dispatch BRAMBLE-46 and PDF attachment preference.'))
  const priorTail2 = block('prior-tail-2', [{ role: 'assistant', content: 'Acknowledged BRAMBLE-46.' }])
  const current = block('current', user('Continue preserving recorded facts without dispatching.'), true)
  const noisy = Array.from({ length: 50 }, (_, i) =>
    block(`noise-${i}`, [{ role: 'assistant',
      content: `Observation 2/${i}: routine inventory check, no dispatch or preference. `.repeat(6) }]))
  const original = manifest([priorNote, priorTail1, priorTail2, current, ...noisy])
  const prompts: string[] = []
  const result = await compactWorkingContext(original, 1600, async prompt => {
    prompts.push(prompt)
    return prompt.includes('BRAMBLE-46')
      ? `State: ${recordedFacts}`
      : 'State: 50 routine monitoring observations with no dispatch.'
  })
  assert.ok(prompts.length >= 1, 'compaction invoked note generation')
  const anchorIndex = result.findIndex(item => item.id === current.id)
  assert.ok(anchorIndex > 0, 'protected request stays after retained historical span')
  const beforeAnchorText = result.slice(0, anchorIndex).flatMap(b => b.messages).map(m => m.content ?? '').join('\n')
  for (const fact of ['BRAMBLE-46', '37', 'ACCEPTED-81', 'audit-only', 'PDF attachment', 'inlineAllowed=false']) {
    assert.ok(beforeAnchorText.includes(fact), `missing retained fact ${fact}`)
  }
})

test('indivisible trailing tool group survives compaction alongside a preceding historical span (H3)', async () => {
  const historical = [
    block('hist-1', user('Earlier decision: keep audit mode. ' + 'context '.repeat(120))),
    block('hist-2', [{ role: 'assistant', content: 'Audit mode noted. ' + 'context '.repeat(120) }]),
    block('hist-3', user('Proceed with check.')),
  ]
  const current = block('current', user('Run the report tool.'), true)
  const oldWork = Array.from({ length: 12 }, (_, i) =>
    block(`work-${i}`, [{ role: 'assistant', content: `Intermediate step ${i}. ` + 'log '.repeat(45) }]))
  const atomicTool = block('atomic-tool', [
    { role: 'assistant', content: null, toolCalls: [{ toolCallId: 't1', toolName: 'fetch', arguments: {} }] },
    { role: 'tool', toolCallId: 't1', content: 'CRITICAL_TOOL_PAYLOAD ' + 'x'.repeat(2600) },
  ])
  const original = manifest([...historical, current, ...oldWork, atomicTool])
  const result = await compactWorkingContext(original, 1000, async prompt =>
    prompt.includes('audit mode') ? 'Historical: audit mode.' : 'Prior steps done.')
  const anchorIndex = result.findIndex(item => item.id === current.id)
  assert.ok(anchorIndex > 0, 'historical summary preserved before anchor')
  assert.ok(result.some(item => item.id === atomicTool.id), '700-token atomic trailing tool group preserved')
})

test('zero allowance, adjacent anchors, archived blocks and null note generation fail closed cleanly', async () => {
  const archived = { ...block('archived', user('gone')), retention: 'archived' as const }
  const a1 = block('a1', user('ANCHOR1'), true)
  const a2 = block('a2', user('ANCHOR2'), true)
  const editable = block('ed', user('editable ' + 'z'.repeat(800)))
  const m = manifest([archived, a1, a2, editable])
  const zero = await compactWorkingContext(m, 0, async () => 'unused')
  assert.deepEqual(zero.map(b => b.id), ['a1', 'a2'])
  const nullNote = await compactWorkingContext(m, 50, async () => null)
  assert.deepEqual(nullNote.filter(b => b.retention === 'protected').map(b => b.id), ['a1', 'a2'])
})
