import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { CreateWorkflowTemplateBodySchema } from '../src/contracts/workflows.js'
import { createWorkflowRun } from '../src/services/workflow-runs.js'
import { createWorkflowTemplate, installWorkflowTemplate, updateWorkflowTemplate } from '../src/services/workflow-templates.js'
import { triage, work } from './support/workflow-graph-fixture.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a branch survives create, update, install and the run snapshot', async (t) => {
  const prisma = new PrismaClient()
  const ids = { organization: randomUUID(), user: randomUUID(), project: randomUUID(), team: randomUUID() }
  const runIds: string[] = []
  let successful = false
  t.after(async () => {
    try {
      if (!successful) console.error('Retained workflow branch fixture:', { ...ids, runIds })
      else await prisma.$transaction(async (tx) => {
        for (const runId of runIds) await tx.$executeRaw`
          DELETE FROM queue_jobs WHERE topic = 'workflow.run.execute' AND payload->>'workflowRunId' = ${runId}`
        await tx.organization.deleteMany({ where: { id: ids.organization } })
        await tx.user.deleteMany({ where: { id: ids.user } })
      })
    } catch (error) {
      console.error('Retained workflow branch fixture after cleanup failure:', { ...ids, runIds })
      throw error
    } finally {
      await prisma.$disconnect()
    }
  })
  const org = await prisma.organization.create({
    data: { id: ids.organization, name: `wf-classify-roundtrip ${randomUUID()}` },
  })
  await prisma.user.create({ data: { id: ids.user, displayName: 'Owner', email: `${ids.user}@test.local` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: ids.user, role: 'owner' } })
  await prisma.project.create({ data: { id: ids.project, organizationId: org.id, name: 'Branch fixture' } })
  await prisma.team.create({ data: { id: ids.team, projectId: ids.project, name: 'Selected team' } })
  const actorContext: AuthorizedActionContext = {
    actionContext: { requestId: 'workflow-classify-roundtrip' },
    actor: { actorId: ids.user, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: ids.team },
  }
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
  successful = true
})
