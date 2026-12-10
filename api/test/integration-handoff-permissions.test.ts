import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerIntegrationHandoffRoutes } from '../src/routes/integrations/handoffs.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('BuildMe handoff starts once while linked and refuses a new start after unlinking', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [(app, deps) =>
    registerIntegrationHandoffRoutes(app, { ...deps, ...createRequestHelpers(prisma) })])
  const { organizationId, projectId, memberId } = h.ids
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: {
      payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId },
    } })
    await h.close()
    await prisma.$disconnect()
  })
  const { teamId } = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
  assert.ok(teamId)
  await prisma.productTeamEnablement.create({ data: { organizationId, teamId, productSlug: 'buildme', enabled: true } })
  const link = await prisma.productAccountLink.create({ data: {
    organizationId, userId: memberId, productSlug: 'buildme', status: 'linked',
  } })
  const post = () => h.app.inject({ method: 'POST', url: '/api/integrations/products/buildme/project-handoff', payload: {} })
  const allowed = await post()
  assert.equal(allowed.statusCode, 202, allowed.body)
  const { thread } = allowed.json().data
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: thread.id }, include: { triggerDelivery: true } })
  assert.equal(run.triggerDelivery?.source, 'explicit_human_start')
  assert.equal((run.triggerDelivery.payload as { actorId: string }).actorId, memberId)
  await prisma.productAccountLink.delete({ where: { id: link.id } })
  const denied = await post()
  assert.equal(denied.statusCode, 409, denied.body)
  assert.equal(denied.json().error.code, 'BUILDME_ACCOUNT_UNLINKED')
  assert.equal(await prisma.run.count({ where: { threadId: thread.id } }), 1)
})
