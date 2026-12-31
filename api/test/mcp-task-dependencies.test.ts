import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver, projectTaskVisibilityFor } from '@nessie/team-admin'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { projectTools } from '../src/mcp/tools/projects.js'
import { taskDependencyTools } from '../src/mcp/tools/task-dependencies.js'
import { taskSearchTools } from '../src/mcp/tools/task-search.js'
import { getTask } from '../src/services/tasks.js'

const tools = [...taskDependencyTools(), ...projectTools(), ...taskSearchTools()]
const tool = (name: string) => {
  const found = tools.find((entry) => entry.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

test('the dependency and project tools check their scope before anything else', async () => {
  for (const name of ['nessie_task_dependency_list', 'nessie_project_list']) {
    await assert.rejects(async () => tool(name).run({ scopes: ['boards_write'] } as never, {}), McpScopeError, name)
  }
  for (const name of ['nessie_task_dependency_update', 'nessie_project_create', 'nessie_project_update']) {
    await assert.rejects(async () => tool(name).run({ scopes: ['boards_read'] } as never, {}), McpScopeError, name)
  }
  assert.equal(tool('nessie_task_dependency_update').effect, 'write')
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

const fixture = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const prisma = new PrismaClient()
  const [organizationId, userId, credentialId] = [randomUUID(), randomUUID(), randomUUID()]
  const personDisplays = createLivePersonDisplayResolver()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'MCP dependencies' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Home', abbreviation: 'ERP' } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.user.create({ data: { id: userId, displayName: 'Test person', email: `${userId}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId, role: 'owner' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId, role: 'owner' } })
  const actorContext = AuthorizedActionContextSchema.parse({
    actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId, projectId: project.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), agentCredentialId: credentialId },
  })
  const visibility = () => projectTaskVisibilityFor(prisma, {
    isOrganizationAdmin: true, organizationId, teamId: team.id, userId })
  const context = {
    prisma, actorContext, scopes: ['boards_read', 'boards_write'], personDisplays,
    taskEventOrigin: { kind: 'token', keyId: credentialId }, cursorSecret: 'synthetic-dependency-cursor-secret',
    getTask: async (id: string) =>
      getTask(prisma, id, organizationId, await visibility(), userId, undefined, personDisplays),
    taskVisibilityFor: visibility, searchableProjectIds: createRequestHelpers(prisma).searchableProjectIds,
    isProjectAccessibleToActor: async () => true,
  } as unknown as McpToolContext
  const run = async <T>(name: string, input: Record<string, unknown>) => await tool(name).run(context, input) as T
  const ticket = (title: string) => prisma.task.create({ data: { organizationId, projectId: project.id, title } })
  return { prisma, project, run, ticket }
}

type Answer = { key: string; dependencies: { key: string }[]; blocking: { key: string }[]; added?: string[] }
type Refusal = { code: string; error: string; dependsOnTaskId?: string; path?: { key: string }[] }

dbTest('a program links tickets in bulk, reads both sides and is told about a circle', async (t) => {
  const { prisma, run, ticket } = await fixture(t)
  const [a, b, c] = [await ticket('A'), await ticket('B'), await ticket('C')]
  const added = await run<Answer>('nessie_task_dependency_update', { taskId: c.id, addTaskIds: [a.id, b.id] })
  assert.equal(added.key, 'ERP-3')
  assert.deepEqual(added.dependencies.map((row) => row.key).sort(), ['ERP-1', 'ERP-2'])
  const listed = await run<Answer>('nessie_task_dependency_list', { taskId: a.id })
  assert.deepEqual([listed.dependencies.length, listed.blocking.map((row) => row.key)], [0, ['ERP-3']])
  const circle = await run<Refusal>('nessie_task_dependency_update', { taskId: a.id, addTaskIds: [c.id] })
  assert.equal(circle.code, 'DEPENDENCY_CYCLE')
  assert.match(circle.error, /ERP-3 → ERP-1/)
  assert.deepEqual(circle.path?.map((step) => step.key), ['ERP-3', 'ERP-1'])
  const missing = randomUUID()
  assert.equal((await run<Refusal>('nessie_task_dependency_update',
    { taskId: a.id, addTaskIds: [missing] })).dependsOnTaskId, missing)
  const removed = await run<Answer>('nessie_task_dependency_update', { taskId: c.id, removeTaskIds: [a.id, b.id] })
  assert.deepEqual(removed.dependencies, [])
  assert.equal(await prisma.taskDependency.count({ where: { taskId: c.id } }), 0)
  assert.match((await run<Refusal>('nessie_task_dependency_list', { taskId: missing })).error, /not found/i)
})

dbTest('a program reads and sets abbreviations, and finds a ticket by the key they make', async (t) => {
  const { prisma, project, run, ticket } = await fixture(t)
  await ticket('A')
  type Project = { project: { id: string; abbreviation: string; sharedTeams: unknown[] } }
  const read = await run<Project>('nessie_project_list', { projectId: project.id })
  assert.deepEqual([read.project.abbreviation, read.project.sharedTeams], ['ERP', []])
  const listed = await run<{ projects: { abbreviation: string }[] }>('nessie_project_list', { query: 'erp' })
  assert.deepEqual(listed.projects.map((entry) => entry.abbreviation), ['ERP'])

  const other = await prisma.project.create({
    data: { organizationId: project.organizationId, teamId: (await prisma.project.findUniqueOrThrow({
      where: { id: project.id } })).teamId, name: 'Operations', abbreviation: 'OPS' },
  })
  const taken = await run<Refusal>('nessie_project_update', { projectId: project.id, abbreviation: 'ops' })
  assert.equal(taken.code, 'PROJECT_ABBREVIATION_TAKEN')
  assert.equal((await run<Refusal>('nessie_project_update', { projectId: project.id, abbreviation: 'E-1' })).code,
    'MCP_TOOL_INPUT_INVALID')
  const renamed = await run<Project>('nessie_project_update', { projectId: project.id, abbreviation: ' fin ' })
  assert.equal(renamed.project.abbreviation, 'FIN')
  assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: other.id } })).abbreviation, 'OPS')

  const found = async (text: string) => (await run<{ tasks: { key: string; number: number }[] }>(
    'nessie_task_search', { text })).tasks.map((task) => [task.key, task.number])
  assert.deepEqual(await found('FIN-1'), [['FIN-1', 1]])
  assert.deepEqual(await found('1'), [['FIN-1', 1]])
  assert.deepEqual(await found('ERP-1'), [])
})
