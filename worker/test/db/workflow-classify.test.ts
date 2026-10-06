import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type Prisma } from '@prisma/client'
import type { ClassifierModelClient } from '@nessie/runtime'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  WORKFLOW_SECRET_REDACTION,
  createWorkflowTemplateForActor,
  installWorkflowTemplateForActor,
  startWorkflowRunForActor,
  updateWorkflowTemplateForActor,
} from '@nessie/team-admin'

import { executeWorkflowRun } from '../../src/control/workflows.js'
import { loadWorkflowGraph } from '../../src/run/workflows.js'
import { runDatabaseTest } from './support.js'

// The classify step against the real executor: the path the answer selects
// runs, every other path ends `skipped`, and the run still completes. The
// decision model is the one thing scripted — a fake `ClassifierModelClient` —
// so every step status, every state write and every summary asserted here is
// the worker's own. Assertions are scoped to this file's seed; the only queue
// rows these paths write are the terminal events and one start job, cleaned up
// by run id.

type Seed = {
  installationId: string
  organizationId: string
  projectId: string
  teamId: string
  userId: string
}

const SECRET_REF = 'secret_mcp_cafedeadbeef'

// Multilingual and misspelled on purpose: nothing in the executor may depend
// on the language or spelling of what a person wrote.
const MESSAGE = 'helo, i wnat my mony back pls!! objednavka dorazila rozbitá 😡'
const TRIAGE_QUESTION = 'Co zákazník potřebuje? (píše i s chybami / writes with typos)'
const SEVERITY_QUESTION = '本番環境に影響がありますか？'

