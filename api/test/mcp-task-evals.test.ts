import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { taskEvalTools } from '../src/mcp/tools/task-evals.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { getTaskEvals, type TaskActor } from '@nessie/team-admin'

const tools = taskEvalTools()
const reader = tools.find((tool) => tool.name === 'nessie_task_evals_read')!
const writer = tools.find((tool) => tool.name === 'nessie_task_evals_write')!

test('paired evals check their board scope before resolving any ticket', async () => {
  await assert.rejects(() => reader.run({ scopes: ['boards_write'] } as never, {}), McpScopeError)
  await assert.rejects(() => writer.run({ scopes: ['boards_read'] } as never, {}), McpScopeError)
})

test('removing an eval goes through the delete runner; adding and ticking through the write runner', async () => {
  const taskId = randomUUID()
  let lookups = 0
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: {
    scopes: ['boards_write'], getTask: async () => { lookups++; return null },
  } as unknown as McpToolContext }) })
  const client = new Client({ name: 'eval-routing', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    const run = (effect: 'write' | 'delete', change: Record<string, unknown>) =>
      client.callTool({ name: `nessie_tool_run_${effect}`, arguments: { name: writer.name,
        arguments: { taskId, change } } })
    const remove = { action: 'remove', evalId: randomUUID() }
    assert.match(JSON.stringify(await run('write', remove)), /nessie_tool_run_delete/)
    assert.match(JSON.stringify(await run('delete', remove)), /Task not found/)
    const tick = { action: 'update', evalId: randomUUID(), checked: true }
    assert.match(JSON.stringify(await run('delete', tick)), /nessie_tool_run_write/)
    assert.match(JSON.stringify(await run('write', tick)), /Task not found/)
    assert.equal(lookups, 2)
  } finally {
    await client.close()
    await server.close()
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('MCP eval writes persist through the same reader a person uses', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'MCP evals' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Eval project' } })
    const team = await prisma.team.create({ data: { name: 'Eval team', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.user.create({ data: { id: userId, displayName: 'Test person', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id, title: 'Ship' } })
    const actor: TaskActor = { organizationId, teamId: team.id, userId, isOrganizationAdmin: true }
    const keyId = randomUUID()
    const context = {
      prisma, scopes: ['boards_read', 'boards_write'], taskEventOrigin: { kind: 'token', keyId },
      actorContext: AuthorizedActionContextSchema.parse({
        actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId, projectId: project.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
      }),
      getTask: async (id: string) => id === task.id ? task : null,
    } as unknown as McpToolContext
    const added = await writer.run(context, { taskId: task.id, change: { action: 'add', title: 'Report reviewed',
      links: [{ label: 'Report', url: '/knowledge-base/spaces/s/items/p' }] } }) as {
      evals: { evals: Array<{ id: string }> }
    }
    await writer.run(context, { taskId: task.id,
      change: { action: 'update', evalId: added.evals.evals[0]!.id, checked: true } })
    const read = await getTaskEvals(prisma, actor, task.id)
    assert.ok(!('error' in read))
    assert.equal(read.evals.evals[0]!.checked, true)
    assert.deepEqual(read.evals.progress, { total: 1, checked: 1 })
    const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'evals_updated' } })
    assert.deepEqual((event.payload as { origin: unknown }).origin, { kind: 'token', keyId })
    assert.deepEqual(await reader.run({ ...context, getTask: async () => null }, { taskId: task.id }), {
      error: 'Task not found, or not one this account can reach.',
    })
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
