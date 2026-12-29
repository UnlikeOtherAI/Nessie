import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { channelInTeamWhere } from '@nessie/db'
import { launchLocalApps, leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { computerTools } from '../src/mcp/tools/computers.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { fixture, HOME, ORG, OTHER, PROJECT, USER } from './mcp-team-admission-fixture.js'

test('Dev and Computers require live Dev access, with separate read, write and delete runners', async t => {
  const f = await fixture(true)
  t.after(() => f.app.close())
  const run = async (effect: string, name: string, args: Record<string, unknown>) => {
    const reply = await f.rpc('tools/call', { name: 'nessie_tool_run_' + effect,
      arguments: { teamId: OTHER, name, arguments: args } })
    return JSON.parse(reply.content[0].text)
  }
  for (const [name, effect, args] of [
    ['nessie_dev_work_list', 'read', {}],
    ['nessie_dev_placement_set', 'write', { taskId: PROJECT, platform: null, pinnedMachineId: null }],
    ['nessie_computer_get', 'read', { executorId: PROJECT, aspect: 'monitor' }],
    ['nessie_computer_update', 'write', { executorId: PROJECT, action: 'pause', until: null }],
  ] as const) {
    const scope = effect === 'read' ? 'coding_sessions_read' : 'coding_sessions_execute'
    f.setScopes([effect === 'read' ? 'coding_sessions_execute' : 'coding_sessions_read'])
    assert.equal((await run(effect, name, args)).scope, scope)
    f.setScopes([scope])
    f.deniedDevTeams.add(OTHER)
    assert.equal((await run(effect, name, args)).code, 'TEAM_SECTION_DENIED')
    f.deniedDevTeams.clear()
    assert.equal((await run(effect, name, { ...args, teamId: HOME })).code, 'TEAM_TARGET_CONFLICT')
  }
  for (const args of [
    { action: 'sharing', change: { kind: 'person', userId: USER, role: null } },
    { action: 'sharing', change: { kind: 'project', projectId: HOME, enabled: false } },
    { action: 'sharing', change: { kind: 'team', enabled: false } },
    { action: 't3_sessions_toggle', enabled: false },
  ]) {
    const result = await run('write', 'nessie_computer_update', { executorId: PROJECT, ...args })
    assert.equal(result.runner, 'nessie_tool_run_delete')
  }
  for (const view of ['drafts', 'folder_sync']) {
    const result = await run('read', 'nessie_computers_list', { view })
    assert.equal(result.scope, 'coding_sessions_read')
  }
  const remove = { action: 'delete', environmentId: PROJECT }
  const name = 'nessie_dev_environment_write'
  assert.equal((await run('write', name, remove)).runner, 'nessie_tool_run_delete')
  assert.equal((await run('delete', name, { action: 'create' })).runner, 'nessie_tool_run_write')
  f.setScopes(['coding_sessions_read'])
  assert.equal((await run('delete', name, remove)).scope, 'coding_sessions_execute')
  for (const action of ['confirm', 'promote', 'pair', 'secret', 'exchange']) {
    const result = await run('write', 'nessie_computer_update', { executorId: PROJECT, action })
    assert.equal(result.code, 'MCP_TOOL_INPUT_INVALID')
  }
})

test('Dev tools read through the selected team and stop before inaccessible ticket data', async t => {
  const seen: unknown[] = []
  const actorContext = { actor: { actorType: 'user', actorId: USER }, actionContext: {},
    tenant: { organizationId: ORG, teamId: OTHER, projectId: PROJECT } }
  const context = {
    scopes: ['coding_sessions_read', 'coding_sessions_execute'], actorContext,
    prisma: {
      team: { findFirst: async () => ({ externalTeamId: null }) },
      executorConversationLease: { findMany: async ({ where }: { where: unknown }) => { seen.push(where); return [] } },
      devThreadLink: { findFirst: async ({ where }: { where: unknown }) => { seen.push(where); return null } },
    },
    encryptionKeyRing: 'isolated-dev-fixture', personDisplays: {}, taskVisibilityFor: async () => ({}),
    getTask: async (taskId: string) => { seen.push(taskId); return null },
  } as unknown as McpToolContext
  const server = buildNessieMcpServer({ teams: [], scopes: context.scopes, contextIn: async (_, section) => {
    assert.equal(section, 'dev')
    return { context }
  } })
  const client = new Client({ name: 'computer-fixture', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  t.after(async () => { await client.close(); await server.close() })
  const call = async (name: string, args: Record<string, unknown>) => {
    const reply = await client.callTool({ name, arguments: args })
    return JSON.parse((reply.content as { text: string }[])[0]!.text)
  }
  const t3Page = await call('nessie_computer_sessions_list', { source: 't3', cursor: 'next' })
  assert.match(t3Page.error, /nessie_t3_session_list/)
  assert.deepEqual(await call('nessie_computers_list', { view: 'leases', threadId: HOME }), [])
  assert.deepEqual((seen[0] as { thread: unknown }).thread,
    { channel: { is: channelInTeamWhere(OTHER, USER) } })
  assert.equal((await call('nessie_dev_session_log_get', { sessionId: HOME })).code, 'NOT_FOUND')
  assert.deepEqual(seen[1], { id: HOME, organizationId: ORG, teamId: OTHER })
  assert.deepEqual(await call('nessie_dev_placement_set', { taskId: HOME, platform: null, pinnedMachineId: null }),
    { error: 'NOT_FOUND' })
  assert.equal(seen[2], HOME)
  assert.equal((await call('nessie_computer_update',
    { executorId: HOME, action: 'resume', enabled: true })).error, 'INVALID_INPUT')
  assert.equal((await call('nessie_dev_environment_write',
    { action: 'update', environmentId: HOME })).error, 'INVALID_INPUT')
})

test('only the holder can end a lease through MCP in its team', { skip: !process.env.DATABASE_URL }, async () => {
  const prisma = leaseTestPrisma()
  try {
    const world = await seedLeaseWorld(prisma)
    try {
      const { lease } = await launchLocalApps(world)
      const end = computerTools.find(tool => tool.name === 'nessie_computer_lease_end')!
      const call = (actorContext: typeof world.holderContext) => end.run({
        actorContext, scopes: ['coding_sessions_execute'], prisma, personDisplays: {}, taskVisibilityFor: async () => ({}),
      } as unknown as McpToolContext, { leaseId: lease.id })
      const holder = world.holderContext
      assert.ok('error' in (await call(world.adminContext) as object))
      assert.ok('error' in (await call({ ...holder, tenant: { ...holder.tenant, teamId: OTHER } }) as object))
      assert.deepEqual(await call(holder), { ended: true, leaseId: lease.id })
    } finally { await world.cleanup() }
  } finally { await prisma.$disconnect() }
})
