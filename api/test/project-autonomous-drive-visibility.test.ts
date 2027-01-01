import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ProjectAutonomousDriveSummary } from '@nessie/schemas'

import type { McpToolContext } from '../src/mcp/tool-context.js'
import { projectAutonomousDriveTools } from '../src/mcp/tools/project-autonomous-drive.js'
import { read, withRoutes } from './fixtures/ticket-work-routes.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type Result = { drives: ProjectAutonomousDriveSummary[] }

dbTest('REST and MCP expose private drive questions only to the owner, including filtered reads', async () => {
  await withRoutes(async ({ app, as, prisma, s }) => {
    const { teamId, project: { id: projectId }, cto: { id: agentId } } = s
    const url = `/api/v1/tasks/projects/${projectId}/autonomous-drive`
    const tools = projectAutonomousDriveTools()
    const get = tools.find(tool => tool.name === 'nessie_project_autonomous_drive_get')!
    const set = tools.find(tool => tool.name === 'nessie_project_autonomous_drive_set')!
    await prisma.task.update({ where: { id: s.working.id }, data: { status: 'review', assigneeAgentId: agentId } })
    await prisma.agentTicketWork.update({ where: { id: s.workingRecord.id }, data: { awaitingAnswerAt: new Date() } })
    await prisma.agent.update({ where: { id: agentId }, data: {
      visibility: 'private', ownerUserId: s.editor.id, name: 'Private drive sentinel',
    } })
    const viewer = (userId: string, roles: string[]) => {
      as(userId, roles)
      return { prisma, scopes: ['boards_read', 'boards_write'], actorContext: {
        actor: { actorType: 'user', actorId: userId, roles }, actionContext: { requestId: randomUUID() },
        tenant: { organizationId: s.organization.id, teamId },
      } } as unknown as McpToolContext
    }
    const check = async (ctx: McpToolContext, visible: boolean) => {
      for (const filtered of [false, true]) {
        const rest = await read<Result>(app, filtered ? `${url}?agentId=${agentId}` : url)
        assert.equal(rest.status, 200)
        const mcp = await get.run(ctx, filtered ? { projectId, agentId } : { projectId }) as Result
        for (const result of [rest.data, mcp]) {
          assert.ok(Array.isArray(result.drives))
          const drive = result.drives.find(row => row.agentId === agentId)
          if (visible) {
            assert.deepEqual(drive?.followUp.reviewQuestionTaskIds, [s.working.id])
          } else {
            assert.equal(drive, undefined)
            const output = JSON.stringify(result)
            for (const field of [agentId, s.working.id, 'Private drive sentinel']) assert.ok(!output.includes(field))
          }
          if (!filtered) assert.ok(result.drives.some(row => row.agentId === s.reviewer.id))
        }
      }
    }
    await check(viewer(s.editor.id, ['member']), true)
    for (const role of ['member', 'admin', 'owner']) {
      const context = viewer(s.member.id, [role])
      await check(context, false)
      const payload = { agentId, mode: 'high' }
      const rest = await app.inject({ method: 'PUT', url, payload })
      assert.equal(rest.statusCode, 404)
      const mcp = await set.run(context, { projectId, ...payload })
      assert.deepEqual(mcp, { error: 'Agent not found.', code: 'AGENT_NOT_FOUND' })
    }
    assert.equal(await prisma.projectAutonomousDrive.count({ where: { projectId, agentId } }), 0)
    await prisma.agent.update({ where: { id: agentId }, data: { ownerUserId: s.member.id } })
    await check(viewer(s.editor.id, ['admin']), false)
    await check(viewer(s.member.id, ['member']), true)
  })
})
