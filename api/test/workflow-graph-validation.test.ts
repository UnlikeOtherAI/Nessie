import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createAgentRecord } from '@nessie/team-admin'

import { CreateWorkflowTemplateBodySchema } from '../src/contracts/workflows.js'
import { createWorkflowRun } from '../src/services/workflow-runs.js'
import {
  createWorkflowTemplate,
  installWorkflowTemplate,
  updateWorkflowTemplate,
} from '../src/services/workflow-templates.js'
import {
  validateWorkflowGraphSteps,
  WorkflowTemplateValidationError,
} from '../src/services/workflow-validation.js'

// W9: `{{` must not disable validation. Binding syntax is parsed on every
// step, and every steps.<id> reference must name a step that exists AND
// precedes the referencing step — a typo is a save error, not a failed run.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const graphWithSteps = (steps: Array<{
  // Any shape: the validator, not the type, is what refuses a malformed one.
  branch?: unknown
  id: string
  input?: Record<string, unknown>
  type: string
  when?: string
}>) => ({
  steps: steps.map((step) => ({ title: step.id, ...step })),
})

const issues = async (
  prisma: PrismaClient,
  organizationId: string,
  graph: ReturnType<typeof graphWithSteps>,
  actorUserId = randomUUID(),
  role: 'member' | 'owner' = 'member',
  teamId?: string,
): Promise<string[]> => {
  try {
    await validateWorkflowGraphSteps(prisma, {
      actionContext: { requestId: `workflow-validation-${role}` },
      actor: { actorId: actorUserId, actorType: 'user', roles: [role] },
      tenant: { organizationId, ...(teamId ? { teamId } : {}) },
    } as AuthorizedActionContext, graph as Parameters<typeof validateWorkflowGraphSteps>[2])
    return []
  } catch (error) {
    assert.ok(error instanceof WorkflowTemplateValidationError)
    return error.issues
  }
}

runDatabaseTest('binding validation', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({
    data: { name: `wf-validate ${randomUUID()}` },
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.$disconnect()
  })

  await t.test('unmatched braces are a save error, not a runtime failure', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      {
        id: 'a',
        input: { prompt: 'Summarize {{ steps.a.output', toolName: 'state_get' },
        type: 'tool',
      },
    ]))
    assert.ok(result.some((issue) => issue.includes('unmatched "{{"')))
  })

  await t.test('unknown binding root is a save error', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'a', input: { prompt: '{{ config.name }}', toolName: 'state_get' }, type: 'tool' },
    ]))
    assert.ok(result.some((issue) => issue.includes('unknown root "config"')))
  })

  await t.test('a steps reference must name an existing step', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'a', input: { key: 'k', toolName: 'state_get' }, type: 'tool' },
      {
        id: 'b',
        input: { key: 'k', value: '{{ steps.typoed.output.result }}', toolName: 'state_put' },
        type: 'tool',
      },
    ]))
    assert.ok(result.some((issue) => issue.includes('unknown step "typoed"')))
  })

  await t.test('a steps reference must precede the referencing step', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      {
        id: 'first',
        input: { key: 'k', value: '{{ steps.later.output.result }}', toolName: 'state_put' },
        type: 'tool',
      },
      { id: 'later', input: { key: 'k', toolName: 'state_get' }, type: 'tool' },
    ]))
    assert.ok(result.some((issue) => issue.includes('before it has run')))
    // Self-reference is also a forward reference.
    const selfRef = await issues(prisma, org.id, graphWithSteps([
      { id: 'a', input: { key: '{{ steps.a.input.key }}', toolName: 'state_get' }, type: 'tool' },
    ]))
    assert.ok(selfRef.some((issue) => issue.includes('before it has run')))
  })

  await t.test('valid earlier-step references pass', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'a', input: { key: 'k', toolName: 'state_get' }, type: 'tool' },
      {
        id: 'b',
        input: { key: 'k', value: '{{ steps.a.output.result }}', toolName: 'state_put' },
        type: 'tool',
      },
    ]))
    assert.deepEqual(result, [])
  })

  await t.test('an exact binding still skips the literal tool-name check', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'a', input: { key: 'k', toolName: 'state_get' }, type: 'tool' },
      { id: 'b', input: { toolName: '{{ workflow.config.tool }}' }, type: 'tool' },
    ]))
    assert.deepEqual(result, [])
  })

  await t.test('a literal unknown tool name is still rejected', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'a', input: { toolName: 'not_a_tool' }, type: 'tool' },
    ]))
    assert.ok(result.some((issue) => issue.includes('unknown tool "not_a_tool"')))
  })

  await t.test('W13: a trigger step is not an executable step type', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 't', input: {}, type: 'trigger' },
    ]))
    assert.ok(result.some((issue) => issue.includes('not executable')))
  })
})

