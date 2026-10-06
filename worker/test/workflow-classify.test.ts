import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  createLedgerDecisionClient,
  DecisionInputLimitError,
  type ClassifierModelClient,
} from '@nessie/runtime'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { WORKFLOW_SECRET_REDACTION } from '@nessie/team-admin'

import {
  buildWorkflowClassifierState,
  buildWorkflowClassifierUsage,
  describeWorkflowClassifierFailure,
  gateWorkflowStepBranch,
  runWorkflowClassifyStep,
} from '../src/control/workflow-classify.js'

// The classify step without a database or a decision model: what leaves for the classifier,
// how the call is attributed, and the sentence each failure becomes. The
// executor's own behaviour — which steps run, which are skipped — is proved
// against Postgres in test/db/workflow-classify.test.ts.

const SECRET_REF = 'secret_mcp_cafedeadbeef'
const TAINTED = new Set([SECRET_REF])
const NOTHING_TAINTED: ReadonlySet<string> = new Set()

const organizationId = '11111111-1111-4111-8111-111111111111'
const teamId = '22222222-2222-4222-8222-222222222222'
const userId = '33333333-3333-4333-8333-333333333333'
const workflowRunId = '44444444-4444-4444-8444-444444444444'
const stepRunId = '55555555-5555-4555-8555-555555555555'

const actorContext: AuthorizedActionContext = {
  actionContext: { purpose: 'test', requestId: 'run-now-request' },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
}

// Multilingual and misspelled on purpose: nothing here may depend on the
// language or the spelling of what a person wrote.
const TRIAGE = {
  instructions: 'Co zákazník potřebuje? (píše i s chybami / writes with typos)',
  kind: 'choice',
  options: [
    { description: 'Chce vrátit peníze', id: 'refund', label: 'Vrácení peněz' },
    { description: 'アプリの不具合', id: 'bug', label: '不具合' },
    { id: 'other', label: 'Other' },
  ],
}
const MESSAGE = 'helo, i wnat my mony back pls!! objednavka dorazila rozbitá 😡'

type Classify = ClassifierModelClient['classify']
type ClassifyInput = Parameters<Classify>[0]

