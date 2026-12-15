import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AgentRecord, AuthorizedActionContext } from '@nessie/schemas'

import type { McpAgentsRuntime } from '../src/mcp/agents-runtime.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'

/**
 * Editing an agent fully through MCP (docs/standards/paired-agents.md →
 * "Agents"): every setting its pages change has a tool in the Agents section,
 * behind the agents scopes, and what grants an agent reach is refused to an
 * actor that is not a person before anything is read.
 */

const READS = ['nessie_agent_config_get', 'nessie_agent_triggers_list']
const WRITES = ['nessie_agent_access_set', 'nessie_agent_computer_access_set', 'nessie_agent_skills_set',
  'nessie_agent_channel_set', 'nessie_agent_trigger_write']
const DELETE_INPUTS: Array<[string, Record<string, unknown>]> = [
  ['nessie_agent_channel_set', { action: 'remove' }],
  ['nessie_agent_trigger_write', { action: 'delete' }],
]

const organizationId = randomUUID()
const teamId = randomUUID()
const agentId = randomUUID()

const actorOf = (actorType: 'user' | 'agent', roles: string[] = ['owner']) => ({
  actionContext: { requestId: randomUUID() },
  actor: { actorId: randomUUID(), actorType, roles },
  tenant: { organizationId, teamId },
}) as unknown as AuthorizedActionContext

/** A database that fails the test the moment anything reads it. */
const untouchable = new Proxy({}, {
  get: (_target, key) => {
    if (key === 'then') return undefined
    throw new Error(`The database was read (${String(key)}) before the refusal`)
  },
})

const contextFor = (
  actorContext: AuthorizedActionContext,
  overrides: Partial<McpToolContext> & { agents?: Partial<McpAgentsRuntime> | null } = {},
) => ({
  actorContext,
  agents: {} as McpAgentsRuntime,
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'synthetic-agent-edit-key' } },
  getTask: async () => null,
  isProjectAccessibleToActor: async () => true,
  knowledge: null,
  prisma: untouchable,
  scopes: ['agents_read', 'agents_write'],
  spreadsheet: null,
  ...overrides,
}) as unknown as McpToolContext

const tool = (name: string) => {
  const found = nessieMcpTools().find((entry) => entry.name === name)
  assert.ok(found, `${name} is registered`)
  return found
}

test('every agent edit tool is in the Agents section with the effect its name says', () => {
  const agents = nessieMcpToolSections().find((section) => section.id === 'agents')!
  const names = new Set(agents.tools.map((entry) => entry.name))
  for (const name of [...READS, ...WRITES]) assert.ok(names.has(name), `${name} is in Agents`)
  for (const name of READS) assert.equal(tool(name).effect, 'read', name)
  for (const name of WRITES) assert.equal(tool(name).effect, 'write', name)
  for (const [name, input] of DELETE_INPUTS) assert.equal(tool(name).effectForInput?.(input), 'delete', name)
})

test('agent edit tools check their scope first, and reading never lends changing', async () => {
  const args = { agentId, executorId: randomUUID(), channelId: randomUUID(), triggerId: randomUUID(),
    enabled: true, allowed: true, type: 'manual', mode: 'all_published', revision: 0, selections: [],
    aspect: 'access', action: 'add' }
  for (const name of [...READS, ...WRITES]) {
    await assert.rejects(async () => tool(name).run({ scopes: [] } as never, args), McpScopeError, name)
  }
  for (const name of WRITES) {
    await assert.rejects(async () => tool(name).run({ scopes: ['agents_read'] } as never, args), McpScopeError, name)
  }
})

test('granting reach is refused to an actor that is not a person, before anything is read', async () => {
  let changed = false
  const agents = {
    setComputerAccess: async () => { changed = true },
    setToolGrants: async () => { changed = true; return {} as never },
    update: async () => { changed = true; return null },
  } as Partial<McpAgentsRuntime>
  const context = contextFor(actorOf('agent'), { agents: agents as McpAgentsRuntime })
  for (const [name, args] of [
    ['nessie_agent_access_set', { agentId, browser: true }],
    ['nessie_agent_access_set', { agentId, tools: { kb_search: true } }],
    ['nessie_agent_computer_access_set', { agentId, executorId: randomUUID(), allowed: true }],
  ] as const) {
    assert.deepEqual(await tool(name).run(context, args), {
      code: 'PERSON_REQUIRED', error: 'Only a person may change what an agent can reach.',
    }, name)
  }
  assert.equal(changed, false)
})

