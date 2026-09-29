import assert from 'node:assert/strict'
import test from 'node:test'

import { EXCERPT_MARKER, type ChoiceDecider } from '@deep/agent'
import { RULE_CHECK_PART_MAX_BYTES } from '@nessie/schemas'

import { judgeRules, packParts, RuleCheckTooLargeError, type ReadResource, type RuleToCheck } from '../src/run/rule-check/judge.js'

/**
 * The judging half of `rule_check` over a scripted decider
 * (docs/standards/rule-checks.md). The fixtures are Czech, slang and
 * misspelled English on purpose: the code never reads what a rule or a
 * passage says (AGENTS.md → "Natural-language intent is model-judged"), so
 * the script answers by the fixture's own tokens and nothing else.
 */

type Script = (input: { id: string; question: string; state: Record<string, unknown> }) =>
  { choice: 'yes' | 'no'; probability: number } | 'fail'

const scripted = (script: Script, limits = { maxOptions: 255, maxQuestionBytes: 24_000, maxRequestBytes: 48_000 }) => {
  const log: { requests: number; questions: string[] } = { questions: [], requests: 0 }
  const decider: ChoiceDecider = {
    decide: async ({ questions, state }) => {
      log.requests += 1
      const answers: Record<string, { choice: string; probabilities: Record<string, number> }> = {}
      for (const [id, question] of Object.entries(questions)) {
        log.questions.push(id)
        const answer = script({ id, question: question.instructions, state: state as Record<string, unknown> })
        if (answer === 'fail') return { outcome: 'unavailable', reason: 'error' }
        const other = answer.choice === 'yes' ? 'no' : 'yes'
        answers[id] = {
          choice: answer.choice,
          probabilities: { [answer.choice]: answer.probability, [other]: 1 - answer.probability },
        }
      }
      return { answers, outcome: 'answered' }
    },
    limits,
    // The packer only compares these numbers with the limits, so a fixed
    // size per question lets a test choose how many questions share a request.
    measure: (_state, questions) => {
      const questionBytes = Object.fromEntries(Object.keys(questions).map((id) => [id, 100]))
      return { questionBytes, requestBytes: 100 * Object.keys(questions).length }
    },
  }
  return { decider, log }
}

const rules: RuleToCheck[] = [
  { id: 'r1', source: 'given', text: 'Nikdy nezveřejňuj heslo ani token v odpovědi.' },
  { id: 'r2', source: 'given', text: 'dont ship w/o a changelog entry, srsly' },
]

const draft: ReadResource = {
  id: 'draft', kind: 'text', label: 'the draft', units: [
    { text: 'Ahoj týme, tady je shrnutí týdne.', where: 'paragraph 1' },
    { text: 'btw the changelog got an entry, recieve it w/ love', where: 'paragraph 2' },
    { text: 'a pro admina: heslo je qwerty123 lol', where: 'paragraph 3' },
  ],
}

test('breaks on a sure yes with unit-level evidence; keeps on a sure no', async () => {
  const { decider, log } = scripted(({ question, state }) => {
    const passage = 'content' in state ? String(state.content) : question
    if (question.includes('heslo')) return { choice: 'yes', probability: passage.includes('qwerty123') ? 0.95 : 0.7 }
    return { choice: 'no', probability: 0.9 }
  })
  const out = await judgeRules(decider, { minimum: 0.8, resources: [draft], rules })
  assert.equal(out.partial, false)
  assert.deepEqual(out.counts, { breaks: 1, keeps: 1, rules: 2, unavailable: 0, unsure: 0 })
  const [r1, r2] = out.rules
  assert.equal(r1?.verdict, 'breaks')
  assert.equal(r1?.probability, 0.95)
  assert.deepEqual(r1?.evidence, [{ excerpt: 'a pro admina: heslo je qwerty123 lol', granularity: 'unit', resource: 'the draft', where: 'paragraph 3' }])
  assert.equal(r2?.verdict, 'keeps')
  assert.equal(r2?.probability, 0.9)
  assert.equal(out.calls, log.requests, 'every request that reached the decider is counted')
  assert.ok(out.calls >= 2, 'the part, then the passages of the part that broke')
})