runDatabaseTest('a workflow cannot reference another member’s private agent', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const privateOwnerId = randomUUID()
  const authorId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `wf-private-${organizationId}` } })
  await prisma.user.createMany({
    data: [
      { displayName: 'Private owner', email: `${privateOwnerId}@test.local`, id: privateOwnerId },
      { displayName: 'Workflow author', email: `${authorId}@test.local`, id: authorId },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'member', userId: privateOwnerId },
      { organizationId, role: 'member', userId: authorId },
    ],
  })
  const project = await prisma.project.create({ data: { name: 'Workflow privacy', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Workflow privacy', projectId: project.id } })
  const agent = await createAgentRecord(prisma, {
    name: 'Private workflow agent',
    organizationId,
    ownerUserId: privateOwnerId,
    role: 'assistant',
    teamId: team.id,
    visibility: 'private',
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [privateOwnerId, authorId] } } })
    await prisma.$disconnect()
  })

  const result = await issues(
    prisma,
    organizationId,
    graphWithSteps([{ id: 'private', input: { agentId: agent.id, prompt: 'do not run' }, type: 'agent' }]),
    authorId,
    'member',
    team.id,
  )
  assert.ok(result.some((issue) => issue.includes('does not exist')))
})

runDatabaseTest('a workflow owner can reference an unbound team agent', async (t) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const agentOwnerId = randomUUID()
  const workflowOwnerId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `wf-owner-${organizationId}` } })
  await prisma.user.createMany({
    data: [
      { displayName: 'Agent owner', email: `${agentOwnerId}@test.local`, id: agentOwnerId },
      { displayName: 'Workflow owner', email: `${workflowOwnerId}@test.local`, id: workflowOwnerId },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, role: 'member', userId: agentOwnerId },
      { organizationId, role: 'owner', userId: workflowOwnerId },
    ],
  })
  const project = await prisma.project.create({ data: { name: 'Workflow team', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Workflow team', projectId: project.id } })
  const agent = await createAgentRecord(prisma, {
    name: 'Unbound workflow agent',
    organizationId,
    ownerUserId: agentOwnerId,
    role: 'assistant',
    teamId: team.id,
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [agentOwnerId, workflowOwnerId] } } })
    await prisma.$disconnect()
  })

  const result = await issues(
    prisma,
    organizationId,
    graphWithSteps([{ id: 'unbound', input: { agentId: agent.id }, type: 'agent' }]),
    workflowOwnerId,
    'owner',
    team.id,
  )
  assert.deepEqual(result, [])
})

runDatabaseTest('W16: a when: expression that does not compile is rejected at save time', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({
    data: { name: `wf-when-validate ${randomUUID()}` },
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.$disconnect()
  })

  const result = await issues(prisma, org.id, graphWithSteps([
    {
      id: 'guarded',
      input: { body: 'never runs', toolName: 'message_send' },
      type: 'tool',
      when: 'workflow.input.[',
    },
  ]))

  // A save error — never a failed run.
  assert.ok(
    result.some((issue) => issue.includes('invalid when guard')),
    `expected an invalid when guard issue, got: ${result.join('; ')}`,
  )
})