test('organisation management is refused by the shared writers, as their routes refuse it', async () => {
  const member = actorOf('user', ['member'])
  const triggers = { prisma: untouchable, isTriggerAccessibleToActor: async () => true,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null, teamId }) }
  const context = contextFor(member, { agents: { triggers } as unknown as McpAgentsRuntime })
  const forbidden = { code: 'FORBIDDEN', error: 'Owner or admin access required' }
  assert.deepEqual(await tool('nessie_agent_trigger_write').run(context, { action: 'create', agentId, type: 'manual' }), forbidden)
  assert.deepEqual(await tool('nessie_agent_trigger_write').run(context, { action: 'update', triggerId: randomUUID(), enabled: false }),
    forbidden)
  assert.deepEqual(await tool('nessie_agent_trigger_write').run(context, { action: 'delete', triggerId: randomUUID() }), forbidden)
  assert.deepEqual(await tool('nessie_agent_triggers_list').run(context, { agentId }), forbidden)
  assert.deepEqual(await tool('nessie_agent_channel_set').run(context, { action: 'add', agentId, channelId: randomUUID() }),
    forbidden)
  assert.deepEqual(await tool('nessie_agent_channel_set').run(context, { action: 'remove', agentId, channelId: randomUUID() }),
    forbidden)
})

test('a schedule fires as its creator, so only a person may create one', async () => {
  const triggers = { prisma: untouchable, isTriggerAccessibleToActor: async () => true,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null, teamId }) }
  const context = contextFor(actorOf('agent'), { agents: { triggers } as unknown as McpAgentsRuntime })
  assert.deepEqual(await tool('nessie_agent_trigger_write').run(context, {
    action: 'create', agentId, type: 'scheduled', config: { cron: '0 9 * * 1' },
  }), { code: 'FORBIDDEN', error: 'User actor required' })
  // The signing secret is a person's to type; the tool takes no such field.
  const refused = await tool('nessie_agent_trigger_write').run(contextFor(actorOf('user'), {
    agents: { triggers } as unknown as McpAgentsRuntime,
  }), { action: 'create', agentId, type: 'webhook', webhookSigningSecret: 'x'.repeat(32) }) as { code: string }
  assert.equal(refused.code, 'VALIDATION_ERROR')
})

test('paired MCP refuses both trigger visibility changes and links to the editor', async () => {
  const actor = actorOf('user')
  const triggerId = randomUUID()
  let reads = 0
  let config: Record<string, string> = {}
  const prisma = { agentTrigger: { findFirst: async () => {
    reads += 1
    return { id: triggerId, agentId, type: 'webhook', config, createdAt: new Date(), updatedAt: new Date() }
  } } }
  const triggers = { prisma, isTriggerAccessibleToActor: async () => true }
  const context = contextFor(actor, { agents: { triggers } as unknown as McpAgentsRuntime })
  const update = tool('nessie_agent_trigger_write')
  const expected = { code: 'TRIGGER_VISIBILITY_SESSION_REQUIRED',
    error: 'Open this trigger in Nessie to change who it belongs to.',
    details: { page: `/admin/automations/triggers/${triggerId}` } }
  assert.deepEqual(await update.run(context, { action: 'update', triggerId, visibility: 'private' }), expected)
  config = { createdByUserId: actor.actor.actorId }
  assert.deepEqual(await update.run(context, { action: 'update', triggerId, visibility: 'team' }), expected)
  assert.equal(reads, 2, 'only admission reads the trigger; the write service is never entered')
})

test('trigger discovery describes visibility and the MCP runner returns structured trigger records', async (t) => {
  const id = randomUUID()
  const date = new Date('2026-01-01T00:00:00Z')
  const actor = actorOf('user')
  const prisma = { agentTrigger: { findMany: async ({ select }: { select?: { config: boolean } }) => {
    if (select) return [] // This agent has no mailbox routing rules.
    return [{ id, agentId, type: 'interval', status: 'active', enabled: true,
      config: { interval_minutes: 15 }, createdAt: date, updatedAt: date }]
  } } } as unknown as McpToolContext['prisma']
  const triggers = { prisma, resolveAgentTriggerHolder: async () => ({
    authorUserId: null, teamId, viewerUserId: actor.actor.actorId,
  }) }
  const context = contextFor(actor, { prisma, agents: { triggers } as unknown as McpAgentsRuntime })
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context }) })
  const client = new Client({ name: 'trigger-visibility-test', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  t.after(async () => { await client.close(); await server.close() })
  await server.connect(service)
  await client.connect(caller)
  const discovery = await client.callTool({ name: 'nessie_tool_section_get', arguments: {
    tools: ['nessie_agent_trigger_write', 'nessie_agent_triggers_list'],
  } })
  const discoveryText = (discovery.content as Array<{ text: string }>)[0]!.text
  assert.match(discoveryText, /interval triggers default to private/)
  assert.match(discoveryText, /open the trigger in Nessie/)
  assert.match(discoveryText, /"outputSchema"/)

  const result = await client.callTool({ name: 'nessie_tool_run_read', arguments: {
    name: 'nessie_agent_triggers_list', arguments: { agentId },
  } })
  const text = (result.content as Array<{ text: string }>)[0]!.text
  assert.ok(!result.isError, text)
  assert.deepEqual(JSON.parse(JSON.stringify(result.structuredContent)), JSON.parse(text))
  assert.match(text, /"visibility":"team"/)
  assert.ok(text.includes(`/admin/automations/triggers/${id}`))
})