const seedInstallation = async (
  prisma: PrismaClient,
  input: { resolvedBindings?: Record<string, unknown> } = {},
): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `wf-classify ${randomUUID()}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Workflow Owner', email: `wf-${randomUUID()}@example.com` },
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const template = await prisma.workflowTemplate.create({
    data: {
      createdByActorId: user.id,
      createdByActorType: 'user',
      graphJson: { steps: [] },
      name: `wf ${randomUUID()}`,
      organizationId: org.id,
    },
  })
  const installation = await prisma.workflowInstallation.create({
    data: {
      createdByActorId: user.id,
      createdByActorType: 'user',
      organizationId: org.id,
      projectId: project.id,
      resolvedBindings: (input.resolvedBindings ?? {}) as Prisma.InputJsonValue,
      status: 'active',
      teamId: team.id,
      workflowTemplateId: template.id,
      workflowTemplateVersion: 1,
    },
  })
  return {
    installationId: installation.id,
    organizationId: org.id,
    projectId: project.id,
    teamId: team.id,
    userId: user.id,
  }
}

const seedRun = (
  prisma: PrismaClient,
  seed: Seed,
  input: { graph: Record<string, unknown>; workflowInput?: Record<string, unknown> },
) =>
  prisma.workflowRun.create({
    data: {
      graphSnapshot: input.graph as Prisma.InputJsonValue,
      input: (input.workflowInput ?? {}) as Prisma.InputJsonValue,
      installationId: seed.installationId,
      organizationId: seed.organizationId,
      startedByActorId: seed.userId,
      startedByActorType: 'user',
    },
  })

const actorContextOf = (seed: Seed): AuthorizedActionContext => ({
  actionContext: { purpose: 'test', requestId: randomUUID() },
  actor: { actorId: seed.userId, actorType: 'user', roles: ['owner'] },
  tenant: {
    organizationId: parseOrganizationId(seed.organizationId),
    projectId: parseProjectId(seed.projectId),
    teamId: parseTeamId(seed.teamId),
  },
})

type ClassifyInput = Parameters<ClassifierModelClient['classify']>[0]
type ClassifyAnswer = Awaited<ReturnType<ClassifierModelClient['classify']>>

/** The decision model, scripted: one answer (or failure) per question, by its instructions. */
const scriptedClassifier = (script: Record<string, ClassifyAnswer | Error>) => {
  const calls: ClassifyInput[] = []
  const classifier: ClassifierModelClient = {
    classify: async (input) => {
      calls.push(input)
      const answer = script[input.question.instructions]
      if (!answer) throw new Error(`No scripted answer for "${input.question.instructions}"`)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return { calls, classifier }
}

const execute = (
  prisma: PrismaClient,
  seed: Seed,
  workflowRunId: string,
  classifier?: ClassifierModelClient,
) =>
  executeWorkflowRun({
    actorContext: actorContextOf(seed),
    ...(classifier ? { classifier } : {}),
    ledgerIdentity: null,
    prisma,
    workflowRunId,
  })

const cleanup = async (prisma: PrismaClient, seeds: Seed[], runIds: string[]) => {
  for (const runId of runIds) {
    await prisma.$executeRaw`
      DELETE FROM queue_jobs
      WHERE (topic = 'trigger.event.dispatch' AND payload->'payload'->>'workflowRunId' = ${runId})
         OR (topic = 'workflow.run.execute' AND payload->>'workflowRunId' = ${runId})
    `.catch(() => undefined)
  }
  await prisma.organization.deleteMany({
    where: { id: { in: seeds.map((seed) => seed.organizationId) } },
  })
  await prisma.user.deleteMany({ where: { id: { in: seeds.map((seed) => seed.userId) } } })
}

const stepRunsOf = async (prisma: PrismaClient, workflowRunId: string) => {
  const rows = await prisma.workflowStepRun.findMany({
    orderBy: { sequence: 'asc' },
    where: { workflowRunId },
  })
  return Object.fromEntries(rows.map((row) => [row.stepKey, row]))
}

const statusesOf = async (prisma: PrismaClient, workflowRunId: string) => {
  const rows = await prisma.workflowStepRun.findMany({
    orderBy: { sequence: 'asc' },
    select: { status: true, stepKey: true },
    where: { workflowRunId },
  })
  return rows.map((row) => `${row.stepKey}:${row.status}`)
}

/** What each path's work actually wrote — the proof that a skipped step did not run. */
const stateOf = async (prisma: PrismaClient, seed: Seed) => {
  const rows = await prisma.workflowStateEntry.findMany({
    where: { workflowInstallationId: seed.installationId },
  })
  return Object.fromEntries(rows.map((row) => [row.key, row.value]))
}

// Deterministic work for a path: `state_put` returns the value it wrote, so a
// step both proves it ran and leaves an output a later step can bind.
const write = (id: string, value: unknown, branch?: unknown, extra: Record<string, unknown> = {}) => ({
  ...(branch === undefined ? {} : { branch }),
  id,
  input: { key: id, toolName: 'state_put', value },
  title: id,
  type: 'tool',
  ...extra,
})

const triage = (input: Record<string, unknown> = {}, branch?: unknown) => ({
  ...(branch === undefined ? {} : { branch }),
  id: 'triage',
  input: {
    instructions: TRIAGE_QUESTION,
    kind: 'choice',
    options: [
      { description: 'Chce vrátit peníze', id: 'refund', label: 'Vrácení peněz' },
      { description: 'アプリの不具合', id: 'bug', label: '不具合' },
      { description: 'Anything else', id: 'other', label: 'Other' },
    ],
    ...input,
  },
  title: 'Triage',
  type: 'classify',
})

const chose = (label: 'Other' | 'Vrácení peněz' | '不具合', probability = 0.92): ClassifyAnswer => {
  const rest = (1 - probability) / 2
  return {
    type: 'choice',
    choice: label,
    probabilities: Object.fromEntries(
      ['Vrácení peněz', '不具合', 'Other'].map((option) => [option, option === label ? probability : rest]),
    ),
  }
}

const refund = { outcome: 'refund', step: 'triage' }
const bug = { outcome: 'bug', step: 'triage' }

runDatabaseTest('the chosen path runs, the others end skipped, and the run completes', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const run = await seedRun(prisma, seed, {
    graph: {
      steps: [
        write('fetch', { text: MESSAGE }),
        triage({ source: '{{ steps.fetch.output.result.value.text }}', stopOutcomes: ['other'] }),
        write('refund_note', 'Refund for: {{ steps.triage.output.label }}', refund),
        write('refund_done', '{{ steps.refund_note.output.result.value }} ✓', refund),
        // `branch` is read before `when:`, so a guard that could never be
        // evaluated does not fail a step whose path was not taken.
        write('bug_note', 'bug', bug, { when: 'workflow.input.[' }),
        write('bug_done', '{{ steps.bug_note.output.result.value }}', bug),
      ],
    },
  })
  t.after(async () => {
    await cleanup(prisma, [seed], [run.id])
    await prisma.$disconnect()
  })
  const scripted = scriptedClassifier({ [TRIAGE_QUESTION]: chose('Vrácení peněz') })

  await execute(prisma, seed, run.id, scripted.classifier)

  assert.deepEqual(await statusesOf(prisma, run.id), [
    'fetch:completed',
    'triage:completed',
    'refund_note:completed',
    'refund_done:completed',
    'bug_note:skipped',
    'bug_done:skipped',
  ])
  const steps = await stepRunsOf(prisma, run.id)
  assert.deepEqual(steps['triage']?.output, {
    choice: 'refund',
    confident: true,
    kind: 'choice',
    label: 'Vrácení peněz',
    outcome: 'refund',
    probabilities: { bug: 4, other: 4, refund: 92 },
    value: 92,
  })
  assert.equal(steps['bug_note']?.errorMessage, 'Skipped: this path was not taken.')
  assert.equal(steps['bug_done']?.errorMessage, 'Skipped: this path was not taken.')
  assert.equal(steps['triage']?.leaseOwnerId, null, 'a finished step holds no lease')

  // Only the taken path's work happened, and it could bind the classifier's output.
  assert.deepEqual(await stateOf(prisma, seed), {
    fetch: { text: MESSAGE },
    refund_done: 'Refund for: Vrácení peněz ✓',
    refund_note: 'Refund for: Vrácení peněz',
  })

  // The model was asked once, about the resolved source, as the person who started the run.
  assert.equal(scripted.calls.length, 1)
  assert.equal(scripted.calls[0]?.state, MESSAGE)
  assert.equal(scripted.calls[0]?.usage.organizationId, seed.organizationId)
  assert.equal(scripted.calls[0]?.usage.teamId, seed.teamId)
  assert.equal(scripted.calls[0]?.usage.userId, seed.userId)
  assert.equal(scripted.calls[0]?.usage.runId, run.id)
  assert.equal(scripted.calls[0]?.usage.correlationId, run.id)
  assert.equal(scripted.calls[0]?.usage.requestId, `workflow-classifier:${steps['triage']?.id}`)

  const finished = await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(finished.status, 'completed')
})

runDatabaseTest('a nested classifier under an outcome that was not taken is skipped with its own steps', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, { resolvedBindings: { apiKey: SECRET_REF } })
  const severity = { outcome: 'yes', step: 'severity' }
  const graph = {
    steps: [
      write('fetch', { auth: SECRET_REF, text: MESSAGE }),
      triage(),
      write('refund_note', 'refund', refund),
      {
        branch: bug,
        id: 'severity',
        // No source: the classifier reads the run's input and what finished steps left.
        input: { instructions: SEVERITY_QUESTION, kind: 'yes_no', threshold: 60 },
        title: 'Severity',
        type: 'classify',
      },
      write('page_oncall', 'paged: {{ steps.severity.output.value }}', severity),
      write('queue_fix', 'queued', { outcome: 'no', step: 'severity' }),
    ],
  }
  const untaken = await seedRun(prisma, seed, { graph, workflowInput: { ticket: 'T-1' } })
  const taken = await seedRun(prisma, seed, { graph, workflowInput: { ticket: 'T-2' } })
  t.after(async () => {
    await cleanup(prisma, [seed], [untaken.id, taken.id])
    await prisma.$disconnect()
  })

  // Triage takes the refund path: the nested classifier is never asked.
  const first = scriptedClassifier({ [TRIAGE_QUESTION]: chose('Vrácení peněz') })
  await execute(prisma, seed, untaken.id, first.classifier)

  assert.deepEqual(await statusesOf(prisma, untaken.id), [
    'fetch:completed',
    'triage:completed',
    'refund_note:completed',
    'severity:skipped',
    'page_oncall:skipped',
    'queue_fix:skipped',
  ])
  assert.deepEqual(first.calls.map((call) => call.question.instructions), [TRIAGE_QUESTION])
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: untaken.id } })).status, 'completed')

  // Triage takes the bug path: the nested classifier decides between its own two.
  const second = scriptedClassifier({
    [SEVERITY_QUESTION]: { type: 'boolean', probability: 0.88 },
    [TRIAGE_QUESTION]: chose('不具合'),
  })
  await execute(prisma, seed, taken.id, second.classifier)

  assert.deepEqual(await statusesOf(prisma, taken.id), [
    'fetch:completed',
    'triage:completed',
    'refund_note:skipped',
    'severity:completed',
    'page_oncall:completed',
    'queue_fix:skipped',
  ])
  assert.deepEqual(second.calls.map((call) => call.question.instructions), [TRIAGE_QUESTION, SEVERITY_QUESTION])
  assert.deepEqual((await stepRunsOf(prisma, taken.id))['severity']?.output, {
    confident: true, kind: 'yes_no', label: 'Yes', outcome: 'yes', value: 88,
  })
  assert.equal((await stateOf(prisma, seed))['page_oncall'], 'paged: 88')
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: taken.id } })).status, 'completed')

  // The default state is the run's input and the completed steps only — the
  // skipped refund step is absent — and the installation's secret reference,
  // which a step output carried verbatim, does not leave for the model.
  const state = second.calls[1]?.state as { input: unknown; steps: Record<string, unknown> }
  assert.deepEqual(state.input, { ticket: 'T-2' })
  assert.deepEqual(Object.keys(state.steps).sort(), ['fetch', 'triage'])
  assert.equal((state.steps['triage'] as { outcome: string }).outcome, 'bug')
  const sent = JSON.stringify(second.calls)
  assert.ok(!sent.includes(SECRET_REF))
  assert.ok(sent.includes(WORKFLOW_SECRET_REDACTION))
})

runDatabaseTest('a classifier whose outcome carries no steps completes the run', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const gate = {
    id: 'gate',
    input: {
      instructions: 'Je to stížnost? / Is this a complaint?',
      kind: 'yes_no',
      source: '{{ workflow.input.text }}',
      stopOutcomes: ['no'],
    },
    title: 'Gate',
    type: 'classify',
  }
  const gated = await seedRun(prisma, seed, {
    graph: { steps: [gate, write('notify', 'complaint', { outcome: 'yes', step: 'gate' })] },
    workflowInput: { text: 'dekuju, vse v poradku :)' },
  })
  const alone = await seedRun(prisma, seed, {
    graph: { steps: [gate] },
    workflowInput: { text: 'dekuju, vse v poradku :)' },
  })
  t.after(async () => {
    await cleanup(prisma, [seed], [gated.id, alone.id])
    await prisma.$disconnect()
  })
  const scripted = scriptedClassifier({ [gate.input.instructions]: { type: 'boolean', probability: 0.08 } })

  // "No" stops: the one step on "yes" is skipped and nothing is left to do.
  await execute(prisma, seed, gated.id, scripted.classifier)
  assert.deepEqual(await statusesOf(prisma, gated.id), ['gate:completed', 'notify:skipped'])
  assert.equal(((await stepRunsOf(prisma, gated.id))['gate']?.output as { outcome: string }).outcome, 'no')
  assert.deepEqual(await stateOf(prisma, seed), {})
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: gated.id } })).status, 'completed')

  // A classifier that is the last step ends the run with its own answer.
  await execute(prisma, seed, alone.id, scripted.classifier)
  assert.deepEqual(await statusesOf(prisma, alone.id), ['gate:completed'])
  const finished = await prisma.workflowRun.findUniqueOrThrow({ where: { id: alone.id } })
  assert.equal(finished.status, 'completed')
  assert.equal(finished.summary, 'Classifier answered "No" (8% likely yes).')
  assert.equal(scripted.calls[1]?.state, 'dekuju, vse v poradku :)')
})

runDatabaseTest('a classifier that fails fails the run and leaves the rest skipped', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const graph = {
    steps: [
      triage({ source: MESSAGE }),
      write('refund_note', 'refund', refund),
      write('bug_note', 'bug', bug),
    ],
  }
  const unavailable = await seedRun(prisma, seed, { graph })
  const offLedger = await seedRun(prisma, seed, { graph })
  const invented = await seedRun(prisma, seed, { graph })
  t.after(async () => {
    await cleanup(prisma, [seed], [unavailable.id, offLedger.id, invented.id])
    await prisma.$disconnect()
  })
  const expectFailed = async (workflowRunId: string, summary: string) => {
    assert.deepEqual(await statusesOf(prisma, workflowRunId), [
      'triage:failed',
      'refund_note:skipped',
      'bug_note:skipped',
    ])
    assert.equal((await stepRunsOf(prisma, workflowRunId))['triage']?.errorMessage, summary)
    const finished = await prisma.workflowRun.findUniqueOrThrow({ where: { id: workflowRunId } })
    assert.equal(finished.status, 'failed')
    assert.equal(finished.summary, summary)
  }

  // The decision model is unreachable: the step fails with what the provider said.
  await execute(prisma, seed, unavailable.id, scriptedClassifier({
    [TRIAGE_QUESTION]: new Error('vercel evaluate request failed with HTTP 503: upstream unavailable'),
  }).classifier)
  await expectFailed(
    unavailable.id,
    'The decision model could not answer: vercel evaluate request failed with HTTP 503: upstream unavailable',
  )

  // An installation on a direct provider endpoint has no decision model, and no other model stands in.
  await execute(prisma, seed, offLedger.id)
  await expectFailed(
    offLedger.id,
    'This step needs a decision model, which an installation reaches through Ledger. This installation is not connected to Ledger, so the step cannot run.',
  )

  // An answer naming an option the step does not have is not a path.
  await execute(prisma, seed, invented.id, scriptedClassifier({
    [TRIAGE_QUESTION]: { type: 'choice', choice: 'Shipping', probabilities: { Shipping: 1 } },
  }).classifier)
  await expectFailed(invented.id, 'The answer names an option this step does not have.')

  assert.deepEqual(await stateOf(prisma, seed), {}, 'no path ran in any of the three')
})

runDatabaseTest('a stored branch that does not parse fails closed', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const run = await seedRun(prisma, seed, {
    graph: {
      steps: [
        triage({ source: MESSAGE }),
        write('refund_note', 'refund', refund),
        // Written around the validator: the outcome is missing, so the step
        // belongs to no path anyone can name.
        write('damaged', 'must never be written', { step: 'triage' }),
        write('refund_done', 'done', refund),
      ],
    },
  })
  t.after(async () => {
    await cleanup(prisma, [seed], [run.id])
    await prisma.$disconnect()
  })

  await execute(prisma, seed, run.id, scriptedClassifier({ [TRIAGE_QUESTION]: chose('Vrácení peněz') }).classifier)

  // Neither run on every path nor quietly skipped: the step fails, and so does the run.
  assert.deepEqual(await statusesOf(prisma, run.id), [
    'triage:completed',
    'refund_note:completed',
    'damaged:failed',
    'refund_done:skipped',
  ])
  assert.equal(
    (await stepRunsOf(prisma, run.id))['damaged']?.errorMessage,
    'Workflow step has an invalid branch, so the path it belongs to is unknown.',
  )
  assert.deepEqual(await stateOf(prisma, seed), { refund_note: 'refund' })
  assert.equal((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status, 'failed')
})

runDatabaseTest('a branch survives authoring, the installation pin and the run snapshot', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma)
  const actorContext = actorContextOf(seed)
  const graph = (stopOutcomes: string[]) => ({
    steps: [
      triage({ source: '{{ workflow.input.text }}', stopOutcomes }),
      write('refund_note', 'refund', refund),
      write('bug_note', 'bug', bug),
    ],
  })
  const runIds: string[] = []
  t.after(async () => {
    await cleanup(prisma, [seed], runIds)
    await prisma.$disconnect()
  })

  // The functions the Admin routes and the Personal Assistant both author through.
  const created = await createWorkflowTemplateForActor(prisma, actorContext, {
    graph: graph([]),
    name: `classified ${randomUUID()}`,
  })
  const updated = await updateWorkflowTemplateForActor(
    prisma, actorContext, created.id, { graph: graph(['other']), name: created.name }, created.version,
  )
  assert.ok(updated)
  const installed = await installWorkflowTemplateForActor(prisma, actorContext, created.id, {})
  assert.ok(installed)
  const started = await startWorkflowRunForActor(prisma, actorContext, installed.installation.id, {
    input: { text: MESSAGE },
  })
  assert.ok(started)
  runIds.push(started.id)

  const stored = (value: unknown) =>
    (value as { steps: Array<{ branch?: unknown; id: string }> }).steps.map((step) => [step.id, step.branch])
  const expected = [['triage', undefined], ['refund_note', refund], ['bug_note', bug]]
  assert.deepEqual(stored(updated.graphJson), expected)
  assert.deepEqual(stored(installed.installation.pinnedGraphJson), expected)
  assert.deepEqual(stored(started.graphSnapshot), expected)

  const loaded = await loadWorkflowGraph(prisma, started.id)
  assert.deepEqual(loaded?.graph.steps.map((step) => [step.id, step.branch]), expected)
  // A step on the main path has no `branch` key at all — not a malformed one.
  assert.equal(loaded && 'branch' in loaded.graph.steps[0]!, false)

  // And it is the snapshot's branch the executor follows.
  const installation = { ...seed, installationId: installed.installation.id }
  await execute(prisma, installation, started.id, scriptedClassifier({ [TRIAGE_QUESTION]: chose('不具合') }).classifier)
  assert.deepEqual(await statusesOf(prisma, started.id), [
    'triage:completed',
    'refund_note:skipped',
    'bug_note:completed',
  ])
  assert.deepEqual(await stateOf(prisma, installation), { bug_note: 'bug' })
})
