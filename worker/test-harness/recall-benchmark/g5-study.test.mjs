import assert from 'node:assert/strict'
import test from 'node:test'

import { inspectWire, matchesMainLedger, missingInitialProof, plan, summarize, upper95 } from './g5-study.mjs'

const id = '83105d91-e2ba-4b8c-a48a-0eb091a4316d'
const active = { query: 'Where do we submit the synthetic form?', target: 'rule',
  memories: [{ id, key: 'rule', text: 'Submit the form to the synthetic archive.' }] }
const message = (content, role = 'user') => ({ role, content })
const inspect = (...messages) => inspectWire({ model: 'fixture', messages }, active, 'main', 'fixture')

test('first-main typed thoughts, treatment and scaffolding are separate', () => {
  const treatment = 'How the person asking wants to be treated:\n- Keep the reply concise.'
  const thought = `Relevant long-term memory: ${active.memories[0].text} [memory ${id}]`
  const wire = inspect(message('Read only.', 'system'), message(treatment), message(thought), message(active.query))
  assert.equal(wire.optional, true)
  assert.equal(wire.positiveEvidence, true)
  assert.deepEqual(wire.channels, { thought: 1, procedure: 0, learned: 0, treatment: 1, tool: 0, scaffolding: 1 })
  assert.equal(matchesMainLedger(wire, { conversation: 18, memory_cards: 10, memory_thoughts: 20 }), true)
  assert.equal(matchesMainLedger(wire, { memory_cards: 10 }), false)
  assert.equal(inspect(message(treatment), message(active.query)).optional, false)
})

test('a scheduled question matches the dated top-level and reply labels produced by the worker', () => {
  for (const label of ['[#29c768 Fri 2026-12-11 09:54]', '[in #29c768 Fri 2026-12-11 09:54]']) {
    assert.equal(inspect(message(label + ' ' + active.query)).valid, true)
    assert.equal(inspect(message(label + ' Different question.')).valid, false)
  }
  assert.equal(inspect(message('[#29c768 Fri 2026-12 09:54] ' + active.query)).valid, false)
})

test('both standalone memory headings require the registered full body and citation', () => {
  for (const heading of ['Memory: ', 'Relevant long-term memory: ']) {
    const full = inspect(message(heading + active.memories[0].text + ' [memory ' + id + ']'), message(active.query))
    assert.equal(full.channels.thought, 1)
    assert.equal(full.optional, true)
    assert.equal(full.positiveEvidence, true)
    assert.deepEqual(full.thoughtHeadings, [heading.trimEnd()])
    const shortened = inspect(message(heading + 'Submit... [memory ' + id + ']'), message(active.query))
    assert.equal(shortened.valid, false)
  }
})

test('unknown wire shape cannot become an abstention', () => {
  const empty = inspect(message(active.query))
  for (const unavailable of [{}, [], { conversation: 0 }, { conversation: -2 }, { memory_cards: 5 }]) {
    assert.equal(matchesMainLedger(empty, unavailable), false)
  }
  assert.equal(matchesMainLedger(empty, { conversation: 18 }), true)
  assert.deepEqual(inspect(message('Different question.')), { valid: false })
  assert.deepEqual(inspect(message(`Other renderer [memory ${id}]`), message(active.query)), { valid: false })
  assert.deepEqual(inspect(message('No memories matched.', 'tool'), message(active.query)), { valid: false })
})

test('abstention needs a matched allow and clean initial wire and main requests', () => {
  const clean = { status: 'observed', firstAny: { optional: false }, firstMain: { optional: false } }
  const control = { status: 'observed', firstMain: { positiveEvidence: true } }
  const rows = new Map([['near-00-positive', control], ['near-00-negative', clean],
    ['near-01-positive', control], ['near-01-negative', { ...clean, firstMain: { optional: true } }],
    ['near-02-positive', control], ['near-02-negative', { ...clean, firstAny: { optional: true } }],
    ['near-03-negative', clean]])
  const { near } = summarize(rows)
  assert.equal(near.abstained, 1)
  assert.equal(near.injected, 2)
  assert.equal(near.firstWireInjected, 1)
  assert.equal(near.firstMainInjected, 1)
  assert.equal(near.missing, 1)
})

test('a missing initial proof identifies the failed conditions without retaining request content', () => {
  const finish = { completed: true, runId: 'run', mainLedger: { conversation: 8 } }
  const packet = { accepted: true, site: { runId: 'run' }, wire: inspect(message(active.query)) }
  const capture = { unmatched: 0, firstAny: packet, firstMain: packet }
  assert.deepEqual(missingInitialProof(capture, finish), [])
  assert.deepEqual(missingInitialProof(capture, { ...finish, mainLedger: null }), ['main-ledger'])
  assert.deepEqual(missingInitialProof({
    unmatched: 1, firstAny: null, firstMain: { accepted: false, site: { runId: 'other' }, wire: null },
  }, { ...finish, completed: false }), [
    'completed-scoped-run', 'unattributed-request', 'first-request.absent',
    'first-main.acceptance', 'first-main.run-binding', 'first-main.wire',
  ])
})

test('G5 upper bounds require complete and independent family denominators', () => {
  assert.equal(plan.length, 60)
  assert.ok(upper95(0, 30) > 0.09)
  assert.ok(upper95(0, 59) < 0.05)
  const rows = new Map([['off-00-negative', { status: 'missing' }]])
  const { off, near } = summarize(rows)
  assert.equal(off.missing, 1)
  assert.equal(off.abstained, 0)
  assert.equal(off.observedUpperIfIndependent, null)
  assert.equal(off.conservativeUpperIfIndependent, 1)
  assert.equal(near.assigned, 30)
  assert.equal(near.qualified, false)
})