runDatabaseTest('W17: transform validation', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({
    data: { name: `wf-transform-validate ${randomUUID()}` },
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.$disconnect()
  })

  await t.test('a valid transform step passes', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'fetch', input: { url: 'https://example.com', toolName: 'web_fetch' }, type: 'tool' },
      {
        id: 'shape',
        input: {
          expression: 'body.releases[0].{tag: tag_name, url: html_url}',
          source: '{{ steps.fetch.output }}',
        },
        type: 'transform',
      },
    ]))
    assert.deepEqual(result, [])
  })

  await t.test('a transform without expression is a save error', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'shape', input: { source: '{{ workflow.input }}' }, type: 'transform' },
    ]))
    assert.ok(result.some((issue) => issue.includes('missing expression')))
  })

  await t.test('a bad transform expression is a save error', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'shape', input: { expression: 'foo.[' }, type: 'transform' },
    ]))
    assert.ok(
      result.some((issue) => issue.includes('invalid expression')),
      `expected an invalid expression issue, got: ${result.join('; ')}`,
    )
  })

  await t.test('an inline jmespath: string that does not compile is a save error', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      {
        id: 'announce',
        input: { body: 'jmespath:workflow.input.[', toolName: 'message_send' },
        type: 'tool',
      },
    ]))
    assert.ok(
      result.some((issue) => issue.includes('invalid jmespath expression')),
      `expected an invalid jmespath expression issue, got: ${result.join('; ')}`,
    )
  })

  await t.test('a valid inline jmespath: string passes', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'fetch', input: { url: 'https://example.com', toolName: 'web_fetch' }, type: 'tool' },
      {
        id: 'announce',
        input: { body: 'jmespath:steps.fetch.output.result.title', toolName: 'message_send' },
        type: 'tool',
      },
    ]))
    assert.deepEqual(result, [])
  })

  await t.test('W17 rule: an unregistered step type is still rejected', async () => {
    const result = await issues(prisma, org.id, graphWithSteps([
      { id: 'ghost', input: {}, type: 'delegate' },
    ]))
    assert.ok(result.some((issue) => issue.includes('unsupported type "delegate"')))
    // The list an author is pointed at names every executor, the classifier included.
    assert.ok(result.some((issue) => issue.includes('transform, classify.')))
  })
})

// The classifier step and the paths that leave it
// (docs/standards/workflow-classifier.md). Steps that need no lookup — a
// state read or write — stand in for the work on each path.
const work = (id: string, branch?: unknown, input: Record<string, unknown> = {}) => ({
  ...(branch === undefined ? {} : { branch }),
  id,
  input: { key: id, toolName: 'state_get', ...input },
  type: 'tool',
})

const triage = (input: Record<string, unknown> = {}, branch?: unknown) => ({
  ...(branch === undefined ? {} : { branch }),
  id: 'triage',
  input: {
    instructions: 'Co zákazník potřebuje? / What does the customer need? (i kdyz pise s chybami)',
    kind: 'choice',
    options: [
      { description: 'Chce vrátit peníze', id: 'refund', label: 'Vrácení peněz' },
      { description: 'アプリの不具合', id: 'bug', label: '不具合' },
      { description: 'Anything else', id: 'other', label: 'Other' },
    ],
    source: '{{ steps.fetch.output }}',
    ...input,
  },
  type: 'classify',
})

