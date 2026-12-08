import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { GoalLimitsSchema, GoalMetadataSchema, GoalSpecSchema } from '../goals.js'
import { accountGoalTurn, completionProblems, goalView } from '../goal-policy.js'

const owner = { kind: 'outcome_job' as const, id: randomUUID() }
const seed = () => GoalMetadataSchema.parse({
  revisions: [{ revision: 1, spec: { schemaVersion: 1, objective: 'Preserve Žluťoučký 🐉 and KM-007',
    criteria: [{ id: 'exact', requirement: 'Return KM-007 exactly', required: true }] },
  bytes: 'Žluťoučký 🐉 KM-007', sha256: 'a'.repeat(64), admittedAt: new Date().toISOString(),
  authorizedByUserId: randomUUID(), sourceLineage: { sourceRunId: randomUUID(), sourceMessageId: randomUUID(),
    basis: [], privateSources: [] } }], suspension: null, pausedAt: null, cursor: 0,
  noProgressTurns: 0, settledRunIds: [], evidence: [], budgetRootRunId: randomUUID(),
})
test('unfinished paused and blocked goals retain their owner; parked tickets wait for review', () => {
  const goal = seed()
  assert.equal(goalView(owner, 'working', goal).state, 'active')
  assert.equal(goalView({ ...owner, kind: 'ticket_work' }, 'parked', goal).state, 'waiting')
  goal.suspension = { reason: 'user_pause', detail: 'Paused explicitly' }
  assert.equal(goalView(owner, 'working', goal).state, 'paused')
  assert.equal(goalView(owner, 'completed', goal).state, 'complete')
  assert.equal(goalView(owner, 'stopped', goal).state, 'cancelled')
})
test('a budget suspension recorded before targets became advisory can be resumed', () => {
  const goal = seed()
  goal.suspension = { reason: 'budget', detail: 'The shared goal execution allowance is exhausted' }
  const view = goalView(owner, 'working', goal)
  assert.equal(view.state, 'budget_limited')
  assert.equal(view.canResume, true)
  assert.equal(goalView(owner, 'stopped', goal).canResume, false)
})
test('two nonprogressing turns require attention and replay does not count twice', () => {
  const firstRun = randomUUID()
  const first = accountGoalTurn(seed(), { runId: firstRun, toolCalls: 0, stateChanged: false, registeredWait: false })
  assert.equal(first.noProgressTurns, 1)
  assert.equal(accountGoalTurn(first, { runId: firstRun, toolCalls: 0, stateChanged: false,
    registeredWait: false }), first)
  const second = accountGoalTurn(first, { runId: randomUUID(), toolCalls: 0, stateChanged: false,
    registeredWait: false })
  assert.equal(second.suspension?.reason, 'no_progress')
  assert.equal(goalView(owner, 'working', second).state, 'blocked')
})
test('registered waits and admitted progress suppress the structural counter', () => {
  const first = accountGoalTurn(seed(), { runId: randomUUID(), toolCalls: 0, stateChanged: false,
    registeredWait: false })
  assert.equal(accountGoalTurn(first, { runId: randomUUID(), toolCalls: 0, stateChanged: true,
    registeredWait: false }).noProgressTurns, 0)
  assert.equal(accountGoalTurn(first, { runId: randomUUID(), toolCalls: 0, stateChanged: false,
    registeredWait: true }).noProgressTurns, 0)
})
test('a persisted text answer needs no artifact but unresolved dependencies still block completion', () => {
  const goal = seed()
  assert.deepEqual(completionProblems(goal, 0), ['Criterion exact lacks evidence'])
  goal.evidence = [{ criterionId: 'exact', result: 'satisfied', evidence: { kind: 'answer', messageId: randomUUID() } }]
  assert.deepEqual(completionProblems(goal, 0), [])
  assert.equal(completionProblems(goal, 1).length, 1)
  goal.suspension = { reason: 'access', detail: 'Need the exact source grant' }
  assert.equal(completionProblems(goal, 0).length, 1)
})
test('specifications preserve exact identifiers and reject ambiguous duplicated criterion ids', () => {
  const goal = seed()
  assert.equal(JSON.parse(JSON.stringify(goal)).revisions[0].bytes, 'Žluťoučký 🐉 KM-007')
  const spec = goal.revisions[0]!.spec
  assert.throws(() => GoalSpecSchema.parse({ ...spec, criteria: [...spec.criteria, spec.criteria[0]] }))
})


test('technical goal limits use omitted dimensions, never null or serialized nonfinite sentinels', () => {
  assert.deepEqual(GoalLimitsSchema.parse({}), {})
  assert.deepEqual(GoalLimitsSchema.parse({ maxTokens: 500000 }), { maxTokens: 500000 })
  assert.deepEqual(GoalLimitsSchema.parse(JSON.parse(JSON.stringify({ maxCalls: 7 }))), { maxCalls: 7 })
  for (const maxTokens of [null, 0, -1, Infinity, NaN]) {
    assert.equal(GoalLimitsSchema.safeParse({ maxTokens }).success, false)
  }
})
