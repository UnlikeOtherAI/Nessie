import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WorkflowClassifierConfigSchema,
  buildWorkflowClassifierQuestion,
  isWorkflowBranchTaken,
  listWorkflowClassifierOutcomes,
  listWorkflowClassifierPorts,
  readWorkflowStepBranch,
  resolveWorkflowClassifierOutcome,
  type WorkflowClassifierConfig,
} from '../workflow-classifier.js'
import { WORKFLOW_EXECUTABLE_STEP_TYPE_IDS } from '../workflow-graph.js'

const choice = {
  kind: 'choice',
  instructions: 'Co tahle žádost potřebuje? Count slang and mispelled requests too.',
  options: [
    { id: 'complex', label: 'Complex model', description: 'Needs careful multi-step reasoning.' },
    { id: 'research', label: 'More research', description: 'Facts are missing.' },
    { id: 'nothing', label: 'Nothing' },
  ],
} as const

const parse = (input: unknown): WorkflowClassifierConfig => WorkflowClassifierConfigSchema.parse(input)

test('classify is an executable step type', () => {
  assert.ok((WORKFLOW_EXECUTABLE_STEP_TYPE_IDS as readonly string[]).includes('classify'))
})

test('a choice offers one port per option and asks Jev by the names a person typed', () => {
  const config = parse(choice)
  assert.deepEqual(listWorkflowClassifierPorts(config).map((port) => port.id), ['complex', 'research', 'nothing'])
  assert.deepEqual(buildWorkflowClassifierQuestion(config), {
    type: 'choice',
    instructions: choice.instructions,
    criteria: {
      'Complex model': 'Needs careful multi-step reasoning.',
      'More research': 'Facts are missing.',
      Nothing: 'Nothing',
    },
  })
})

test('an outcome that stops has no port, and a classifier keeps at least one path out', () => {
  const gate = parse({ kind: 'yes_no', instructions: 'Is this worth an agent?', stopOutcomes: ['no'] })
  assert.deepEqual(listWorkflowClassifierPorts(gate).map((port) => port.id), ['yes'])
  assert.deepEqual(listWorkflowClassifierOutcomes(gate), [
    { id: 'yes', label: 'Yes', stops: false },
    { id: 'no', label: 'No', stops: true },
  ])
  assert.equal(WorkflowClassifierConfigSchema.safeParse({
    kind: 'yes_no', instructions: 'Is this worth an agent?', stopOutcomes: ['yes', 'no'],
  }).success, false)
  assert.equal(WorkflowClassifierConfigSchema.safeParse({
    ...choice, stopOutcomes: ['elsewhere'],
  }).success, false)
})

test('a minimum confidence adds a not-sure outcome that the answer falls to', () => {
  const config = parse({ ...choice, minimumConfidence: 80 })
  assert.deepEqual(listWorkflowClassifierOutcomes(config).map((outcome) => outcome.id), [
    'complex', 'research', 'nothing', 'unsure',
  ])
  const sure = resolveWorkflowClassifierOutcome(config, {
    type: 'choice', choice: 'More research', probabilities: { 'Complex model': 0.05, 'More research': 0.9, Nothing: 0.05 },
  })
  assert.deepEqual(
    { outcome: sure.outcome, label: sure.label, value: sure.value, confident: sure.confident },
    { outcome: 'research', label: 'More research', value: 90, confident: true },
  )
  assert.deepEqual(sure.probabilities, { complex: 5, research: 90, nothing: 5 })
  const unsure = resolveWorkflowClassifierOutcome(config, {
    type: 'choice', choice: 'More research', probabilities: { 'Complex model': 0.4, 'More research': 0.45, Nothing: 0.15 },
  })
  assert.deepEqual(
    { outcome: unsure.outcome, choice: unsure.choice, confident: unsure.confident },
    { outcome: 'unsure', choice: 'research', confident: false },
  )
})

test('without a minimum confidence the best guess is always taken', () => {
  const result = resolveWorkflowClassifierOutcome(parse(choice), {
    type: 'choice', choice: 'Nothing', probabilities: { 'Complex model': 0.33, 'More research': 0.33, Nothing: 0.34 },
  })
  assert.equal(result.outcome, 'nothing')
  assert.equal(result.confident, true)
})