runDatabaseTest('classifier validation', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({
    data: { name: `wf-classify-validate ${randomUUID()}` },
  })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const check = (steps: Parameters<typeof graphWithSteps>[0]) =>
    issues(prisma, org.id, graphWithSteps(steps))
  const expectIssue = (result: string[], fragment: string) =>
    assert.ok(
      result.some((issue) => issue.includes(fragment)),
      `expected an issue containing ${JSON.stringify(fragment)}, got: ${result.join(' | ') || '(none)'}`,
    )

  await t.test('a three-outcome tree with a nested classifier passes', async () => {
    const result = await check([
      work('fetch'),
      triage({ minimumConfidence: 70, stopOutcomes: ['other'] }),
      work('refund_lookup', { outcome: 'refund', step: 'triage' }),
      {
        branch: { outcome: 'refund', step: 'triage' },
        id: 'worth_it',
        input: {
          instructions: 'Je částka vyšší než 1000 Kč? {{ steps.refund_lookup.output.result }}',
          kind: 'yes_no',
          noMeans: 'malá částka',
          stopOutcomes: ['no'],
          threshold: 60,
          yesMeans: 'velká částka',
        },
        type: 'classify',
      },
      // Binds its own path, the path above it, the classifier and the main path.
      work('escalate', { outcome: 'yes', step: 'worth_it' }, {
        note: '{{ steps.worth_it.output.label }} {{ steps.refund_lookup.output.result }} '
          + '{{ steps.triage.output.outcome }} {{ steps.fetch.output.result }}',
      }),
      work('file_bug', { outcome: 'bug', step: 'triage' }),
      {
        branch: { outcome: 'bug', step: 'triage' },
        id: 'severity',
        input: {
          bands: [
            { from: 0, id: 'low', label: 'Nízká' },
            { from: 40, id: 'medium', label: 'Střední' },
            { from: 80, id: 'high', label: 'Vysoká' },
          ],
          instructions: 'Jak vážná je chyba?',
          kind: 'score',
          levels: ['kosmetická', 'obtěžující', 'blokující'],
          stopOutcomes: ['low'],
        },
        type: 'classify',
      },
      work('page_oncall', { outcome: 'high', step: 'severity' }),
      work('queue_fix', { outcome: 'medium', step: 'severity' }),
      // The fixed "Not sure" outcome is a path like any other.
      work('ask_human', { outcome: 'unsure', step: 'triage' }),
    ])
    assert.deepEqual(result, [])
  })

  await t.test('a classify step must satisfy the classifier contract', async () => {
    expectIssue(await check([work('fetch'), triage({ options: [] })]), 'Classifier step "triage" is not valid in "options"')
    expectIssue(
      await check([work('fetch'), triage({
        options: [
          { id: 'a', label: 'Stejné' },
          { id: 'b', label: 'Stejné' },
        ],
      })]),
      'is not valid in "options[1].label": Outcome names must be unique.',
    )
    expectIssue(await check([work('fetch'), triage({ kind: 'sentiment' })]), 'is not valid in "kind"')
    expectIssue(await check([work('fetch'), triage({ instructions: '   ' })]), 'is not valid in "instructions"')
    expectIssue(
      await check([work('fetch'), triage({ stopOutcomes: ['refund', 'bug', 'other'] })]),
      'At least one outcome needs a path out.',
    )
    expectIssue(
      await check([work('fetch'), triage({ stopOutcomes: ['nowhere'] })]),
      'is not valid in "stopOutcomes[0]": Unknown outcome "nowhere".',
    )
    // The classifier's own bindings are checked like any step's.
    expectIssue(
      await check([triage({ source: '{{ steps.missing.output }}' })]),
      'references unknown step "missing"',
    )
  })

  await t.test('a branch must parse', async () => {
    for (const branch of ['refund', null, { step: 'triage' }, { outcome: 'refund', step: 'triage', when: 'x' }, []]) {
      expectIssue(
        await check([work('fetch'), triage(), work('next', branch)]),
        'Step "next" has an invalid branch',
      )
    }
  })

  await t.test('a branch names an earlier classify step', async () => {
    expectIssue(
      await check([work('fetch'), triage(), work('next', { outcome: 'refund', step: 'triaeg' })]),
      'Step "next" is on a path of unknown step "triaeg".',
    )
    expectIssue(
      await check([work('fetch'), work('early', { outcome: 'refund', step: 'triage' }), triage()]),
      'Step "early" is on a path of "triage", which does not come before it',
    )
    expectIssue(
      await check([work('fetch'), work('next', { outcome: 'refund', step: 'fetch' })]),
      'Step "next" is on a path of "fetch", which is not a classifier step.',
    )
    // A classifier cannot sit on its own outcome.
    expectIssue(
      await check([work('fetch'), triage({}, { outcome: 'refund', step: 'triage' })]),
      'Step "triage" is on a path of "triage", which does not come before it',
    )
  })

  await t.test('a branch names one of the classifier’s continuing outcomes', async () => {
    expectIssue(
      await check([work('fetch'), triage(), work('next', { outcome: 'billing', step: 'triage' })]),
      'Step "next" is on outcome "billing", which classifier "triage" does not have. Its outcomes: refund, bug, other.',
    )
    // "unsure" exists only once a minimum confidence asks for it.
    expectIssue(
      await check([work('fetch'), triage(), work('next', { outcome: 'unsure', step: 'triage' })]),
      'Step "next" is on outcome "unsure", which classifier "triage" does not have.',
    )
    expectIssue(
      await check([
        work('fetch'),
        triage({ stopOutcomes: ['other'] }),
        work('next', { outcome: 'other', step: 'triage' }),
      ]),
      'Step "next" is on outcome "other" of classifier "triage", which is set to stop',
    )
  })

  await t.test('a classifier ends the path it is on', async () => {
    expectIssue(
      await check([work('fetch'), triage(), work('after')]),
      'Step "after" comes after classifier "triage" on the same path',
    )
    const nested = await check([
      work('fetch'),
      triage(),
      {
        branch: { outcome: 'refund', step: 'triage' },
        id: 'worth_it',
        input: { instructions: 'Stojí to za to?', kind: 'yes_no' },
        type: 'classify',
      },
      work('late', { outcome: 'refund', step: 'triage' }),
      work('fine', { outcome: 'yes', step: 'worth_it' }),
      work('also_fine', { outcome: 'bug', step: 'triage' }),
    ])
    expectIssue(nested, 'Step "late" comes after classifier "worth_it" on the same path')
    assert.equal(nested.length, 1, nested.join(' | '))
  })

  await t.test('a step can only bind steps on its own path or the paths above it', async () => {
    const sibling = await check([
      work('fetch'),
      triage(),
      work('refund_lookup', { outcome: 'refund', step: 'triage' }),
      work('file_bug', { outcome: 'bug', step: 'triage' }, { note: '{{ steps.refund_lookup.output.result }}' }),
    ])
    expectIssue(
      sibling,
      'Step "file_bug" references "refund_lookup" in "note", which is on a different path and will not have run.',
    )
    assert.equal(sibling.length, 1, sibling.join(' | '))

    // A nested path is not visible from the path it hangs under, nor from a cousin.
    const nested = await check([
      work('fetch'),
      triage(),
      {
        branch: { outcome: 'refund', step: 'triage' },
        id: 'worth_it',
        input: { instructions: 'Stojí to za to?', kind: 'yes_no' },
        type: 'classify',
      },
      work('escalate', { outcome: 'yes', step: 'worth_it' }),
      work('decline', { outcome: 'no', step: 'worth_it' }, { note: '{{ steps.escalate.output.result }}' }),
      work('file_bug', { outcome: 'bug', step: 'triage' }, { note: '{{ steps.worth_it.output.label }}' }),
    ])
    expectIssue(nested, 'Step "decline" references "escalate" in "note", which is on a different path')
    expectIssue(nested, 'Step "file_bug" references "worth_it" in "note", which is on a different path')
    assert.equal(nested.length, 2, nested.join(' | '))
  })
})

