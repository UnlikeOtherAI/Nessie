import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerGlobalAgentRoutes } from '../src/routes/global-agents.js'
import { openBoardProjectManager } from '../src/services/board-project-manager.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Board Settings opens a private Project Manager brief without editing rules, behind the board access gate', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerGlobalAgentRoutes])
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: {
      payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: h.ids.organizationId },
    } })
    await h.close()
    await prisma.$disconnect()
  })
  const url = `/api/v1/messaging/projects/${h.ids.projectId}/boards/${h.ids.defaultBoardId}/project-manager`
  const response = await h.app.inject({ method: 'POST', url })
  assert.equal(response.statusCode, 200, response.body)
  const { data: home } = response.json() as { data: { agentId: string; threadId: string; channel: { id: string } } }
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: home.channel.id } })
  // The person's home in the board's team.
  const { teamId: boardTeamId } = await prisma.project.findUniqueOrThrow({ where: { id: h.ids.projectId } })
  assert.equal(channel.dmKey, `gagent:project-manager:${h.ids.organizationId}:${h.ids.memberId}:${boardTeamId}`)
  assert.equal(channel.visibility, 'private')
  const messages = await prisma.message.findMany({ where: { threadId: home.threadId } })
  assert.equal(messages.length, 1)
  assert.equal(messages[0]?.role, 'system')
  assert.ok(messages[0]?.content.includes(h.ids.defaultBoardId))
  assert.match(messages[0]!.content, /Opening this conversation does not request a configuration change/)
  const runs = await prisma.run.findMany({ where: { threadId: home.threadId } })
  assert.equal(runs.length, 1)
  assert.ok(runs[0]?.triggerDeliveryId)
  const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { id: runs[0].triggerDeliveryId }, include: { trigger: true },
  })
  assert.equal(receipt.source, 'explicit_human_start')
  assert.equal(receipt.trigger.enabled, false)
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { payload: { path: ['runId'], equals: runs[0]!.id } },
  })
  const { actorContext } = job.payload as { actorContext: AuthorizedActionContext }
  const project = await prisma.project.findUniqueOrThrow({ where: { id: h.ids.projectId } })
  assert.equal(actorContext.tenant.teamId, project.teamId)
  assert.equal(actorContext.actionContext.effectiveUserId, h.ids.memberId)
  await openBoardProjectManager(prisma, {
    actorContext, boardId: h.ids.defaultBoardId, projectId: h.ids.projectId,
  })
  assert.equal(await prisma.message.count({ where: { threadId: home.threadId } }), 1, 'a retried request has one brief')
  assert.equal(await prisma.agentTrigger.count({ where: { scopeBoardId: h.ids.defaultBoardId } }), 0)

  h.as(h.ids.outsiderId)
  assert.equal((await h.app.inject({ method: 'POST', url })).statusCode, 404)
  const foreign = await prisma.project.create({ data: { organizationId: h.ids.organizationId, name: 'Another team' } })
  const foreignBoard = await prisma.board.create({ data: {
    organizationId: h.ids.organizationId, projectId: foreign.id, name: 'Foreign', position: 0,
  } })
  h.as(h.ids.memberId)
  assert.equal((await h.app.inject({ method: 'POST',
    url: `/api/v1/messaging/projects/${foreign.id}/boards/${foreignBoard.id}/project-manager`,
  })).statusCode, 404)
})
