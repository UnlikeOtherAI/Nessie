import assert from 'node:assert/strict'
import test from 'node:test'
import { workflowCommands } from '../workflow-v2-commands.js'
import { defaultScenarioPlan, workflowStarter, workflowStarters } from '../workflow-starters.js'
import { isWorkflowBranch, WorkflowGraphV2Schema, type WorkflowGraphV2, type WorkflowNodeV2 } from '../workflow-v2.js'
import { resolveWorkflowClassifierOutcome } from '../workflow-classifier.js'
import {
  applyWorkflowReturns, evaluateWorkflowGate, projectWorkflowSource, reserveWorkflowWave, resolveWorkflowBinding,
  resolveWorkflowModels, workflowClassifierForColumns, workflowEvidenceCurrent, workflowJoin, type WorkflowCursor,
} from '../workflow-v2-engine.js'

const cursor = (): WorkflowCursor => ({ results: {}, loops: {} })
const graph = (): WorkflowGraphV2 => ({
  schemaVersion: 2, loops: [], monitors: [],
  nodes: [
    { id: 'start', title: 'Start', type: 'trigger', trigger: { kind: 'manual' } },
    { id: 'choice', title: 'Route', type: 'gate', cases: [{ match: 'ticket.priority', outcome: 'left' }], defaultOutcome: 'right' },
    ...['a', 'b', 'join'].map(id => ({ id, title: id, type: 'gate' as const, cases: [], defaultOutcome: 'ok' })),
  ],
  edges: [
    { id: 'first', from: 'start', to: 'choice' },
    { id: 'left', from: 'choice', to: 'a', outcome: 'left' },
    { id: 'right', from: 'choice', to: 'b', outcome: 'right' },
    { id: 'a', from: 'a', to: 'join' }, { id: 'b', from: 'b', to: 'join' },
  ],
})

test('all starters survive authoring, transport and editor parsing with no private layout fields', () => {
  for (const kind of workflowStarters) {
    const original = { ...workflowStarter(kind), layout: { start: { x: -20, y: 50 } } }
    const authored = workflowCommands.workflow_validate.schema.parse({ graph: original })
    assert.deepEqual(WorkflowGraphV2Schema.parse(JSON.parse(JSON.stringify(authored.graph))), original)
  }
  assert.equal(WorkflowGraphV2Schema.safeParse({ ...graph(), monitors: [
    { id: 'm', title: 'Watch', watches: ['a'], intervalSeconds: 60, tool: 'write' },
  ] }).success, false)
})
test('DPE propagates pruned branches and reserves a converging join once', () => {
  const g = WorkflowGraphV2Schema.parse(graph())
  const c = cursor()
  const wave = () => reserveWorkflowWave(g, c, 'manual').map(n => n.id)
  assert.deepEqual(wave(), ['start'])
  c.results.start = { state: 'completed' }
  assert.deepEqual(wave(), ['choice'])
  c.results.choice = { state: 'completed', outcome: 'right' }
  assert.deepEqual(wave(), ['b'])
  assert.equal(c.results.a?.state, 'skipped')
  c.results.b = { state: 'completed' }
  assert.deepEqual(wave(), ['join'])
  assert.deepEqual(wave(), [])
  const node = g.nodes[3]!
  assert.equal(workflowJoin({ ...node, joinMode: 'any' }, ['pending', 'satisfied']), 'ready')
  assert.equal(workflowJoin({ ...node, joinMode: 'all' }, ['pruned', 'satisfied']), 'pruned')
  assert.equal(workflowJoin({ ...node, joinMode: 'quorum', quorum: 2 }, ['satisfied', 'pending']), 'waiting')
  assert.equal(workflowJoin({ ...node, joinMode: 'settled' }, ['failed', 'satisfied']), 'ready')
})
test('bounded returns invalidate earlier results, exhaust at the gate and reject cycles', () => {
  const g = workflowStarter('Quick Bugfix')
  const c = cursor()
  for (let i = 1; i <= 3; i++) {
    c.results.passed = { state: 'completed', outcome: 'repair' }
    c.results.writer = { state: 'completed' }
    applyWorkflowReturns(g, c)
    assert.equal(!!c.results.writer, i === 3)
  }
  g.loops[0]!.maxIterations = 11
  assert.equal(WorkflowGraphV2Schema.safeParse(g).success, false)
  g.loops[0]!.maxIterations = 3
  g.edges.push({ id: 'cycle', from: 'review', to: 'writer' })
  assert.equal(WorkflowGraphV2Schema.safeParse(g).success, false)
})
test('precedence ignores input order, ties fail and selectors include triggers', () => {
  const facts = { projectId: 'p', boardId: 'b', ticketType: 'bug', ticketId: 't', trigger: { kind: 'ticket_assigned' as const, role: 'CTO' } }
  const board = { selector: { boardId: 'b' } }
  const typed = { selector: { ...board.selector, ticketType: 'bug' } }
  assert.equal(resolveWorkflowBinding([typed, board, { selector: { projectId: 'p' } }], facts), typed)
  assert.throws(() => resolveWorkflowBinding([typed, typed], facts), /AMBIGUOUS/)
  assert.equal(resolveWorkflowBinding([{ selector: { trigger: { kind: 'ticket_assigned', role: 'QA' } } }], facts), null)
})
test('guards skip, readiness waits and assertions fail without classification', async () => {
  const node = graph().nodes[1]!
  for (const [field, state] of Object.entries({ when: 'skipped', waitUntil: 'waiting', assert: 'failed' }))
    assert.equal((await evaluateWorkflowGate({ ...node, [field]: 'x' }, async () => false))?.state, state)
  assert.throws(() => projectWorkflowSource(['ticket.detail'], { ticket: { detail: '😀'.repeat(6200) } }), /24_KB/)
})
test('custom column IDs survive a rename and low confidence routes to unsure', () => {
  const node: WorkflowNodeV2 = { id: 'route', title: 'Route', type: 'classify', source: ['ticket.title'],
    config: { kind: 'choice', instructions: 'Choose column', optionsFrom: 'board.columns', minimumConfidence: 75 } }
  const config = workflowClassifierForColumns(node, [{ id: 'a', name: 'Backlog' }, { id: 'b', name: 'Čeká na dodání' }])
  const choose = (probability: number) => resolveWorkflowClassifierOutcome(config,
    { type: 'choice', choice: 'Čeká na dodání', probabilities: { 'Čeká na dodání': probability } })
  assert.equal(choose(0.99).outcome, 'b')
  assert.equal(choose(0.5).outcome, 'unsure')
  assert.deepEqual(config.stopOutcomes, [])
})
test('audit is read-only and evidence remains scoped to a single unit and head', () => {
  const audit = workflowStarter('Security Audit')
  assert.deepEqual(audit.nodes.map(n => n.type), ['trigger', 'classify'])
  assert.ok(workflowStarter('Quick Bugfix').nodes.some(n => n.type === 't3_session' && n.access === 'read_only'))
  const a = { repo: 'r', workUnit: 'a', generation: 1, headSha: 'old', provider: 'p', checkId: 'test',
    policyRevision: '1', environment: 's', attempt: 1 }
  const b = { ...a, workUnit: 'b' }
  assert.equal(workflowEvidenceCurrent(a, { ...a, headSha: 'new' }), false)
  assert.equal(workflowEvidenceCurrent(b, { ...b }), true)
})
test('unknown quota keeps the primary and confirmed fallback rechecks family policy', async () => {
  const plan = defaultScenarioPlan()
  const participant = plan.scenarios[0]!.participants[0]!
  participant.model = 'independent'
  participant.fallbacks.push({ model: 'writer', effort: 'high' })
  plan.guardRails.crossFamilyAgainstStepIds = ['upstream']
  const input = { test: async () => true, family: (m: string) => m, effort: () => 'medium',
    upstream: { upstream: ['writer'] }, quota: () => 'unknown' as const }
  assert.equal((await resolveWorkflowModels(plan, input)).participants[0]?.model, 'independent')
  await assert.rejects(resolveWorkflowModels(plan, { ...input, quota: m => m === 'writer' ? 'available' : 'exhausted' }), /CROSS_FAMILY/)
})