test('the template body keeps a step’s branch and refuses a malformed one', () => {
  const body = (branch: unknown) => ({
    graph: { steps: [triage(), work('next', branch)] },
    name: 'Routed',
  })
  const parsed = CreateWorkflowTemplateBodySchema.parse(body({ outcome: 'refund', step: 'triage' }))
  assert.deepEqual(parsed.graph.steps.map((step) => step.branch), [undefined, { outcome: 'refund', step: 'triage' }])
  for (const branch of ['refund', null, { step: 'triage' }, { outcome: 'refund', step: 'triage', extra: true }]) {
    assert.equal(CreateWorkflowTemplateBodySchema.safeParse(body(branch)).success, false, JSON.stringify(branch))
  }
})

runDatabaseTest('a branch survives create, update, install and the run snapshot', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({
    data: { name: `wf-classify-roundtrip ${randomUUID()}` },
  })
  const runIds: string[] = []
  t.after(async () => {
    for (const runId of runIds) {
      await prisma.$executeRaw`
        DELETE FROM queue_jobs
        WHERE topic = 'workflow.run.execute' AND payload->>'workflowRunId' = ${runId}
      `.catch(() => undefined)
    }
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const actorContext = {
    actionContext: { requestId: 'workflow-classify-roundtrip' },
    actor: { actorId: randomUUID(), actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: org.id },
  } as AuthorizedActionContext
  const graph = (stopOutcomes: string[]) => CreateWorkflowTemplateBodySchema.parse({
    graph: {
      steps: [
        triage({ source: '{{ workflow.input.text }}', stopOutcomes }),
        work('refund_lookup', { outcome: 'refund', step: 'triage' }),
        work('file_bug', { outcome: 'bug', step: 'triage' }),
      ],
    },
    name: 'Routed',
  }).graph
  const branches = (value: unknown) =>
    (value as { steps: Array<{ branch?: unknown; id: string }> }).steps.map((step) => [step.id, step.branch])
  const expected = [
    ['triage', undefined],
    ['refund_lookup', { outcome: 'refund', step: 'triage' }],
    ['file_bug', { outcome: 'bug', step: 'triage' }],
  ]

  const created = await createWorkflowTemplate(prisma, actorContext, { graph: graph([]), name: 'Routed' })
  assert.deepEqual(branches(created.graph), expected)
  const updated = await updateWorkflowTemplate(
    prisma, actorContext, created.id, { graph: graph(['other']), name: 'Routed' }, created.version,
  )
  assert.deepEqual(branches(updated?.graph), expected)

  const installation = await installWorkflowTemplate(prisma, actorContext, created.id, {})
  assert.ok(installation)
  const pinned = await prisma.workflowInstallation.findUniqueOrThrow({
    select: { pinnedGraphJson: true },
    where: { id: installation.id },
  })
  assert.deepEqual(branches(pinned.pinnedGraphJson), expected)

  const run = await createWorkflowRun(prisma, actorContext, installation.id, { input: { text: 'ahoj' } })
  assert.ok(run)
  runIds.push(run.id)
  const snapshot = await prisma.workflowRun.findUniqueOrThrow({
    select: { graphSnapshot: true },
    where: { id: run.id },
  })
  assert.deepEqual(branches(snapshot.graphSnapshot), expected)
})
