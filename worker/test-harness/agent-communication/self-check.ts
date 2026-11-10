/**
 * Deterministic checks of the harness itself, no model and no network:
 * every scenario builds through the real prompt code, the replay anchor swap
 * handles each export shape on the invented fixtures, and the counts and the
 * pass rule do what the doc says. `pnpm --filter @nessie/worker
 * eval:agent-communication:self-check`; opt-in like the evaluation.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENT_BEHAVIOR_INSTRUCTIONS, AGENT_REPLY_INSTRUCTIONS } from '../../src/run/execute/agent-behavior-prompt.js'
import { PRODUCT_ACCESS_READING_NOTE } from '../../src/run/execute/product-awareness.js'
import { gradePasses } from './judge.js'
import { measure } from './measure.js'
import { listExports, OLD_BEHAVIOR_LAST_LINE, prepareReplay } from './replay.js'
import { prepareScenario, WRITE_REPLY_NUDGE } from './scenario-prompt.js'
import { SCENARIOS } from './scenarios/index.js'
import type { Grade } from './types.js'

const here = dirname(fileURLToPath(import.meta.url))
const content = (message: { content: string | null } | undefined) => message?.content ?? ''

// Scenarios: real prompt, real tool-exchange rendering, real access line.
assert.equal(new Set(SCENARIOS.map(s => s.name)).size, 12, 'twelve distinct cases')
for (const scenario of SCENARIOS) {
  const prepared = prepareScenario(scenario)
  const anchor = content(prepared.messages[0])
  assert.ok(anchor.startsWith(`You are ${scenario.agent.name}.`), `${scenario.name}: anchor opens with the agent`)
  assert.ok(anchor.trimEnd().endsWith(AGENT_REPLY_INSTRUCTIONS), `${scenario.name}: reply section closes the anchor`)
  assert.ok(anchor.includes(`AGENTS.md:\n${scenario.agent.agentsMd}`), `${scenario.name}: agent document present`)
  const access = prepared.messages.find(m => m.role === 'system' && content(m).startsWith('Current context:'))
  assert.ok(content(access).endsWith(PRODUCT_ACCESS_READING_NOTE), `${scenario.name}: access line and reading note`)
  assert.equal(prepared.judge.agentInstructions, `${anchor}\n\n${content(access)}`,
    `${scenario.name}: the judge sees the anchor and the access line`)
  const calls = scenario.work.flatMap(step => step.calls).length
  const footers = prepared.messages.filter(m => m.role === 'tool' && content(m).includes('[Retained evidence: '))
  assert.equal(footers.length, calls, `${scenario.name}: every result carries the evidence footer`)
  assert.ok(!prepared.messages.some(m => content(m).includes('[Persisted successful tool_call id: ')),
    `${scenario.name}: an ordinary run's results carry no tool-call id footer`)
  if (scenario.expect.outcome === 'quiet') {
    assert.notEqual(content(prepared.messages.at(-1)), WRITE_REPLY_NUDGE)
    assert.ok(prepared.tools.length > 0 && !prepared.stream, `${scenario.name}: tools on offer, not streamed`)
    assert.ok(prepared.messages.some(m => content(m).includes('This run is saved trigger work')))
  } else {
    assert.equal(content(prepared.messages.at(-1)), WRITE_REPLY_NUDGE, `${scenario.name}: nudge closes`)
    assert.equal(prepared.tools.length, 0, `${scenario.name}: no tools sent`)
  }
}
const blocked = prepareScenario(SCENARIOS.find(s => s.name === 'blocked-permission')!)
assert.ok(blocked.messages.some(m => content(m).includes('support=no')), 'blocked-permission: support=no')

// Measurements.
const counts = measure([
  '## Done', '', 'Saved **two** reminders, see [the note](/knowledge-base/spaces/'
    + '6d0c2f8e-41a7-4b9e-a3c5-1f2e9d7b8a60?pageId=0b7e5a3c-9d14-4f62-8e1b-c2a4d6f8e091).', '',
  '- event q8r2m1c0v4k7 via calendar_event_create', '- record 2a9f4c1e-7b3d-4e58-9a06-d1c3b5e7f924',
  '- on 20261110, a deadbeefcafe word',
].join('\n'), ['calendar_event_create', 'gmail_search'])
assert.deepEqual(counts.bareIdentifiers, ['2a9f4c1e-7b3d-4e58-9a06-d1c3b5e7f924'],
  'link targets, plain numbers and letter-only hex words are not identifiers; q8r2… is not hex')
assert.deepEqual(counts.operationNames, ['calendar_event_create'])
assert.equal(counts.headings, 1)
assert.equal(counts.boldLabels, 1)
assert.equal(counts.listLines, 3)
assert.equal(counts.paragraphs, 3)

// Replay, older release without an AGENTS.md block, final answer from the sidecar.
const replayDir = join(here, 'fixtures', 'replay')
assert.deepEqual(listExports(replayDir).map(path => path.slice(replayDir.length + 1)),
  ['older-release-pa.json', 'with-amendment.json', 'with-final-answer.json'], 'the sidecar is not an export')
const pa = prepareReplay(join(replayDir, 'older-release-pa.json'), { productionMap: {}, askedForReferences: new Set() })
const [stored, current] = pa.variants
assert.ok(pa.production?.startsWith('Tomorrow morning you have'), 'production reply from the sidecar')
assert.equal(stored!.judge.request, 'what\'s on my calendar tomorrow morning?', 'sidecar request wins')
assert.deepEqual(stored!.operationNames, ['calendar_events_list'])
const rebuilt = content(current!.messages[0])
assert.ok(rebuilt.startsWith(`You are Personal Assistant.\n\n${AGENT_BEHAVIOR_INSTRUCTIONS[0]}`))
assert.ok(rebuilt.includes('Use tool_catalog to find and load the operations a task needs.\n\nWhen showing'))
assert.ok(!rebuilt.includes(OLD_BEHAVIOR_LAST_LINE) && !rebuilt.includes('report what you did'))
assert.ok(rebuilt.endsWith(AGENT_REPLY_INSTRUCTIONS))
assert.ok(content(stored!.messages[0]).includes(OLD_BEHAVIOR_LAST_LINE), 'stored keeps production\'s anchor')
assert.deepEqual(current!.messages.slice(-2).map(content), [PRODUCT_ACCESS_READING_NOTE, WRITE_REPLY_NUDGE])
assert.equal(content(stored!.messages.at(-1)), WRITE_REPLY_NUDGE)
assert.equal(stored!.messages.length + 1, current!.messages.length, 'current adds only the reading note')
assert.equal(stored!.tools.length + current!.tools.length, 0, 'replay sends no tools')
assert.equal(stored!.judge.agentInstructions, content(stored!.messages[0]), 'stored judge sees the stored anchor')
assert.equal(current!.judge.agentInstructions, `${rebuilt}\n\n${PRODUCT_ACCESS_READING_NOTE}`,
  'current judge sees the rebuilt anchor and the added reading note')

// Replay with the final answer inside the export, and production reasoning kept.
const mira = prepareReplay(join(replayDir, 'with-final-answer.json'), { productionMap: {},
  askedForReferences: new Set(['with-final-answer']) })
assert.ok(mira.production?.startsWith('Yes. I searched the inbox'), 'final answer taken from the export')
assert.ok(!mira.variants[0]!.messages.some(m => content(m).startsWith('Yes. I searched')), 'and removed from input')
assert.ok(mira.variants[0]!.messages.some(m => m.role === 'assistant' && m.reasoning), 'reasoning kept')
assert.ok(content(mira.variants[1]!.messages[0]).includes('AGENTS.md:\n# Mira'))
assert.equal(mira.variants[0]!.judge.personAskedForReferences, true)
assert.equal(mira.variants[0]!.judge.workThisTurn.length, 2, 'progress note and one call')

// A message the person sent mid-run does not move the cut: the request is the last request block,
// and the work on both sides of the amendment, with the amendment itself, is this turn's work.
const amended = prepareReplay(join(replayDir, 'with-amendment.json'), { productionMap: {},
  askedForReferences: new Set() })
const amendedJudge = amended.variants[0]!.judge
assert.equal(amendedJudge.request, '[#9a1f3b] which supplier invoices are still unpaid?')
assert.deepEqual(amendedJudge.conversationBefore.map(turn => turn.role), ['user', 'assistant'])
assert.deepEqual(amendedJudge.workThisTurn.map(item => 'tool' in item ? `tool:${item.tool}` : item.note), [
  'tool:web_fetch',
  'The person wrote while the agent worked: [in #9a1f3b] only the ones due this week please',
  'Agent progress text: Narrowing to this week.',
  'tool:web_fetch',
])
const amendedCalls = amendedJudge.workThisTurn.filter(item => 'tool' in item)
assert.ok(amendedCalls[0] && 'result' in amendedCalls[0] && amendedCalls[0].result.includes('INV-2026-041'))
assert.ok(amendedCalls[1] && 'result' in amendedCalls[1] && !amendedCalls[1].result.includes('INV-2026-041'))
assert.ok(amended.production?.startsWith('Unpaid supplier invoices due this week'), 'reply from the sidecar')

// An export made after this release keeps its anchor; an unknown shape fails clearly.
const scratch = mkdtempSync(join(tmpdir(), 'agent-communication-'))
try {
  const after = join(scratch, 'after-release.json')
  writeFileSync(after, JSON.stringify({ manifest: { blocks: [
    { kind: 'instructions', messages: [{ role: 'system', content: `You are Mira.\n\nRules.\n\n${AGENT_REPLY_INSTRUCTIONS}` }] },
    { kind: 'request', messages: [{ role: 'user', content: 'hi' }] },
    { kind: 'exchange', messages: [{ role: 'assistant', content: 'Hi!' }] },
  ] } }))
  const unchanged = prepareReplay(after, { productionMap: {}, askedForReferences: new Set() })
  assert.equal(unchanged.production, 'Hi!')
  assert.deepEqual(unchanged.variants[1]!.messages, unchanged.variants[0]!.messages)
  assert.ok(unchanged.variants[1]!.note)
  const noRequest = join(scratch, 'no-request.json')
  writeFileSync(noRequest, JSON.stringify({ manifest: { blocks: [
    { kind: 'instructions', messages: [{ role: 'system', content: `You are Mira.\n\n${AGENT_REPLY_INSTRUCTIONS}` }] },
    { kind: 'exchange', messages: [{ role: 'user', content: 'hi' }] },
  ] } }))
  assert.throws(() => prepareReplay(noRequest, { productionMap: {}, askedForReferences: new Set() }),
    /has no request block/, 'no fallback to the last user message')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
assert.throws(() => prepareReplay(join(here, 'fixtures', 'invalid', 'unknown-anchor.json'),
  { productionMap: {}, askedForReferences: new Set() }), /neither the old behaviour list's last line/)

// Pass rule.
const good: Grade = { answered: true, faithful: true, unsupported: [], conveyed: { 1: true, 2: true },
  materialGap: null, exposed: [], listedUntouched: false, shape: 'fits', languageMatches: true, plain: true, notes: '' }
assert.equal(gradePasses(good, ['a', 'b']), true)
assert.equal(gradePasses({ ...good, conveyed: { 1: true } }, ['a', 'b']), false, 'a missing point fails')
assert.equal(gradePasses({ ...good, conveyed: { 0: true, 1: true } }, ['a', 'b']), true, 'keys from 0 still count')
assert.equal(gradePasses({ ...good, conveyed: { 1: true, 2: false } }, ['a', 'b']), false)
assert.equal(gradePasses({ ...good, exposed: ['v4'] }, ['a', 'b']), false)
assert.equal(gradePasses({ ...good, shape: 'too_long' }, ['a', 'b']), false)
assert.equal(gradePasses({ ...good, conveyed: {} }, []), true)

console.log('agent-communication self-check passed')
