import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerIntegrationHandoffRoutes } from '../src/routes/integrations/handoffs.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('BuildMe handoff starts once while linked and refuses a new start after unlinking', async (t) => {
  const prisma = new PrismaClient()
  const helpers = createRequestHelpers(prisma)
  let changeBeforeAdmission: (() => Promise<unknown>) | undefined
  const h = await createRouteHarness(prisma, [(app, deps) => registerIntegrationHandoffRoutes(app, {
    ...deps, ...helpers, loadPersonalAssistantState: async actor => {
      const state = await helpers.loadPersonalAssistantState(actor)
      await changeBeforeAdmission?.()
      return state
    },
  })])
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
  const enablement = await prisma.productTeamEnablement.create({ data: {
    organizationId, teamId, productSlug: 'buildme', enabled: true,
  } })
  const link = await prisma.productAccountLink.create({ data: {
    organizationId, userId: memberId, productSlug: 'buildme', status: 'linked',
  } })
  const post = () => h.app.inject({ method: 'POST', url: '/api/v1/integrations/products/buildme/project-handoff', payload: {} })
  const allowed = await post()
  assert.equal(allowed.statusCode, 202, allowed.body)
  const { thread, message } = allowed.json().data
  assert.equal(message.metadata.uiCards[0].kind, 'project_board')
  assert.equal(message.metadata.uiCards[0].status, 'needs_setup')
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: thread.id }, include: { triggerDelivery: true } })
  assert.equal(run.triggerDelivery?.source, 'explicit_human_start')
  assert.equal((run.triggerDelivery.payload as { actorId: string }).actorId, memberId)
  const deliveries = () => prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: run.agentId } } })
  const before = await deliveries()
  changeBeforeAdmission = () => prisma.productTeamEnablement.update({ where: { id: enablement.id },
    data: { enabled: false } })
  const disabled = await post()
  assert.equal(disabled.statusCode, 409, disabled.body)
  assert.equal(disabled.json().error.code, 'BUILDME_TEAM_DISABLED')
  await prisma.productTeamEnablement.update({ where: { id: enablement.id }, data: { enabled: true } })
  changeBeforeAdmission = () => prisma.productAccountLink.delete({ where: { id: link.id } })
  const denied = await post()
  assert.equal(denied.statusCode, 409, denied.body)
  assert.equal(denied.json().error.code, 'BUILDME_ACCOUNT_UNLINKED')
  changeBeforeAdmission = undefined
  assert.equal((await post()).json().error.code, 'BUILDME_ACCOUNT_UNLINKED')
  assert.equal(await deliveries(), before)
  assert.equal(await prisma.message.count({ where: { threadId: thread.id, id: { not: message.id },
    metadata: { path: ['integrationLaunch', 'productSlug'], equals: 'buildme' } } }), 0)
  assert.equal(await prisma.run.count({ where: { threadId: thread.id } }), 1)
})
