import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import { readMcpTaskAssignees } from '../src/mcp/task-assignees.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

/**
 * A paired MCP call carries the endpoint's team actor, which holds no prepared
 * human authority. In a UOA team the agent entitlement reads only a prepared
 * actor, so the assignee list showed people and no agents while nessie_agent_list,
 * which prepares one, showed the same account its agents. The assignment tools
 * now admit the person exactly as the agent tools do.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: TestContext) => {
  const f = await commsSourceFixture(t)
  await f.prisma.project.update({ where: { id: f.team.projectId }, data: { teamId: f.team.id } })
  const otherProject = await f.prisma.project.create({ data: { organizationId: f.org.id, name: 'Other team work' } })
  const otherTeam = await f.prisma.team.create({ data: { projectId: otherProject.id, name: null,
    externalOrgId: f.org.externalOrgId, externalTeamId: randomUUID() } })
  const otherTeamAgent = await f.prisma.agent.create({ data: { organizationId: f.org.id, teamId: otherTeam.id,
    name: 'Other team CTO', agentKind: 'shared', visibility: 'team' } })
  const privateAgent = await f.prisma.agent.create({ data: { organizationId: f.org.id, teamId: f.team.id,
    name: 'Someone else private', visibility: 'private', ownerUserId: f.people[1]!.id } })
  const task = await f.prisma.task.create({ data: { organizationId: f.org.id, projectId: f.team.projectId,
    title: 'Native editable ticket' } })
  const members: TeamMemberRecord[] = f.people.map(person => ({ uoaSub: person.uoaSub!, status: 'ACTIVE',
    orgRole: 'admin', teamRole: 'member' }))
  const directory: UoaIdentityDirectory = { list: async () => members, listCurrent: async () => members,
    invalidateOrganization: () => undefined }
  const { raw } = await f.identity(0)
  return { f, otherTeamAgent, privateAgent, task, directory, raw }
}

const connect = async (t: TestContext, s: Awaited<ReturnType<typeof setup>>,
  actorContext: AuthorizedActionContext, humanAuthority: McpToolContext['humanAuthority']) => {
  const { f, task, directory } = s
  const personDisplays = createLivePersonDisplayResolver()
  // The endpoint's own wiring: the closure reads as whichever actor the tool admitted.
  const context: McpToolContext = { actorContext, prisma: f.prisma, personDisplays, humanAuthority,
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'synthetic-uoa-assignment-key' } },
    scopes: ['boards_read', 'boards_write'],
    taskAssignees: actor => readMcpTaskAssignees(f.prisma, actor, directory),
    getTask: async id => (id === task.id ? { id } as never : null),
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    isProjectAccessibleToActor: async (_actor, projectId) => projectId === f.team.projectId,
    knowledge: null, spreadsheet: null }
  const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [] })
  const client = new Client({ name: 'uoa-assignment-client', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  return async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as Array<{ text: string }>)[0]!.text
    return { isError: result.isError === true, text, payload: JSON.parse(text) as Record<string, any> }
  }
}

dbTest('a UOA team member lists and assigns their own agent through MCP, never another team or private one',
  async t => {
    const s = await setup(t)
    const { f, task } = s
    // The raw team actor, as the endpoint passes it, with the endpoint's admission.
    const call = await connect(t, s, s.raw, f.deps.humanAuthority)

    const listing = await call('nessie_task_assignee_list', { taskId: task.id })
    assert.equal(listing.isError, false, listing.text)
    const agentIds = (listing.payload.agents as Array<{ id: string }>).map(agent => agent.id)
    assert.deepEqual(agentIds, [f.agent.id], 'the selected team agent is offered, as the web picker offers it')
    assert.equal((listing.payload.people as unknown[]).length, f.people.length)

    // Assign, then replay the same assignment: both succeed and nothing else changes.
    for (let attempt = 0; attempt < 2; attempt++) {
      const assigned = await call('nessie_task_assign', { taskId: task.id, assignee: { kind: 'agent', id: f.agent.id } })
      assert.equal(assigned.isError, false, assigned.text)
      assert.equal((await f.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assigneeAgentId, f.agent.id)
    }
    assert.equal(await f.prisma.taskEvent.count({ where: { taskId: task.id } }), 1, 'a replay records no second event')
    assert.equal(await f.prisma.boardSource.count({ where: { organizationId: f.org.id } }), 0,
      'an inert native board has no provider to write back to')

    for (const refused of [s.otherTeamAgent.id, s.privateAgent.id]) {
      const result = await call('nessie_task_assign', { taskId: task.id, assignee: { kind: 'agent', id: refused } })
      assert.match(result.text, /Choose a current ticket assignee/)
    }
    assert.equal((await f.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assigneeAgentId, f.agent.id)

    // Creating a ticket for the agent reads the same prepared authority.
    const created = await call('nessie_tool_run_write', { name: 'nessie_task_create', arguments: {
      projectId: f.team.projectId, title: 'Made for the CTO', assigneeAgentId: f.agent.id } })
    assert.equal(created.isError, false, created.text)
    const made = await f.prisma.task.findFirstOrThrow({ where: { organizationId: f.org.id, title: 'Made for the CTO' } })
    assert.equal(made.assigneeAgentId, f.agent.id)
    const foreign = await call('nessie_tool_run_write', { name: 'nessie_task_create', arguments: {
      projectId: f.team.projectId, title: 'Not for another team', assigneeAgentId: s.otherTeamAgent.id } })
    assert.match(foreign.text, /ASSIGNEE_AGENT_NOT_FOUND|agent/i)
    assert.equal(await f.prisma.task.count({ where: { title: 'Not for another team' } }), 0)
  })

dbTest('MCP assignment refuses when the person\'s team access cannot be verified or is not this team', async t => {
  const s = await setup(t)
  const { f, task } = s
  await f.prisma.task.update({ where: { id: task.id }, data: { assigneeAgentId: f.agent.id } })

  // An identity that names another team admits nothing.
  const elsewhere = { ...s.raw, actionContext: { ...s.raw.actionContext,
    uoaIdentity: { ...s.raw.actionContext.uoaIdentity!, teamId: randomUUID() } } }
  const denied = await connect(t, s, elsewhere, f.deps.humanAuthority)
  assert.equal((await denied('nessie_task_assignee_list', { taskId: task.id })).payload.code, 'NOT_A_MEMBER')
  assert.equal((await denied('nessie_task_assign', { taskId: task.id, assignee: null })).payload.code, 'NOT_A_MEMBER')

  // A fresh admission with UOA down: a retryable refusal, never an empty agent list.
  const fresh = f.freshDeps()
  f.setUnavailable()
  const down = await connect(t, s, s.raw, fresh.humanAuthority)
  const listing = await down('nessie_task_assignee_list', { taskId: task.id })
  assert.equal(listing.payload.code, 'AUTHORIZATION_UNAVAILABLE', listing.text)
  const assign = await down('nessie_task_assign', { taskId: task.id, assignee: null })
  assert.equal(assign.payload.code, 'AUTHORIZATION_UNAVAILABLE', assign.text)
  assert.equal((await f.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assigneeAgentId, f.agent.id)
})