test('work units use local branch names without options or refspecs', () => {
  assert.ok(isWorkflowBranch('feature/ios-12'))
  for (const ref of ['HEAD', '-d', 'refs/heads/main', 'a:b', '.../head', 'bad.lock', 'x/', 'x//y', 'x @{}'])
    assert.equal(isWorkflowBranch(ref), false)
})

test('progress monitoring permits one bounded delta and no effect settings', () => {
  const base = graph()
  const monitor = { type: 'monitor_progress', id: 'dm', title: 'Watch', intervalSeconds: 90, watches: ['a'] }
  const parse = (extra: object) => WorkflowGraphV2Schema.safeParse({ ...base, monitors: [{ ...monitor, ...extra }] })
  const saved = parse({})
  assert.ok(saved.success)
  assert.equal(saved.data.monitors[0]!.tailMessages, 4)
  assert.equal(saved.data.monitors[0]!.maxCharsPerMessage, 320)
  for (const invalid of [{ tailMessages: 2 }, { tailMessages: 6 }, { maxCharsPerMessage: 1001 }, { afterPosition: -1 },
    { tool: 'dev_thread_start' }, { command: 'merge' }, { intervalSeconds: 0 }]) assert.ok(!parse(invalid).success)
})

test('blocking family and sibling exclusions skip incompatible choices without assuming exhausted quota', async () => {
  const plan = defaultScenarioPlan()
  const participants = plan.scenarios[0]!.participants
  participants[0]!.model = 'writer'
  participants[0]!.fallbacks.push({ model: 'review', effort: 'inherit' })
  participants.push({ model: 'review', effort: 'inherit', fallbacks: [{ model: 'independent', effort: 'high' }] })
  plan.guardRails.crossFamilyAgainstStepIds = ['write']
  const result = await resolveWorkflowModels(plan, { test: async () => true, family: m => m, effort: () => 'medium',
    upstream: { write: ['writer'] }, quota: () => 'unknown' })
  assert.deepEqual(result.participants.map(p => p.model), ['review', 'independent'])
  assert.equal(result.participants[0]!.effort, 'medium')
  const bad = workflowStarter('Quick Bugfix')
  Object.assign(bad.nodes.find(n => n.type === 'tool')!, { tool: 'not_permitted' })
  assert.equal(WorkflowGraphV2Schema.safeParse(bad).success, false)
})