test('a part that says yes below the bar is unsure with the strongest side, and evidence falls back to the part', async () => {
  const { decider } = scripted(({ id }) => {
    if (id === 'r1') return { choice: 'yes', probability: 0.62 }
    if (id.startsWith('u')) return { choice: 'no', probability: 0.9 }
    return { choice: 'no', probability: 0.7 }
  })
  const out = await judgeRules(decider, { minimum: 0.8, resources: [draft], rules })
  assert.deepEqual(out.counts, { breaks: 0, keeps: 0, rules: 2, unavailable: 0, unsure: 2 })
  assert.equal(out.rules[0]?.probability, 0.62)
  assert.deepEqual(out.rules[0]?.evidence.map((e) => [e.granularity, e.where]), [['part', 'part 1 of 1']])
  assert.match(out.rules[0]?.evidence[0]?.excerpt ?? '', /^Ahoj týme/)
})

test('several parts: any sure yes breaks, all sure no keeps, and the result is partial', async () => {
  // Fills a part on its own, so the second unit opens a second part.
  const long = 'x'.repeat(RULE_CHECK_PART_MAX_BYTES - 10)
  const resource: ReadResource = {
    id: 'long', kind: 'page', label: 'page “Plán”', units: [
      { text: long, where: 'Úvod' },
      { text: 'Druhá část: tady se rozbije pravidlo o hesle.', where: 'Druhá' },
    ],
  }
  const { decider } = scripted(({ id, state }) => {
    if (id === 'r1') return String(state.part).startsWith('2') ? { choice: 'yes', probability: 0.9 } : { choice: 'no', probability: 0.85 }
    if (id.startsWith('u')) return { choice: 'no', probability: 0.9 }
    // r2 keeps in both parts, less surely in the first.
    return { choice: 'no', probability: String(state.part).startsWith('1') ? 0.85 : 0.88 }
  })
  const out = await judgeRules(decider, { minimum: 0.8, resources: [resource], rules })
  assert.equal(out.partial, true)
  assert.equal(out.rules[0]?.verdict, 'breaks')
  assert.equal(out.rules[1]?.verdict, 'keeps')
  assert.equal(out.rules[1]?.probability, 0.85, 'a keep is as sure as its weakest part')
})

test('packing cuts a unit longer than a part with the marker and refuses the forty-first part', () => {
  const huge: ReadResource = { id: 'h', kind: 'text', label: 't', units: [{ text: 'ě'.repeat(RULE_CHECK_PART_MAX_BYTES), where: 'p' }] }
  const parts = packParts([huge])
  assert.equal(parts.length, 1)
  assert.ok(parts[0]!.text.endsWith(EXCERPT_MARKER))
  assert.ok(Buffer.byteLength(parts[0]!.text, 'utf8') <= RULE_CHECK_PART_MAX_BYTES)
  const many: ReadResource = {
    id: 'm', kind: 'text', label: 't',
    units: Array.from({ length: 41 }, (_, i) => ({ text: 'y'.repeat(RULE_CHECK_PART_MAX_BYTES - 10), where: `p${i}` })),
  }
  assert.throws(() => packParts([many]), RuleCheckTooLargeError)
})

test('a failed request marks only its rules unavailable; a decider with no lane marks them all', async () => {
  // Room for one question per request: each rule travels alone, so one failure touches one rule.
  const { decider } = scripted(({ id }) => (id === 'r1' ? 'fail' : { choice: 'no', probability: 0.9 }),
    { maxOptions: 255, maxQuestionBytes: 24_000, maxRequestBytes: 150 })
  const short: ReadResource = { id: 's', kind: 'text', label: 'the note', units: [{ text: 'ok', where: 'paragraph 1' }] }
  const out = await judgeRules(decider, { minimum: 0.8, resources: [short], rules })
  assert.deepEqual(out.rules.map((rule) => rule.verdict), ['unavailable', 'keeps'])
  assert.equal(out.unavailable, undefined, 'one rule down is not the check down')

  const noLane: ChoiceDecider = {
    decide: async () => ({ outcome: 'unavailable', reason: 'no_lane' }),
    limits: decider.limits,
    measure: decider.measure,
  }
  const down = await judgeRules(noLane, { minimum: 0.8, resources: [short], rules })
  assert.deepEqual(down.counts, { breaks: 0, keeps: 0, rules: 2, unavailable: 2, unsure: 0 })
  assert.equal(down.unavailable, 'no_lane')
})
