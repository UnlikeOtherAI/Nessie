import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { CreateWorkflowTemplateBodySchema } from '../src/contracts/workflows.js'
import { graphWithSteps, issues, triage, work } from './support/workflow-graph-fixture.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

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

