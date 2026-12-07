import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

import { sitePageTools } from '../src/mcp/tools/site-pages.js'
import { createSitePagesRuntime, sitePageExpression } from '../src/mcp/site-pages-runtime.js'
import { SITE_PAGE_MCP_PROTOCOL, WEB_PAGE_TOOL_DESCRIPTORS } from '@nessie/site-agent-browser/page-tools'

const target = { origin: 'https://site.example', installationId: 'site', tool: 'page_fill' as const,
  arguments: { fields: [{ ref: 'field', value: '` ${process.env.SECRET} </script>' }] } }

test('fixed page dispatch preserves arguments as data and refuses foreign origins or installations', async () => {
  const calls: unknown[] = []
  const environment = { location: { origin: target.origin }, window: { NessieSiteAgent: { mcp: {
    describe: () => ({ protocol: SITE_PAGE_MCP_PROTOCOL, installationId: target.installationId,
      origin: target.origin, tools: WEB_PAGE_TOOL_DESCRIPTORS }),
    call: async (name: string, args: unknown) => { calls.push({ name, args }); return { status: 'completed' } },
  } } } }
  const execute = async () => JSON.parse(JSON.stringify(await runInNewContext(sitePageExpression(target), environment)))
  assert.deepEqual(await execute(), { status: 'completed' })
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ name: target.tool, args: target.arguments }])
  const specialArguments = JSON.parse('{"__proto__":{"ref":"inherited"}}') as Record<string, unknown>
  await runInNewContext(sitePageExpression({ ...target, arguments: specialArguments }), environment)
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { name: target.tool, args: specialArguments },
    'prototype-named JSON properties stay ordinary data at the browser boundary')
  environment.location.origin = 'https://foreign.example'
  assert.deepEqual(await execute(), { error: 'SITE_ORIGIN_MISMATCH' })
  environment.location.origin = target.origin
  environment.window.NessieSiteAgent.mcp.describe = () => ({ protocol: SITE_PAGE_MCP_PROTOCOL,
    installationId: 'different', origin: target.origin, tools: WEB_PAGE_TOOL_DESCRIPTORS })
  assert.deepEqual(await execute(), { error: 'SITE_TOOLS_UNAVAILABLE' })
  assert.equal(calls.length, 2)
})

test('MCP mirrors all native page tools, declares external effects, and requires its own scope', async () => {
  const tools = sitePageTools()
  for (const descriptor of WEB_PAGE_TOOL_DESCRIPTORS) {
    const tool = tools.find((entry) => entry.name === `nessie_site_${descriptor.name}`)
    assert.ok(tool)
    assert.equal(tool.openWorld, true)
    assert.equal(tool.effect === 'read', descriptor.name === 'page_inspect')
    await assert.rejects(() => tool.run({ scopes: ['boards_write', 'clients_send'] } as never, {}),
      /website_tools/)
  }
  assert.ok(!tools.some((tool) => tool.name.includes('screenshot')))
})

test('session discovery scans past newer inaccessible sessions and gives the owner a recovery route', async () => {
  const startedAt = new Date()
  const rows = Array.from({ length: 57 }, (_, index) => ({
    id: String(57 - index).padStart(2, '0'), startedAt,
  }))
  const expiresAt = new Date(Date.now() + 60_000)
  let visible = true
  const runtime = createSitePagesRuntime({ prisma: { cloudBrowserSession: {
    findMany: async (query: {
      take: number
      where: { OR?: [{ startedAt: { lt: Date } }, { startedAt: Date; id: { lt: string } }] }
    }) => rows.filter((row) => !query.where.OR
      || row.startedAt < query.where.OR[0].startedAt.lt
      || (+row.startedAt === +query.where.OR[1].startedAt && row.id < query.where.OR[1].id.lt))
      .slice(0, query.take),
  } } } as never, {
    session: async (_database, { sessionId }) => visible && ['01', '02'].includes(sessionId)
      ? { id: sessionId, canControl: true, status: 'active', expiresAt, agentId: null,
          controlLeaseActive: sessionId === '02' } as never
      : null,
    grant: async () => true,
  })
  const context = { actorContext: { tenant: { organizationId: 'org', teamId: 'team' } } } as never
  assert.deepEqual(await runtime.sessions(context), {
    sessions: [{ browserSessionId: '01', agentId: null, expiresAt: expiresAt.toISOString() }],
  })
  visible = false
  const empty = await runtime.sessions(context)
  assert.ok('sessions' in empty && 'message' in empty)
  assert.deepEqual(empty.sessions, [])
  assert.match(empty.message, /select the same team.*chat with themselves.*Open browser/)
  assert.match(empty.message, /Open browser.*registered website.*Hand back.*nessie_site_session_list/)
  assert.doesNotMatch(empty.message, /browser_open|Done/)
})

test('revocation or human control while waiting for the browser lock prevents dispatch', async () => {
  const unselected = createSitePagesRuntime({ prisma: {} } as never)
  const noTeam = { actorContext: { tenant: { organizationId: 'org' } } } as never
  assert.deepEqual(await unselected.sessions(noTeam), {
    error: 'TEAM_REQUIRED', message: 'Select a team for website tools.',
  })
  assert.deepEqual(await unselected.call(noTeam, {
    installationId: 'site', browserSessionId: 'browser',
  }, 'page_inspect', {}), { error: 'TEAM_REQUIRED', message: 'Select a team for website tools.' })
  for (const reason of ['grant', 'control', 'installation'] as const) {
    let locked = false
    let dispatches = 0
    const database = { siteAgentInstallation: { findFirst: async () => locked && reason === 'installation'
      ? null : { publicId: 'site', frontendOrigin: target.origin, agentId: 'agent' } } }
    const deps = { prisma: database, encryptionKeyRing: 'test', isAgentAccessibleToActor: async () => true }
    const cdp = { closed: new Promise<void>(() => {}), call: async () => { dispatches++; return {} } }
    const runtime = createSitePagesRuntime(deps as never, {
      session: async () => ({ id: 'browser', canControl: true, status: 'active',
        expiresAt: new Date(Date.now() + 60_000), agentId: 'agent',
        controlLeaseActive: locked && reason === 'control' }) as never,
      grant: async () => !(locked && reason === 'grant'),
      live: (async (_database: unknown, _input: unknown,
        drive: (client: typeof cdp) => Promise<unknown>) => drive(cdp)) as never,
      lock: (async (_database: unknown, _input: unknown, drive: (tx: typeof database) => Promise<unknown>) => {
        locked = true; return drive(database)
      }) as never,
      attach: async () => 'owned-tab',
    })
    const result = await runtime.call({ actorContext: { tenant: { organizationId: 'org', teamId: 'team' } } } as never,
      { installationId: 'site', browserSessionId: 'browser' }, 'page_click', { ref: 'observed' })
    assert.ok(result && typeof result === 'object' && 'error' in result)
    assert.equal(result.error, 'SITE_BROWSER_UNAVAILABLE', reason)
    assert.equal(dispatches, 0, reason)
  }
})