const fakeClassifier = (answer: Awaited<ReturnType<Classify>> | Error) => {
  const calls: ClassifyInput[] = []
  const classifier: ClassifierModelClient = {
    classify: async (input) => {
      calls.push(input)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return { calls, classifier }
}

// The step is started — and its lease heartbeated — through two writes, and a
// run nobody started is looked up once to see whether a trigger fired it. No
// run here was, so that read finds none; trigger-fired runs are proved in
// workflow-ledger-origin.test.ts and against Postgres.
const fakePrisma = () => {
  const started: Array<{ data: Record<string, unknown>; where: { id: string } }> = []
  const prisma = {
    workflowRun: { findUnique: async () => null },
    workflowStepRun: {
      update: async (args: { data: Record<string, unknown>; where: { id: string } }) => {
        started.push(args)
        return {}
      },
      updateMany: async () => ({ count: 0 }),
    },
  } as unknown as PrismaClient
  return { prisma, started }
}

const run = async (input: {
  answer?: Awaited<ReturnType<Classify>> | Error
  noClassifier?: boolean
  stepInput: Record<string, unknown>
  stepSnapshots?: Record<string, { output: unknown; status: string }>
  taintedRefs?: ReadonlySet<string>
  workflowInput?: unknown
}) => {
  const { calls, classifier } = fakeClassifier(input.answer ?? new Error('no answer scripted'))
  const { prisma, started } = fakePrisma()
  const result = await runWorkflowClassifyStep({
    actorContext,
    classifier: input.noClassifier ? undefined : classifier,
    prisma,
    stepInput: input.stepInput,
    stepRun: { id: stepRunId, title: 'Triage' },
    stepSnapshots: input.stepSnapshots ?? {},
    taintedRefs: input.taintedRefs ?? NOTHING_TAINTED,
    workflowInput: input.workflowInput ?? {},
    workflowRunId,
  })
  return { calls, result, started }
}

test('a step on the main path always runs; one on a path runs only for its outcome', () => {
  const classifier = (status: string, outcome?: string) =>
    [{ output: outcome ? { outcome } : null, status, stepKey: 'triage' }]
  const refund = { outcome: 'refund', step: 'triage' }

  assert.equal(gateWorkflowStepBranch(undefined, classifier('completed', 'bug')), 'taken')
  assert.equal(gateWorkflowStepBranch(refund, classifier('completed', 'refund')), 'taken')
  assert.equal(gateWorkflowStepBranch(refund, classifier('completed', 'bug')), 'not_taken')
  // A classifier that was itself skipped takes none of its paths.
  assert.equal(gateWorkflowStepBranch(refund, classifier('skipped')), 'not_taken')
  assert.equal(gateWorkflowStepBranch(refund, classifier('pending')), 'not_taken')
  // An outcome recorded by a step that did not complete is not an outcome.
  assert.equal(gateWorkflowStepBranch(refund, classifier('failed', 'refund')), 'not_taken')
  assert.equal(gateWorkflowStepBranch(refund, []), 'not_taken')
  // A stored marker that does not parse is neither taken nor skipped.
  assert.equal(gateWorkflowStepBranch(null, classifier('completed', 'refund')), 'invalid')
})

test('an explicit source is what the classifier reads, with the workflow’s secret references redacted', () => {
  assert.equal(
    buildWorkflowClassifierState({
      source: `${MESSAGE} token=${SECRET_REF}`,
      stepSnapshots: { fetch: { output: { ignored: true }, status: 'completed' } },
      taintedRefs: TAINTED,
      workflowInput: { ignored: true },
    }),
    `${MESSAGE} token=${WORKFLOW_SECRET_REDACTION}`,
  )
  assert.deepEqual(
    buildWorkflowClassifierState({
      source: { body: MESSAGE, credentials: [SECRET_REF], nested: { ref: SECRET_REF } },
      stepSnapshots: {},
      taintedRefs: TAINTED,
      workflowInput: {},
    }),
    { body: MESSAGE, credentials: [WORKFLOW_SECRET_REDACTION], nested: { ref: WORKFLOW_SECRET_REDACTION } },
  )
  // The protocol takes text, a record or a list; any other value travels as its text.
  for (const [source, expected] of [[42, '42'], [false, 'false'], [null, 'null']] as const) {
    assert.equal(
      buildWorkflowClassifierState({ source, stepSnapshots: {}, taintedRefs: TAINTED, workflowInput: {} }),
      expected,
    )
  }
})

test('without a source the classifier reads the run’s input and every completed step’s output, redacted', () => {
  assert.deepEqual(
    buildWorkflowClassifierState({
      source: undefined,
      stepSnapshots: {
        fetch: { output: { result: { body: MESSAGE, auth: SECRET_REF } }, status: 'completed' },
        // Not finished, skipped or failed: nothing a classification may rest on.
        later: { output: null, status: 'pending' },
        other_path: { output: { result: 'never ran' }, status: 'skipped' },
        this_step: { output: null, status: 'running' },
      },
      taintedRefs: TAINTED,
      workflowInput: { subject: 'Reklamace', token: `Bearer ${SECRET_REF}` },
    }),
    {
      input: { subject: 'Reklamace', token: `Bearer ${WORKFLOW_SECRET_REDACTION}` },
      steps: { fetch: { result: { body: MESSAGE, auth: WORKFLOW_SECRET_REDACTION } } },
    },
  )
})

test('the call is attributed to the run’s starter, its team, the workflow run and the step run', () => {
  const usage = buildWorkflowClassifierUsage({ actorContext, stepRunId, workflowRunId })
  assert.equal(usage.organizationId, organizationId)
  assert.equal(usage.teamId, teamId)
  assert.equal(usage.userId, userId)
  assert.equal(usage.actorId, userId)
  assert.equal(usage.actorType, 'user')
  assert.equal(usage.runId, workflowRunId)
  assert.equal(usage.correlationId, workflowRunId)
  assert.equal(usage.requestId, `workflow-classifier:${stepRunId}`)
  assert.equal(usage.toolCallId, stepRunId)
  assert.equal(usage.agentKind, 'system')

  // A run an agent started is attributed to that agent, as `web_search` does.
  const agentId = '66666666-6666-4666-8666-666666666666'
  const byAgent = buildWorkflowClassifierUsage({
    actorContext: { ...actorContext, actor: { actorId: agentId, actorType: 'agent', roles: [] } },
    stepRunId,
    workflowRunId,
  })
  assert.equal(byAgent.agentId, agentId)
  assert.equal(byAgent.agentKind, 'shared')
})

test('a choice is asked by label and leaves the outcome id for the paths to read', async () => {
  const { calls, result, started } = await run({
    answer: { type: 'choice', choice: 'Vrácení peněz', probabilities: { 'Vrácení peněz': 0.92, 不具合: 0.05, Other: 0.03 } },
    stepInput: { ...TRIAGE, source: MESSAGE, workflowDesigner: { x: 10, y: 20 } },
  })

  assert.deepEqual(result, {
    ok: true,
    output: {
      choice: 'refund',
      confident: true,
      kind: 'choice',
      label: 'Vrácení peněz',
      outcome: 'refund',
      probabilities: { bug: 5, other: 3, refund: 92 },
      value: 92,
    },
    summary: 'Classifier chose "Vrácení peněz" (92% sure).',
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0]?.question, {
    type: 'choice',
    instructions: TRIAGE.instructions,
    // An option without a description describes itself.
    criteria: { 'Vrácení peněz': 'Chce vrátit peníze', 不具合: 'アプリの不具合', Other: 'Other' },
  })
  assert.equal(calls[0]?.state, MESSAGE)
  assert.equal(calls[0]?.usage.requestId, `workflow-classifier:${stepRunId}`)
  // Started under a lease before the model is asked, with the input it ran on.
  assert.equal(started.length, 1)
  assert.equal(started[0]?.where.id, stepRunId)
  assert.equal(started[0]?.data['status'], 'running')
  assert.equal(typeof started[0]?.data['leaseOwnerId'], 'string')
  assert.ok(started[0]?.data['leaseExpiresAt'] instanceof Date)
})

test('a choice below its minimum confidence follows the "unsure" outcome', async () => {
  const { result } = await run({
    answer: { type: 'choice', choice: '不具合', probabilities: { 'Vrácení peněz': 0.35, 不具合: 0.41, Other: 0.24 } },
    stepInput: { ...TRIAGE, minimumConfidence: 70, source: 'nefunguje to?? nebo chci penize, nevim' },
  })
  assert.equal(result.ok, true)
  assert.ok(result.ok)
  assert.equal(result.output.outcome, 'unsure')
  assert.equal(result.output.choice, 'bug')
  assert.equal(result.output.confident, false)
  assert.equal(result.summary, 'Classifier was not sure: its best option reached 41%.')
})

test('yes/no and score answers become their outcomes', async () => {
  const yesNo = await run({
    answer: { type: 'boolean', probability: 0.38 },
    stepInput: {
      instructions: 'Ist das eine Beschwerde?', kind: 'yes_no', noMeans: 'keine Beschwerde', threshold: 35,
      yesMeans: 'eine Beschwerde',
    },
    workflowInput: { text: 'Das Paket kam kaput an :(' },
  })
  assert.deepEqual(yesNo.result, {
    ok: true,
    output: { confident: true, kind: 'yes_no', label: 'Yes', outcome: 'yes', value: 38 },
    summary: 'Classifier answered "Yes" (38% likely yes).',
  })
  assert.deepEqual(yesNo.calls[0]?.question, {
    type: 'boolean',
    instructions: 'Ist das eine Beschwerde?',
    criteria: { true: 'eine Beschwerde', false: 'keine Beschwerde' },
  })
  // No source: the default state.
  assert.deepEqual(yesNo.calls[0]?.state, { input: { text: 'Das Paket kam kaput an :(' }, steps: {} })

  const score = await run({
    answer: { type: 'score', score: 1.7, probabilities: { 0: 0.02, 1: 0.26, 2: 0.72 } },
    stepInput: {
      bands: [{ from: 0, id: 'low', label: 'Nízká' }, { from: 50, id: 'high', label: 'Vysoká' }],
      instructions: 'Jak naléhavé to je?',
      kind: 'score',
      levels: ['počká', 'tento týden', 'hned'],
      source: 'web je dole uz hodinu!!!',
    },
  })
  assert.deepEqual(score.result, {
    ok: true,
    output: {
      confident: true, kind: 'score', label: 'Vysoká', outcome: 'high',
      probabilities: { 0: 2, 1: 26, 2: 72 }, value: 85,
    },
    summary: 'Classifier scored this 85 out of 100: "Vysoká".',
  })
  assert.deepEqual(score.calls[0]?.question, {
    type: 'score', instructions: 'Jak naléhavé to je?', criteria: ['počká', 'tento týden', 'hned'],
  })
})

test('a secret reference never leaves through the question or the source', async () => {
  const { calls, started } = await run({
    answer: { type: 'boolean', probability: 0.9 },
    stepInput: {
      instructions: `Is this request authorised? key=${SECRET_REF}`,
      kind: 'yes_no',
      source: { header: `Bearer ${SECRET_REF}`, text: MESSAGE },
      yesMeans: SECRET_REF,
    },
    taintedRefs: TAINTED,
  })
  const sent = JSON.stringify({ question: calls[0]?.question, state: calls[0]?.state })
  assert.ok(!sent.includes(SECRET_REF), sent)
  assert.ok(sent.includes(WORKFLOW_SECRET_REDACTION))
  assert.ok(sent.includes(MESSAGE))
  // Nor does it survive into the step's persisted input.
  assert.ok(!JSON.stringify(started[0]?.data['input']).includes(SECRET_REF))
})

test('a step that is not configured correctly fails before the model is asked', async () => {
  const { calls, result, started } = await run({
    answer: { type: 'boolean', probability: 0.9 },
    stepInput: { ...TRIAGE, options: [TRIAGE.options[0]] },
  })
  assert.equal(result.ok, false)
  assert.match(result.summary, /^Classifier step "Triage" is not valid in "options": /)
  assert.equal(calls.length, 0)
  assert.equal(started.length, 0)
})

test('an installation without Ledger has no decision model, and says so', async () => {
  const { result, started } = await run({ noClassifier: true, stepInput: { ...TRIAGE, source: MESSAGE } })
  assert.deepEqual(result, {
    ok: false,
    summary:
      'This step needs a decision model, which an installation reaches through Ledger. This installation is not connected to Ledger, so the step cannot run.',
  })
  assert.equal(started.length, 0)
})

test('each failure of the call becomes a sentence a workflow author can act on', async () => {
  const failed = async (answer: Awaited<ReturnType<Classify>> | Error) =>
    (await run({ answer, stepInput: { ...TRIAGE, source: MESSAGE } })).result

  assert.deepEqual(await failed(new DecisionInputLimitError('question_bytes', 'answer')), {
    ok: false,
    summary:
      `The classifier's source is larger than the decision model accepts (24 KB together with the question) — narrow what it reads.`,
  })
  assert.deepEqual(await failed(new Error('vercel evaluate request failed with HTTP 503: upstream unavailable')), {
    ok: false,
    summary: 'The decision model could not answer: vercel evaluate request failed with HTTP 503: upstream unavailable',
  })
  assert.deepEqual(await failed(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), {
    ok: false,
    summary: 'The decision model could not answer: The operation was aborted due to timeout',
  })
  // The right type of answer for the wrong question, and an option the step does not have.
  assert.deepEqual(await failed({ type: 'boolean', probability: 0.5 }), {
    ok: false,
    summary: 'Expected a choice answer.',
  })
  assert.deepEqual(
    await failed({ type: 'choice', choice: 'Shipping', probabilities: { Shipping: 1 } }),
    { ok: false, summary: 'The answer names an option this step does not have.' },
  )
  assert.equal(describeWorkflowClassifierFailure('not an error'), 'The decision model could not answer.')
})

test('a run that names nobody, and that no trigger fired, cannot be signed for Ledger', async () => {
  // The real client: Ledger attribution is refused before anything is dialed.
  let dialed = false
  const classifier = createLedgerDecisionClient({
    apiKey: 'synthetic-test-key',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
    transport: {
      fetchImpl: async () => {
        dialed = true
        return Response.json({})
      },
      resolveHost: async () => ['8.8.8.8'],
    },
  })
  const result = await runWorkflowClassifyStep({
    // A service actor with no trigger behind the run: nobody to sign as.
    actorContext: {
      ...actorContext,
      actor: { actorId: '77777777-7777-4777-8777-777777777777', actorType: 'service', roles: ['system'] },
    },
    classifier,
    prisma: fakePrisma().prisma,
    stepInput: { ...TRIAGE, source: MESSAGE },
    stepRun: { id: stepRunId, title: 'Triage' },
    stepSnapshots: {},
    taintedRefs: NOTHING_TAINTED,
    workflowInput: {},
    workflowRunId,
  })
  assert.deepEqual(result, {
    ok: false,
    summary:
      'The decision model could not be asked: Ledger needs the person and team a run acts for, and this run does not name both.',
  })
  assert.equal(dialed, false)
})
