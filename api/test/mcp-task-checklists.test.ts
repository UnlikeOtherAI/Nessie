import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { taskChecklistTools } from '../src/mcp/tools/task-checklists.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { getTaskChecklist, type TaskActor } from '@nessie/team-admin'

const tools = taskChecklistTools()
const reader = tools.find((tool) => tool.name === 'nessie_task_checklist_read')!
const writer = tools.find((tool) => tool.name === 'nessie_task_checklist_write')!
test('paired Checklist checks its board scope before resolving any task', async () => {
  await assert.rejects(() => reader.run({ scopes: ['boards_write'] } as never, {}), McpScopeError)
  await assert.rejects(() => writer.run({ scopes: ['boards_read'] } as never, {}), McpScopeError)
})

test('checklist runners separate destructive actions while direct clients retain the existing tool', async () => {
  const taskId = randomUUID()
  let lookups = 0
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: {
    scopes: ['boards_write'], getTask: async () => { lookups++; return null },
  } as unknown as McpToolContext }) })
  const client = new Client({ name: 'checklist-routing', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    const run = (effect: 'write' | 'delete', change: Record<string, unknown>) =>
      client.callTool({ name: `nessie_tool_run_${effect}`, arguments: { name: writer.name,
        arguments: { taskId, change } } })
    for (const change of [{ action: 'delete' }, { action: 'remove', stepKey: 'step' }]) {
      assert.match(JSON.stringify(await run('write', change)), /nessie_tool_run_delete/)
      assert.match(JSON.stringify(await run('delete', change)), /Task not found/)
    }
    const rename = { action: 'rename', title: 'New title' }
    assert.match(JSON.stringify(await run('delete', rename)), /nessie_tool_run_write/)
    assert.match(JSON.stringify(await run('write', rename)), /Task not found/)
    assert.match(JSON.stringify(await client.callTool({ name: writer.name,
      arguments: { taskId, change: { action: 'delete' } } })), /Task not found/)
    assert.equal(lookups, 4)
  } finally {
    await client.close()
    await server.close()
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('MCP Checklist writes persist through the same human reader and leave private agent stores untouched', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'MCP checklist' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Checklist project' } })
    const team = await prisma.team.create({ data: { name: 'Checklist team', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.user.create({ data: { id: userId, displayName: 'Test person', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id, title: 'Ship' } })
    const actor: TaskActor = { organizationId, teamId: team.id, userId, isOrganizationAdmin: true }
    const context = {
      prisma, scopes: ['boards_read', 'boards_write'], taskEventOrigin: { kind: 'token', keyId: randomUUID() },
      actorContext: AuthorizedActionContextSchema.parse({
        actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId, projectId: project.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
      }),
      getTask: async (id: string) => id === task.id ? task : null,
    } as unknown as McpToolContext
    const created = await writer.run(context, { taskId: task.id,
      change: { action: 'create', title: 'Ship checks', steps: [{ title: 'Verify' }] } }) as {
        checklist: { steps: Array<{ key: string }> }
      }
    await writer.run(context, { taskId: task.id,
      change: { action: 'update', stepKey: created.checklist.steps[0]!.key, completed: true, result: 'Ready' } })
    const read = await getTaskChecklist(prisma, actor, task.id)
    assert.ok(!('error' in read))
    assert.equal(read.checklist!.steps[0]!.result, 'Ready')
    assert.ok(read.checklist!.steps[0]!.completedAt)
    assert.equal(read.checklist!.steps[0]!.instructions, '')
    assert.equal(await prisma.agentTodoTemplate.count({ where: { organizationId } }), 0)
    assert.equal(await prisma.agentTodo.count({ where: { organizationId } }), 0)
    assert.deepEqual(await reader.run({ ...context, getTask: async () => null }, { taskId: task.id }), {
      error: 'Task not found, or not one this account can reach.',
    })
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
