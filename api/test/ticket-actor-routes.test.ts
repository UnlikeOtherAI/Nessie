import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { registerTaskCommentRoutes } from '../src/routes/task-comments.js'
import { registerTaskAttachmentRoutes } from '../src/routes/task-attachments.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('REST task list/detail and comment/file actors omit another person’s private worker', async () => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [
    (app, deps) => registerTaskRoutes(app, { ...deps, authSecret: 'ticket-display-cursor-test-fixture' }),
    registerTaskCommentRoutes, registerTaskAttachmentRoutes,
  ])
  try {
    const ids = h.ids
    const teamId = (await prisma.project.findUniqueOrThrow({ where: { id: ids.projectId } })).teamId!
    const agent = await prisma.agent.create({ data: { teamId, organizationId: ids.organizationId, name: 'PRIVATE-AGENT-SENTINEL',
      visibility: 'private', ownerUserId: ids.memberId } })
    await prisma.task.update({ where: { id: ids.taskId }, data: { agentId: agent.id, assigneeAgentId: agent.id } })
    const comment = await prisma.taskComment.create({ data: { organizationId: ids.organizationId, taskId: ids.taskId,
      authorAgentId: agent.id, body: 'A public progress update.' } })
    const attachmentId = await h.upload(ids.memberId)
    await prisma.attachment.update({ where: { id: attachmentId }, data: { taskId: ids.taskId, removedAt: new Date(),
      removedByAgentId: agent.id, removedReason: 'PRIVATE-WORK-NOTE-SENTINEL' } })
    h.as(ids.secondMemberId)
    for (const url of [`/api/v1/tasks?ids=${ids.taskId}`, `/api/v1/tasks/search?query=Ticket`, `/api/v1/tasks/${ids.taskId}`,
      `/api/v1/tasks/${ids.taskId}/comments`, `/api/v1/tasks/${ids.taskId}/attachments`]) {
      const response = await h.app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 200, `${url}: ${response.body}`)
      assert.ok(!response.body.includes(agent.id), `${url} leaked private agent id`)
      assert.ok(!response.body.includes(agent.name), `${url} leaked private agent name`)
      assert.ok(!response.body.includes('PRIVATE-WORK-NOTE-SENTINEL'), `${url} leaked private removal text`)
      assert.ok(response.body.includes(ids.memberId), `${url} must attribute to the public owner`)
    }
    const byOwner = await h.app.inject({ method: 'GET', url: `/api/v1/tasks?assignee=${ids.memberId}` })
    assert.equal(byOwner.statusCode, 200, byOwner.body)
    assert.ok(byOwner.body.includes(ids.taskId))
    assert.ok(!byOwner.body.includes(agent.id))
    h.as(ids.memberId)
    const owner = await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${ids.taskId}/comments` })
    assert.ok(owner.body.includes(agent.id))
    assert.equal((await prisma.taskComment.findUniqueOrThrow({ where: { id: comment.id } })).authorAgentId, agent.id)
  } finally {
    await h.close()
    await prisma.$disconnect()
  }
})
