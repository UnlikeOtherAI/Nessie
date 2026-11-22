import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { AgentCardSpecSchema } from '@nessie/schemas'
import { renderAgentCardPlainText } from '@nessie/team-admin'
import { MESSAGE_HISTORY_TOOL_DEFINITION } from '../../packages/runtime/src/builtin-history-tools.ts'
import { loadMessageCards } from '../src/run/message-cards.ts'
import { withMessageNotes } from '../src/run/execute/message-notes.ts'
import { threadLabelOf, withThreadLabel } from '../src/run/execute/thread-token.ts'

// Run with pnpm exec tsx worker/test-harness/settled-card-history.mjs <encoder.cjs>.
// Download https://cdn.jsdelivr.net/npm/gpt-tokenizer@3.4.0/dist/cl100k_base.js as encoder.cjs.
const encoderPath = resolve(process.argv[2] ?? '')
const digest = createHash('sha256').update(await readFile(encoderPath)).digest('hex')
assert.equal(digest, '8173d245af4213e8a72a8788a80e2c359b8c6e15745f2d07c20837a473a992eb')
const { encode } = createRequire(import.meta.url)(encoderPath)
const id = n => {
  const hex = createHash('sha256').update(`settled-card-history-${n}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
const date = new Date('2026-11-12T12:00:00Z')
const runId = id(30)
const evidence = 'Aquarium seats eight people and has a hearing loop. Atlas seats four and has stairs.'
const options = [
  { label: 'Aquarium', value: 'aquarium', description: 'Level access and a hearing loop.' },
  { label: 'Atlas', value: 'atlas', description: 'Upstairs beside the kitchen.' },
]
const action = (key, label) => ({ key, label, style: 'secondary', submits: key !== 'decline' })
const input = { type: 'input', key: 'seats', label: 'Seats required', input: 'number', default: 4 }
const choice = { type: 'choice', key: 'room', label: 'Meeting room', mode: 'single', options }
const secret = { type: 'secret', key: 'passcode', label: 'Door passcode',
  destination: { kind: 'vault_secret', name: 'ROOM_CODE', scopeType: 'personal' } }
const prepared = { book: { tool: 'room_book', arguments: { privateId: 'DO_NOT_REPLAY_ARGUMENTS' } } }
const cases = [
  { subject: 'Room for the design review', field: choice, values: { room: 'aquarium' },
    own: { room: 'We need level access.' }, reply: 'Aquarium. We need level access.',
    facts: ['Aquarium [aquarium]', 'We need level access.'] },
  { subject: 'Workshop seating', field: input, values: { seats: 7 }, reply: 'Please reserve seven seats.',
    facts: ['seats=7'] },
  { subject: 'Supplier visit', selected: 'decline', reply: 'Decline the visit.', facts: ['resolved: Decline'] },
  { subject: 'Friday booking', selected: 'book', prepared, outcome: 'handed_to_model',
    reply: 'Try Friday.', result: 'The Friday reservation failed. The calendar reported a conflict.', facts: ['resolved: Book', 'room_book did not finish as prepared'] },
  { subject: 'Monday booking', selected: 'book', prepared, outcome: 'succeeded',
    reply: 'Go ahead on Monday.', facts: ['room_book ran as prepared and succeeded'] },
  { subject: 'Tuesday booking', selected: 'book', prepared, outcome: 'running',
    reply: 'Book Tuesday too.', facts: ['room_book started as prepared'] },
  { subject: 'Store the door code', field: secret, status: 'cancelled', selected: null, typed: true,
    reply: 'No. Keep the code out of this conversation.', facts: ['closed unanswered', 'no secret was provided'] },
  { subject: 'Reception instructions', selected: null, typed: true,
    reply: 'Ask for Inez.\nUse the side entrance.', facts: ['answered in chat'] },
  { subject: 'Backup reservation', status: 'expired', selected: null,
    reply: 'What happened to the backup reservation?', facts: ['expired'] },
  { subject: 'Reception passcode', field: secret, secretOutcomes: { passcode: { kind: 'vault_secret' } },
    values: { passcode: 'DO_NOT_REPLAY_SECRET' }, reply: 'I used the secure field.', facts: ['secret "passcode": provided'] },
]
const cards = cases.map((c, index) => ({
  messageId: id(index + 1), status: c.status ?? 'resolved', resolvedByUserId: c.status === 'expired' ? null : id(11),
  resolvedActionKey: c.selected === undefined ? 'confirm' : c.selected,
  responseMessageId: c.typed || c.status !== 'expired' ? id(index + 50) : null,
  resolvedAt: c.status === 'expired' ? null : date, respondentUserIds: [], expiresAt: null,
  resolutionValues: c.values, resolutionOwnAnswers: c.own, secretOutcomes: c.secretOutcomes,
  preparedActions: c.prepared, preparedExecution: c.outcome
    ? { runId, ...(c.outcome === 'running' ? {} : { outcome: c.outcome }) } : null,
  spec: AgentCardSpecSchema.parse({
    schemaVersion: 1, title: c.subject, service: { key: 'office', label: 'Office' },
    message: 'Review the request and the venue information before you decide.',
    blocks: [
      { type: 'text', markdown: index === 0 ? evidence : 'Reception holds the visitor list until noon on the preceding working day. Changes after that need a new reservation.' },
      { type: 'fields', items: [{ label: 'Host', value: 'Operations' }, { label: 'Location', value: 'North building' }] },
      ...(c.field ? [c.field] : []),
    ], actions: [action('confirm', 'Confirm'), action('decline', 'Decline'), action('book', 'Book')],
  }),
}))
const originals = new Map(cards.map(c => [c.messageId, renderAgentCardPlainText(c.spec)]))
const db = { agentCard: { findMany: async ({ where }) => cards.filter(c => where.messageId.in.includes(c.messageId)) } }
const readPeople = async () => new Map([[id(11), 'Inez']])
const count = texts => ({
  tokens: texts.reduce((n, s) => n + encode(s).length, 0),
  characters: texts.reduce((n, s) => n + [...s].length, 0),
})
async function replay(compact) {
  const inputs = []
  let final = []
  for (let step = 1; step <= cards.length; step++) {
    const seen = cards.slice(0, step)
    const rows = await loadMessageCards(db, id(22), seen.map(c => c.messageId), readPeople, compact ? originals : undefined)
    final = seen.flatMap((c, i) => {
      const row = rows.get(c.messageId)
      const label = threadLabelOf({ id: c.messageId, createdAt: date })
      const body = row.compactContent ?? originals.get(c.messageId)
      if (compact) assert.ok(body.includes(c.messageId), c.spec.title)
      for (const fact of [c.spec.title, ...cases[i].facts]) assert.ok(row.note.includes(fact), fact)
      const text = withMessageNotes({ role: 'assistant', content: originals.get(c.messageId),
        cardNote: row.note, compactCardContent: row.compactContent })
      return [withThreadLabel(label, text),
        withThreadLabel(threadLabelOf({ id: id(i + 50), rootMessageId: c.messageId, createdAt: date }), cases[i].reply),
        ...(cases[i].result ? [withThreadLabel(label, cases[i].result)] : [])]
    })
    assert.ok(!final.join('\n').includes('DO_NOT_REPLAY'))
    inputs.push(...final)
  }
  return { cumulative: count(inputs), final }
}
// Historical edits, unparseable legacy specs, open cards and human-authored
// messages keep their original content. The caller supplies only assistant turns.
const first = cards[0]
const variants = [first, { ...first, status: 'open' }, { ...first, spec: { schemaVersion: 0 } }]
for (const [index, variant] of variants.entries()) {
  const sourceText = index === 0 ? originals.get(first.messageId) + '\nMeeting moved.' : originals.get(first.messageId)
  const notes = await loadMessageCards({ agentCard: { findMany: async () => [variant] } },
    id(22), [first.messageId], readPeople, new Map([[first.messageId, sourceText]]))
  assert.equal(notes.get(first.messageId)?.compactContent ?? null, null)
}
const cancelled = await loadMessageCards({ agentCard: { findMany: async () => [
  { ...first, status: 'cancelled', resolvedActionKey: 'decline' },
] } }, id(22), [first.messageId], readPeople, originals)
assert.match(cancelled.get(first.messageId).note, /cancelled.*selected Decline/)
assert.equal(withMessageNotes({ role: 'user', content: cases[7].reply, compactCardContent: 'ignored' }), cases[7].reply)
const unclaimed = await loadMessageCards({ agentCard: { findMany: async () => [
  { ...cards[3], preparedExecution: null },
] } }, id(22), [cards[3].messageId], readPeople, originals)
assert.match(unclaimed.get(cards[3].messageId).note, /selected prepared call room_book; execution not yet recorded/)
const baseline = await replay(false)
const optimized = await replay(true)
assert.ok(baseline.final[0].includes(evidence))
assert.ok(!optimized.final[0].includes(evidence))
const ref = /message_history cardRef=([^\s]+)/.exec(optimized.final[0])?.[1]
assert.equal(ref, cards[0].messageId)
const detail = originals.get(ref) // Authorized detail payload; the DB test exercises the reference read.
assert.ok(detail.includes(evidence))
assert.ok(optimized.final[1].endsWith(cases[0].reply))
assert.ok(optimized.final.some(turn => turn.endsWith(cases[7].reply)))
assert.ok(optimized.final.some(turn => turn.includes(cases[3].result)))
assert.ok(!optimized.final.find(turn => turn.includes('card "Supplier visit"')).includes('failed'))
assert.ok(optimized.cumulative.tokens < baseline.cumulative.tokens * 0.90)
const question = 'Why did we choose Aquarium for the design review?'
const baselineFollowUp = count([...baseline.final, question])
const optimizedFollowUp = count([...optimized.final, question, ...optimized.final, question,
  'message_history', JSON.stringify({ cardRef: ref }), detail])
assert.ok(optimized.cumulative.tokens + optimizedFollowUp.tokens < baseline.cumulative.tokens + baselineFollowUp.tokens)
// Discovery can keep the history tool out of the initial prompt. Also measure
// the case where its full descriptor accompanies every request, including the
// extra request after expansion. Count identical provider-neutral JSON shapes.
// The baseline also had different tool instructions. Read the original descriptor
// from the audited revision so a future prompt edit cannot silently change both sides.
const baseRevision = '1ad8c689ea9df5f71f3ccc36a8c3c6d234363ad9'
const oldToolSource = execFileSync('git', [
  'show', baseRevision + ':packages/runtime/src/builtin-history-tools.ts',
], { encoding: 'utf8' })
const oldModule = Buffer.from(stripTypeScriptTypes(oldToolSource)).toString('base64')
const oldTools = await import('data:text/javascript;base64,' + oldModule)
const descriptor = ({ id: name, description, parameters }) => count([JSON.stringify({ name, description, parameters })])
const baseSchema = descriptor(oldTools.MESSAGE_HISTORY_TOOL_DEFINITION)
const newSchema = descriptor(MESSAGE_HISTORY_TOOL_DEFINITION)
const totals = (history, followUp, toolSchema, requests) => ({
  tokens: history.tokens + followUp.tokens + requests * toolSchema.tokens,
  characters: history.characters + followUp.characters + requests * toolSchema.characters,
})
const withSchema = {
  baseline: totals(baseline.cumulative, baselineFollowUp, baseSchema, cards.length + 1),
  optimized: totals(optimized.cumulative, optimizedFollowUp, newSchema, cards.length + 2),
}
assert.ok(withSchema.optimized.tokens < withSchema.baseline.tokens)
console.log(JSON.stringify({
  encoder: 'gpt-tokenizer@3.4.0/cl100k_base', cards: cards.length, cumulativeHistoryText: {
    baseline: baseline.cumulative, optimized: optimized.cumulative,
  }, followUpHistoryText: { baseline: baselineFollowUp, optimizedIncludingOneReadAndReplay: optimizedFollowUp },
  historyToolDescriptorPerRequest: { baseline: baseSchema, optimized: newSchema },
  tenCardsPlusFollowUpWithDescriptorEveryRequest: withSchema,
  checks: 'Decision, submitted value, own answer, refusal, prepared handoff/success/start, chat answer, expiry, secret receipt, and referenced rationale.',
}, null, 2))