test('the agent settings a page changes reach the agent page\'s own update', async () => {
  let sent: unknown = null
  const agent = {
    id: agentId, name: 'Contracts', role: 'checks contracts', status: 'idle', visibility: 'team',
    ownerUserId: null, modelTier: 'medium', thinking: null, todosEnabled: true, effort: 'high',
    contextStrategy: 'agent_managed', voiceName: 'Kore', defaultRunCreditCap: '2.5', channelIds: [],
    browserEnabled: false,
  } as unknown as AgentRecord
  const context = contextFor(actorOf('user'), {
    agents: { update: async (_actor, _id, body) => { sent = body; return agent as never } } as McpAgentsRuntime,
  })
  const result = await tool('nessie_agent_update').run(context, {
    agentId, effort: 'high', contextStrategy: 'agent_managed', voice: 'Kore', todosEnabled: true,
    defaultRunCreditCap: '2.5',
  }) as Record<string, unknown>
  assert.deepEqual(sent, { effort: 'high', contextStrategy: 'agent_managed', voiceName: 'Kore', todosEnabled: true,
    defaultRunCreditCap: '2.5' })
  assert.deepEqual({ effort: result.effort, contextStrategy: result.contextStrategy, voice: result.voice,
    todosEnabled: result.todosEnabled, defaultRunCreditCap: result.defaultRunCreditCap },
  { effort: 'high', contextStrategy: 'agent_managed', voice: 'Kore', todosEnabled: true, defaultRunCreditCap: '2.5' })
  // A cleared voice and cap are an explicit null, as the About tab sends them.
  await tool('nessie_agent_update').run(context, { agentId, voice: null, defaultRunCreditCap: null })
  assert.deepEqual(sent, { voiceName: null, defaultRunCreditCap: null })
})

test('memory settings say so plainly where no memory service is configured', async () => {
  const context = contextFor(actorOf('user'), { agents: { memories: null } as unknown as McpAgentsRuntime })
  const unavailable = { code: 'MEMORY_UNAVAILABLE', error: 'Memories are not available on this deployment.' }
  assert.deepEqual(await tool('nessie_agent_config_get').run(context, { agentId, aspect: 'memory' }), unavailable)
  assert.deepEqual(await tool('nessie_agent_update').run(context, { agentId, memoryEnabled: false }), unavailable)
})

test('an agent\'s instruction files keep the agent page\'s authority and their filename through the docs tools',
  async () => {
    const pageId = randomUUID()
    const page = { id: pageId, spaceId: 'agent-home', kind: 'file', organizationId, title: 'AGENTS.md',
      latestVersion: { id: randomUUID(), attachmentId: randomUUID() } }
    const prisma = { agentCoreDocument: { findUnique: async () => ({ agentId, role: 'identity' }) } }
    const context = contextFor(actorOf('agent'), {
      fileService: {} as never,
      knowledge: {
        buildDisclosureViewer: () => null,
        buildViewer: async () => ({ bypass: true }) as never,
        filterReadablePages: async (_viewer: unknown, pages: unknown[]) => pages,
        provider: { getPage: async () => page, getSpace: async () => ({ id: 'agent-home' }) },
      } as never,
      prisma: prisma as never,
      scopes: ['documents_read', 'agents_write'],
    })
    const read = await tool('nessie_doc_get').run(context, { pageId }) as Record<string, unknown>
    assert.deepEqual(read.agentInstructions, { agentId, role: 'identity', filename: 'AGENTS.md' })
    const refusal = { code: 'AGENT_CORE_HUMAN_EDIT_REQUIRED',
      error: 'Only an authorized person may edit active agent instructions' }
    assert.deepEqual(await tool('nessie_doc_source_update').run(context, {
      pageId, baseVersionId: page.latestVersion.id, contentBase64: Buffer.from('# Rules').toString('base64'),
    }), refusal)
    const unexpectedAdmission = async () => assert.fail('An agent edit must be refused before human admission')
    const humanAuthority = Object.assign(unexpectedAdmission, {
      prepare: unexpectedAdmission, consume: unexpectedAdmission,
    })
    assert.deepEqual(await tool('nessie_doc_update').run({ ...context, humanAuthority }, {
      pageId, title: 'RULES.md',
    }), refusal)
  })
