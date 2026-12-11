import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'

import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('P8b: nessie_channels_search is registered in channels-inbox with channels_read', () => {
  const section = nessieMcpToolSections().find((entry) => entry.id === 'channels-inbox')
  assert.ok(section)
  const tool = section.tools.find((entry) => entry.name === 'nessie_channels_search')
  assert.ok(tool, 'nessie_channels_search must be registered in channels-inbox')
  assert.equal(tool.effect, 'read')
  assert.equal(tool.requiredScope, 'channels_read')
  assert.ok(nessieMcpTools().some((entry) => entry.name === 'nessie_channels_search'))
})

test('P8b: nessie_channels_search refuses without channels_read before any lookup', async (t) => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  let touched = false
  const server = buildNessieMcpServer({
    scopes: ['boards_read'],
    teams: [{ teamId: randomUUID(), publicId: 'team-1', name: 'Team' }],
    contextIn: async () => ({
      context: {
        scopes: ['boards_read'],
        prisma: new Proxy({}, { get: () => { touched = true; throw new Error('DB touched before scope gate') } }),
      } as unknown as McpToolContext,
    }),
  })
  const client = new Client({ name: 'p8b-channels-search-test', version: '1.0.0' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  t.after(async () => { await client.close(); await server.close() })

  const res = await client.callTool({
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_channels_search', arguments: { query: 'release plan' } },
  })
  assert.equal(res.isError, true)
  const text = (res.content as { type: string; text: string }[])[0]?.text ?? ''
  assert.equal((JSON.parse(text) as { scope?: string }).scope, 'channels_read')
  assert.equal(touched, false)
})

test('P8b: nessie_channels_search requires a selected team and refuses foreign cursors', async () => {
  const tool = nessieMcpTools().find((entry) => entry.name === 'nessie_channels_search')!
  await assert.rejects(() => tool.run({ scopes: [] } as unknown as McpToolContext, { query: 'hello' }), McpScopeError)

  const noTeam = await tool.run({
    scopes: ['channels_read'],
    actorContext: {
      actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
      tenant: { organizationId: randomUUID() },
      actionContext: { agentCredentialId: randomUUID() },
    },
  } as unknown as McpToolContext, { query: 'hello' })
  assert.deepEqual(noTeam, {
    code: 'TEAM_REQUIRED',
    error: 'Select a team before searching Channels · Inbox.',
  })

  const badCursor = await tool.run({
    scopes: ['channels_read'],
    cursorSecret: 'secret-a',
    prisma: {
      channel: { findMany: async () => [] },
      $queryRaw: async () => [],
    },
    actorContext: {
      actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() },
      actionContext: { agentCredentialId: randomUUID() },
    },
  } as unknown as McpToolContext, { query: 'hello', cursor: 'csc1.forged' })
  assert.equal((badCursor as { retryable?: boolean }).retryable, false)
  assert.match((badCursor as { error?: string }).error ?? '', /cursor/i)
})

runDatabaseTest('P8b DB: nessie_channels_search returns admitted hits with coverage and hides private rooms', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const org = await prisma.organization.create({ data: { name: `p8b-org-${suffix}` } })
  const [ada, ben] = await Promise.all(['ada', 'ben'].map((name) => prisma.user.create({
    data: { displayName: name, email: `${name}-${suffix}@p8b.test` },
  })))
  await prisma.organizationMember.createMany({
    data: [ada, ben].map((user) => ({ organizationId: org.id, userId: user.id, role: 'member' })),
  })
  const project = await prisma.project.create({
    data: { name: `Proj-${suffix}`, organizationId: org.id, visibility: 'public' },
  })
  const team = await prisma.team.create({ data: { name: `Team-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [ada, ben].map((user) => ({ teamId: team.id, userId: user.id })) })
  const openRoom = await prisma.channel.create({
    data: {
      organizationId: org.id, projectId: project.id, teamId: team.id,
      label: `lantern-ops-${suffix}`, slug: `lantern-ops-${suffix}`, visibility: 'public',
      members: { create: [{ userId: ada.id }, { userId: ben.id }] },
    },
  })
  const privateRoom = await prisma.channel.create({
    data: {
      organizationId: org.id, projectId: project.id, teamId: team.id,
      label: `lantern-secret-${suffix}`, slug: `lantern-secret-${suffix}`, visibility: 'private',
      members: { create: [{ userId: ben.id }] },
    },
  })
  const openThread = await prisma.thread.create({ data: { channelId: openRoom.id } })
  const privateThread = await prisma.thread.create({ data: { channelId: privateRoom.id } })
  const visibleMsg = await prisma.message.create({
    data: { threadId: openThread.id, role: 'user', userId: ada.id, content: `Harbor lantern schedule ${suffix}` },
  })
  const hiddenMsg = await prisma.message.create({
    data: { threadId: privateThread.id, role: 'user', userId: ben.id, content: `Harbor lantern secret ${suffix}` },
  })
  t.after(async () => {
    await prisma.message.deleteMany({ where: { threadId: { in: [openThread.id, privateThread.id] } } })
    await prisma.thread.deleteMany({ where: { id: { in: [openThread.id, privateThread.id] } } })
    await prisma.channel.deleteMany({ where: { id: { in: [openRoom.id, privateRoom.id] } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ada.id, ben.id] } } })
    await prisma.$disconnect()
  })

  const tool = nessieMcpTools().find((entry) => entry.name === 'nessie_channels_search')!
  const context = {
    prisma,
    scopes: ['channels_read'],
    cursorSecret: 'p8b-test-secret',
    personDisplays: createLivePersonDisplayResolver(),
    actorContext: {
      actor: { actorId: ada.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id },
      actionContext: { agentCredentialId: randomUUID() },
    },
  } as unknown as McpToolContext

  const res = await tool.run(context, { query: `lantern ${suffix}` }) as {
    hits: { card: { ref: { kind: string; id: string } } }[]
    coverage: { kind: string; state: string }[]
    nextCursor: string | null
  }
  const hitIds = res.hits.map((hit) => hit.card.ref.id)
  assert.ok(hitIds.includes(openRoom.id), 'finds readable public room')
  assert.ok(hitIds.includes(visibleMsg.id), 'finds readable message')
  assert.ok(!hitIds.includes(privateRoom.id), 'hides private room')
  assert.ok(!hitIds.includes(hiddenMsg.id), 'hides private room message')
  assert.deepEqual(
    res.coverage
      .map((entry) => ({ kind: entry.kind, state: entry.state }))
      .sort((a, b) => a.kind.localeCompare(b.kind)),
    [{ kind: 'channel', state: 'searched' }, { kind: 'message', state: 'searched' }],
  )

  const scoped = await tool.run(context, { query: `lantern ${suffix}`, channelId: openRoom.id }) as {
    hits: { card: { ref: { kind: string; id: string } } }[]
    coverage: { kind: string; state: string }[]
  }
  assert.deepEqual(scoped.hits.map((hit) => hit.card.ref.id), [visibleMsg.id])
  assert.deepEqual(scoped.coverage.map((entry) => entry.kind), ['message'])
})
