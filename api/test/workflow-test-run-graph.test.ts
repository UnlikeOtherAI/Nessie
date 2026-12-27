import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerWorkflowInstallationRoutes } from '../src/routes/workflows/installations.js'
import type { RouteDeps } from '../src/routes/types.js'
import { retryWorkflowRun } from '../src/services/workflow-runs.js'
import { seedWorkflowAudit } from './support/workflow-audit-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const graph = (key: string) => ({ steps: [{ id: 'read', type: 'tool', input: { toolName: 'state_get', key } }] })

dbTest('a designer test run takes the saved graph and leaves the installation pinned', async (t) => {
  const { prisma, actor, team, installation, org } = await seedWorkflowAudit(t)
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: team.projectId, label: 'Runs', slug: randomUUID(),
  } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: actor.actor.actorId } })
  await prisma.workflowInstallation.update({ where: { id: installation.id }, data: {
    channelId: channel.id, pinnedGraphJson: graph('installed'), concurrency: { limit: 10 },
  } })
  await prisma.workflowTemplate.update({
    where: { id: installation.workflowTemplateId }, data: { graphJson: graph('edited'), version: 2 },
  })

  const app = Fastify()
  t.after(() => app.close())
  let caller = actor
  registerWorkflowInstallationRoutes(app, { prisma, requireActorContext: () => caller } as unknown as RouteDeps)
  const start = (payload: Record<string, unknown>) => app.inject({
    method: 'POST', url: `/api/v1/workflows/workflow-installations/${installation.id}/run`, payload,
  })
  const snapshotOf = async (id: string) =>
    (await prisma.workflowRun.findUniqueOrThrow({ where: { id } })).graphSnapshot

  const tested = await start({ useSavedGraph: true })
  assert.equal(tested.statusCode, 202, tested.body)
  const testedId = tested.json().data.id as string
  assert.deepEqual(await snapshotOf(testedId), graph('edited'))

  const ordinary = await start({})
  assert.equal(ordinary.statusCode, 202, ordinary.body)
  assert.deepEqual(await snapshotOf(ordinary.json().data.id), graph('installed'))
  const pinned = await prisma.workflowInstallation.findUniqueOrThrow({ where: { id: installation.id } })
  assert.deepEqual(pinned.pinnedGraphJson, graph('installed'))

  // Retrying the test repeats what was tested, not the installed graph.
  await prisma.workflowRun.update({ where: { id: testedId }, data: { status: 'failed' } })
  const retried = await retryWorkflowRun(prisma, actor, testedId)
  assert.ok(retried)
  assert.deepEqual(await snapshotOf(retried.id), graph('edited'))

  // A member of the installation's channel may start what is installed, never the unsaved-to-production graph.
  caller = { ...actor, actor: { ...actor.actor, roles: ['member'] } }
  const refused = await start({ useSavedGraph: true })
  assert.equal(refused.statusCode, 403, refused.body)
  const allowed = await start({})
  assert.equal(allowed.statusCode, 202, allowed.body)
})