test('yes or no compares the probability of yes with the threshold', () => {
  const config = parse({ kind: 'yes_no', instructions: 'Urgent?', threshold: 70, yesMeans: 'Someone is blocked.' })
  assert.deepEqual(buildWorkflowClassifierQuestion(config), {
    type: 'boolean', instructions: 'Urgent?', criteria: { true: 'Someone is blocked.' },
  })
  assert.equal(resolveWorkflowClassifierOutcome(config, { type: 'boolean', probability: 0.7 }).outcome, 'yes')
  const no = resolveWorkflowClassifierOutcome(config, { type: 'boolean', probability: 0.69 })
  assert.deepEqual({ outcome: no.outcome, value: no.value }, { outcome: 'no', value: 69 })
  const fallback = parse({ kind: 'yes_no', instructions: 'Urgent?' })
  assert.equal(resolveWorkflowClassifierOutcome(fallback, { type: 'boolean', probability: 0.5 }).outcome, 'yes')
  assert.equal(buildWorkflowClassifierQuestion(fallback).type, 'boolean')
})

test('a score is put on 0–100 and falls into the range that holds it', () => {
  const config = parse({
    kind: 'score',
    instructions: 'How urgent is this?',
    levels: ['Can wait', 'This week', 'Today', 'Now'],
    bands: [{ id: 'low', label: 'Low', from: 0 }, { id: 'mid', label: 'Medium', from: 40 }, { id: 'high', label: 'High', from: 75 }],
  })
  assert.deepEqual(buildWorkflowClassifierQuestion(config).criteria, ['Can wait', 'This week', 'Today', 'Now'])
  const cases: Array<[number, string, number]> = [[0, 'low', 0], [1.2, 'mid', 40], [2.25, 'high', 75], [3, 'high', 100]]
  for (const [score, outcome, value] of cases) {
    const result = resolveWorkflowClassifierOutcome(config, { type: 'score', score })
    assert.deepEqual({ outcome: result.outcome, value: result.value }, { outcome, value })
  }
})

test('ambiguous or unbounded configurations are refused', () => {
  const invalid = [
    { ...choice, options: [choice.options[0]] },
    { ...choice, options: [choice.options[0], choice.options[0]] },
    { ...choice, options: [choice.options[0], { ...choice.options[1], label: 'Complex model' }] },
    { ...choice, options: [choice.options[0], { id: 'unsure', label: 'Unsure' }] },
    { ...choice, options: [choice.options[0], { id: 'has space', label: 'Spaced' }] },
    { ...choice, instructions: ' ' },
    { ...choice, minimumConfidence: 101 },
    { kind: 'yes_no', instructions: 'Urgent?', threshold: 0 },
    { kind: 'score', instructions: 'Rate', levels: ['only'], bands: [{ id: 'all', label: 'All', from: 0 }] },
    { kind: 'score', instructions: 'Rate', levels: ['a', 'b'], bands: [{ id: 'all', label: 'All', from: 10 }] },
    { kind: 'score', instructions: 'Rate', levels: ['a', 'b'], bands: [
      { id: 'low', label: 'Low', from: 0 }, { id: 'high', label: 'High', from: 0 },
    ] },
    { kind: 'sentiment', instructions: 'Rate' },
  ]
  for (const config of invalid) {
    assert.equal(WorkflowClassifierConfigSchema.safeParse(config).success, false, JSON.stringify(config))
  }
})

test('an answer outside the configured options is an error, never a guess', () => {
  assert.throws(() => resolveWorkflowClassifierOutcome(parse(choice), {
    type: 'choice', choice: 'Something else', probabilities: {},
  }))
  assert.throws(() => resolveWorkflowClassifierOutcome(parse(choice), { type: 'boolean', probability: 1 }))
})

test('a half-edited config still lists the outcomes it has', () => {
  assert.deepEqual(listWorkflowClassifierOutcomes({
    kind: 'choice', options: [{ id: 'a', label: '' }, { label: 'no id' }, { id: 'b', label: 'B' }],
  }), [{ id: 'a', label: 'a', stops: false }, { id: 'b', label: 'B', stops: false }])
  assert.deepEqual(listWorkflowClassifierOutcomes({}), [])
  assert.deepEqual(listWorkflowClassifierOutcomes(null), [])
})

test('a branch is taken only by a completed classifier that chose its outcome', () => {
  const branch = readWorkflowStepBranch({ step: 'triage', outcome: 'research' })!
  assert.equal(isWorkflowBranchTaken(branch, { status: 'completed', output: { outcome: 'research' } }), true)
  assert.equal(isWorkflowBranchTaken(branch, { status: 'completed', output: { outcome: 'complex' } }), false)
  assert.equal(isWorkflowBranchTaken(branch, { status: 'skipped', output: { outcome: 'research' } }), false)
  assert.equal(isWorkflowBranchTaken(branch, { status: 'pending', output: null }), false)
  assert.equal(isWorkflowBranchTaken(branch, undefined), false)
  assert.equal(readWorkflowStepBranch({ step: 'triage' }), undefined)
  assert.equal(readWorkflowStepBranch(undefined), undefined)
})
