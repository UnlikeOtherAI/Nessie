import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import { createUoaHumanAdmission, isAgentAccessibleToActor } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import {
  agentStoreTestDeps, withPublisher, type PublisherSeed,
} from '../../packages/team-admin/test/agent-store-db-fixture.js'
import { createMcpAgentsRuntime } from '../src/mcp/agents-runtime.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'

/**
 * Agents through the MCP server (docs/standards/paired-agents.md → "Agents"):
 * a program creates and changes agents and gives them sub-agents by the
 * functions the person's own screens call, inside the scopes it was lent and
 * never past what that person may edit.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const READS = ['nessie_agent_list', 'nessie_agent_get', 'nessie_agent_team_get']
const WRITES = ['nessie_agent_create', 'nessie_agent_update', 'nessie_agent_sub_agent_write']

test('agent tools check their scope before reading or changing anything', async () => {
  const tools = nessieMcpTools()
  const args = { agentId: randomUUID(), name: 'Nobody', purpose: 'Nothing.', subAgentId: randomUUID(),
    template: 'researcher', visibility: 'private' }
  const reconcile = tools.find(tool => tool.name === 'nessie_agent_core_reconcile')
  assert.ok(reconcile)
  for (const scope of ['agents_write', 'approvals_write']) {
    await assert.rejects(() => reconcile.run({ scopes: [scope] } as never, args), McpScopeError)
  }
  for (const name of [...READS, ...WRITES]) {
    const tool = tools.find((entry) => entry.name === name)
    assert.ok(tool, `${name} is registered`)
    await assert.rejects(async () => tool.run({ scopes: [] } as never, args), McpScopeError)
  }
  // Reading agents never lends creating or changing them.
  for (const name of WRITES) {
    const tool = tools.find((entry) => entry.name === name)!
    assert.equal(tool.effect === 'read', false)
    await assert.rejects(async () => tool.run({ scopes: ['agents_read'] } as never, args), McpScopeError)
  }
})

const removeJobs = async (prisma: PrismaClient, seed: PublisherSeed): Promise<void> => {
  await prisma.queueJob.deleteMany({
    where: { payload: { equals: seed.organization.id, path: ['organizationId'] } },
  })
}

dbTest('a program creates and changes agents and their sub-agents as the person it is signed in as', async (t) => {
  await withPublisher('mcp-agents', async (prisma, seed) => {
    const store = agentStoreTestDeps(prisma)
    t.after(store.cleanup)
    const deps = {
      config: { model: { apiKey: '', baseUrl: '', modelName: 'deepseek-v4-flash', provider: 'deepseek' } },
      fileService: store.deps.files,
      isAgentAccessibleToActor: (actor: AuthorizedActionContext, agentId: string) =>
        isAgentAccessibleToActor(prisma, actor, agentId),
      knowledgeProvider: store.deps.knowledge,
      ledgerIdentity: null,
      prisma,
      subscriptionSecrets: null,
    } as unknown as Parameters<typeof createKnowledgeAccess>[0]
    const agents = createMcpAgentsRuntime(deps, createKnowledgeAccess(deps))
    const connect = async (actorContext: AuthorizedActionContext, scopes: McpToolContext['scopes']) => {
      const context = {
        actorContext, agents, checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
        encryptionKeyRing: { activeVersion: 'test', keys: { test: 'synthetic-agent-tools-key' } },
        getTask: async () => null,
        // The endpoint's own admission: an MCP call carries no request receipt
        // of its own, so each agent tool prepares one from it.
        humanAuthority: createUoaHumanAdmission(prisma, { uoaConfigured: false }),
        isProjectAccessibleToActor: async () => true, knowledge: null, prisma, scopes,
        spreadsheet: null,
      } satisfies McpToolContext
      const server = buildNessieMcpServer({ contextIn: async () => ({ context }), teams: [] })
      const client = new Client({ name: 'agent-tools-client', version: '1' })
      const [caller, service] = InMemoryTransport.createLinkedPair()
      t.after(async () => { await client.close(); await server.close() })
      await server.connect(service)
      await client.connect(caller)
      return async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ arguments: args, name })
        const text = (result.content as Array<{ text: string }>)[0]!.text
        return { isError: result.isError === true, payload: JSON.parse(text) as Record<string, unknown> }
      }
    }
    const owner = await connect(seed.actor(seed.owner.id, 'member', seed.teamA.id), ['agents_read', 'agents_write'])
    const steward = seed.agents.steward.id

    // The list is the person's own: their agents, no built-in agent and no temporary helper.
    const listed = await owner('nessie_agent_list', {})
    const names = (listed.payload.agents as Array<{ name: string }>).map((agent) => agent.name)
    assert.ok(names.includes('Steward') && names.includes('Private'))
    assert.equal(names.includes('Built in') || names.includes('Helper'), false)

    // Created as the form creates one: owned by the person, on the level asked for, its instructions as written.
    const created = await owner('nessie_agent_create', {
      instructions: 'Check every contract for a missing signature.', level: 'medium', name: 'Contract checker',
      role: 'checks contracts', visibility: 'private',
    })
    assert.equal(created.isError, false, JSON.stringify(created.payload))
    const { level, visibility, yours } = created.payload
    assert.deepEqual({ level, visibility, yours },
      { level: 'medium', visibility: 'private', yours: true })
    const checkerId = created.payload.id as string
    const row = await prisma.agent.findUniqueOrThrow({ where: { id: checkerId } })
    assert.deepEqual({ owner: row.ownerUserId, team: row.teamId }, { owner: seed.owner.id, team: seed.teamA.id })
    assert.equal(await prisma.auditLog.count({ where: { action: 'agent.created', resourceId: checkerId } }), 1)

    const read = await owner('nessie_agent_get', { agentId: checkerId })
    assert.equal(read.payload.instructions, 'Check every contract for a missing signature.')

    const updated = await owner('nessie_agent_update', {
      agentId: checkerId, instructions: 'Check every contract for a missing signature and date.', name: 'Contracts',
    })
    assert.equal(updated.isError, false, JSON.stringify(updated.payload))
    assert.equal(updated.payload.name, 'Contracts')
    const core = await readCanonicalAgentCore(prisma, store.deps.files, {
      agentId: checkerId, organizationId: seed.organization.id,
    })
    assert.equal(core?.systemPrompt, 'Check every contract for a missing signature and date.')

    // A ready-made sub-agent in one call, and once per agent.
    const hired = await owner('nessie_agent_sub_agent_write', { action: 'hire', agentId: steward, template: 'researcher' })
    assert.equal(hired.isError, false, JSON.stringify(hired.payload))
    assert.equal(hired.payload.created, true)
    const researcherId = hired.payload.subAgentId as string
    const team = hired.payload.team as {
      handsWorkTo: Array<{ agentId: string; subAgentId: string; enabled: boolean }>
      readyMade: Array<{ addedAgentId: string | null; agents: number; name: string; template: string }>
    }
    assert.deepEqual(team.handsWorkTo.map(edge => [edge.agentId, edge.subAgentId, edge.enabled]),
      [[steward, researcherId, true]])
    assert.deepEqual(team.readyMade.map(entry => [entry.template, entry.name, entry.agents, entry.addedAgentId]),
    [['researcher', 'Researcher', 1, researcherId]])
    assert.equal((await owner('nessie_agent_sub_agent_write', { action: 'hire', agentId: steward, template: 'researcher' }))
      .payload.created, false)

    // An existing agent becomes a sub-agent, is read back, and is taken off again.
    const privateAgent = seed.agents.private.id
    const set = await owner('nessie_agent_sub_agent_write', {
      action: 'set', agentId: privateAgent, purpose: 'Hand it every contract before it is signed.', subAgentId: checkerId,
    })
    assert.equal(set.isError, false, JSON.stringify(set.payload))
    const teamRead = await owner('nessie_agent_team_get', { agentId: privateAgent })
    assert.deepEqual(teamRead.payload.handsWorkTo, [{
      agentId: privateAgent, enabled: true, purpose: 'Hand it every contract before it is signed.',
      subAgentId: checkerId,
    }])
    const removed = await owner('nessie_agent_sub_agent_write', { action: 'remove', agentId: privateAgent, subAgentId: checkerId })
    assert.deepEqual((removed.payload.team as typeof team).handsWorkTo, [])
    assert.ok(await prisma.agent.findUnique({ where: { id: checkerId } }), 'removing a relationship deletes no agent')

    // A refusal is a result a program can read, never a fault, and nothing is changed.
    const colleague = await connect(seed.actor(seed.colleague.id, 'member', seed.teamA.id),
      ['agents_read', 'agents_write'])
    const refusedHire = await colleague('nessie_agent_sub_agent_write', { action: 'hire', agentId: steward, template: 'researcher' })
    assert.deepEqual({ code: refusedHire.payload.code, isError: refusedHire.isError },
      { code: 'SPECIALIST_EDIT_DENIED', isError: true })
    const refusedEdit = await colleague('nessie_agent_update', { agentId: steward, name: 'Taken over' })
    assert.equal(refusedEdit.isError, true, JSON.stringify(refusedEdit.payload))
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: steward } })).name, 'Steward')
    // Somebody else's private agent is not there to read or change.
    assert.equal((await colleague('nessie_agent_get', { agentId: checkerId })).payload.code, 'AGENT_NOT_FOUND')
    assert.equal((await colleague('nessie_agent_update', { agentId: checkerId, name: 'Mine' })).payload.code,
      'AGENT_NOT_FOUND')
  }, removeJobs)
})
