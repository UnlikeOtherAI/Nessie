import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import type { McpClientManager, McpConnectionId } from '@nessie/mcp-client'
import { AccountListResponseSchema, AppDetailRecordSchema } from '@nessie/schemas'

import { registerAppsConnectRoutes, type AppsConnectDeps } from '../src/routes/apps-connect.js'
import { registerAppRoutes } from '../src/routes/apps.js'
import { registerMcpRoutes } from '../src/routes/mcp.js'
import { createAccountsHarness } from './accounts-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('any catalogue app supports unlimited same-scope connections, labels and audience moves', async (t) => {
  const prisma = new PrismaClient()
  const secrets = new Map<string, string>()
  const secretStore = {
    put: async (bundle: { accessToken: string }) => {
      const ref = `secret_${randomUUID()}`
      secrets.set(ref, bundle.accessToken)
      return ref
    },
  }
  const secretResolver = { resolve: async (ref: string) => secrets.get(ref) ?? null }
  const managerFactory = (() =>
    ({
      open: async () => 'conn-1' as McpConnectionId,
      listTools: async () => [{ name: 'ping', description: 'Check connectivity', inputSchema: {} }],
      close: async () => undefined,
      closeAll: async () => undefined,
    }) as unknown as McpClientManager)

  const h = await createAccountsHarness(prisma, (app, deps) => {
    const extended = {
      ...deps,
      config: loadConfig({ argv: [], env: { NESSIE_API_PUBLIC_URL: 'https://nessie.example' } }),
      rateLimiter: { guard: async () => ({ allowed: true }) },
      oauthSecretStore: secretStore,
      secretResolver,
      managerFactory,
    }
    registerAppRoutes(app, deps)
    registerAppsConnectRoutes(app, extended as unknown as AppsConnectDeps)
    registerMcpRoutes(app, {
      ...deps,
      config: extended.config,
      rateLimiter: extended.rateLimiter,
      oauthSecretStore: secretStore,
      secretResolver,
      managerFactory,
    } as unknown as Parameters<typeof registerMcpRoutes>[1])
  })

  const catalogId = randomUUID()
  const slug = `ordinary-app-${catalogId}`
  t.after(async () => {
    await prisma.mcpCatalogEntry.deleteMany({ where: { id: catalogId } })
    await h.close()
    await prisma.$disconnect()
  })

  await prisma.mcpCatalogEntry.create({
    data: {
      id: catalogId,
      organizationId: h.ids.organizationId,
      createdBy: h.ids.users.owner,
      name: slug,
      slug,
      label: 'Ordinary API App',
      displayName: 'Ordinary API App',
      description: 'Non-whitelisted catalogue app',
      protocol: 'http',
      authMethod: 'api_key',
      authConfig: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' },
      defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
      moderationState: 'approved',
      visibility: 'public',
      status: 'published',
      trustLevel: 'verified',
    },
  })

  h.as('member')
  const connect = async (payload: Record<string, unknown>) => {
    const res = await h.app.inject({ method: 'POST', url: `/api/v1/integrations/apps/${slug}/connect`, payload })
    assert.equal(res.statusCode, 200, res.body)
    return res.json().data as { connectionId: string; status: string }
  }

  // Three connections in the exact same user scope: two unlabeled + one labeled on a non-allowlist app.
  const first = await connect({ scopeType: 'user' })
  const second = await connect({ scopeType: 'user' })
  const third = await connect({ scopeType: 'user', accountLabel: 'Sandbox' })
  assert.equal(new Set([first.connectionId, second.connectionId, third.connectionId]).size, 3)

  for (const id of [first.connectionId, second.connectionId, third.connectionId]) {
    const saveKey = await h.app.inject({
      method: 'POST',
      url: `/api/v1/integrations/mcp/instances/${id}/secret`,
      payload: { secret: `key-${id}`, shared: false },
    })
    assert.equal(saveKey.statusCode, 200, saveKey.body)

    const verify = await h.app.inject({
      method: 'POST',
      url: `/api/v1/integrations/app-connections/${id}/reconnect`,
      payload: { verify: true },
    })
    assert.equal(verify.statusCode, 200, verify.body)
    assert.deepEqual(verify.json().data, { status: 'connected', connectionId: id })
  }

  // Owner also belongs to the seeded team so team-scoped MCP & audience calls are entitled.
  await prisma.teamMember.create({ data: { teamId: h.ids.team, userId: h.ids.users.owner } })

  // Direct MCP instance route accepts accountLabel and allows multiple installs in the same team scope.
  h.as('owner')
  const teamDirect = await h.app.inject({
    method: 'POST',
    url: '/api/v1/integrations/mcp/instances',
    payload: {
      catalogEntryId: catalogId,
      scopeType: 'team',
      scopeId: h.ids.team,
      accountLabel: 'Direct MCP',
    },
  })
  assert.equal(teamDirect.statusCode, 201, teamDirect.body)
  const teamSecond = await h.app.inject({
    method: 'POST',
    url: '/api/v1/integrations/mcp/instances',
    payload: {
      catalogEntryId: catalogId,
      scopeType: 'team',
      scopeId: h.ids.team,
    },
  })
  assert.equal(teamSecond.statusCode, 201, teamSecond.body)

  // Before probing the direct team installs, the mixed state reports connecting across 5 accounts.
  h.as('member')
  const pendingDetailRes = await h.app.inject({ method: 'GET', url: `/api/v1/integrations/apps/${slug}` })
  assert.equal(pendingDetailRes.statusCode, 200, pendingDetailRes.body)
  const pendingDetail = AppDetailRecordSchema.parse(pendingDetailRes.json().data)
  assert.equal(pendingDetail.connectionCount, 5)
  assert.equal(pendingDetail.state, 'connecting')

  // Save shared secrets and verify both team installs so all 5 become active -> multiple_accounts.
  h.as('owner')
  for (const id of [(teamDirect.json().data as { id: string }).id, (teamSecond.json().data as { id: string }).id]) {
    const saveKey = await h.app.inject({
      method: 'POST',
      url: `/api/v1/integrations/mcp/instances/${id}/secret`,
      payload: { secret: `team-key-${id}`, shared: true },
    })
    assert.equal(saveKey.statusCode, 200, saveKey.body)
    const verify = await h.app.inject({
      method: 'POST',
      url: `/api/v1/integrations/app-connections/${id}/reconnect`,
      payload: { verify: true },
    })
    assert.equal(verify.statusCode, 200, verify.body)
    assert.deepEqual(verify.json().data, { status: 'connected', connectionId: id })
  }

  // Detail endpoint reflects all 5 active accounts and disambiguates duplicate unlabeled user accounts.
  h.as('member')
  const detailRes = await h.app.inject({ method: 'GET', url: `/api/v1/integrations/apps/${slug}` })
  assert.equal(detailRes.statusCode, 200, detailRes.body)
  const detail = AppDetailRecordSchema.parse(detailRes.json().data)
  assert.equal(detail.connectionCount, 5)
  assert.equal(detail.state, 'multiple_accounts')
  const byId = new Map(detail.connections.map((c) => [c.id, c]))
  assert.equal(byId.get(first.connectionId)?.displayName, 'Just me (1)')
  assert.equal(byId.get(second.connectionId)?.displayName, 'Just me (2)')
  assert.equal(byId.get(third.connectionId)?.accountLabel, 'Sandbox')
  assert.equal(byId.get(third.connectionId)?.displayName, 'Sandbox · Just me')
  assert.equal(byId.get((teamDirect.json().data as { id: string }).id)?.displayName, 'Direct MCP · This team')

  // Connected accounts surface shows labels and ordinal disambiguation for duplicate personal apps.
  const accountsRes = await h.app.inject({ method: 'GET', url: '/api/v1/identity/accounts' })
  assert.equal(accountsRes.statusCode, 200, accountsRes.body)
  const accounts = AccountListResponseSchema.parse(accountsRes.json().data).accounts
  assert.equal(accounts.find((a) => a.id === `app:${first.connectionId}`)?.detail, 'Just you (1)')
  assert.equal(accounts.find((a) => a.id === `app:${second.connectionId}`)?.detail, 'Just you (2)')
  assert.equal(accounts.find((a) => a.id === `app:${third.connectionId}`)?.detail, 'Sandbox · Just you')

  // Editing label on a user connection and moving a personal account into a team with existing accounts works.
  h.as('member')
  const relabel = await h.app.inject({
    method: 'PUT',
    url: `/api/v1/integrations/app-connections/${second.connectionId}/audience`,
    payload: { scopeType: 'user', accountLabel: 'Personal Two' },
  })
  assert.equal(relabel.statusCode, 200, relabel.body)

  // Make member an owner temporarily? Instead move teamSecond's teammate or have owner create+move their own row.
  h.as('owner')
  const ownerPersonal = await h.app.inject({
    method: 'POST',
    url: `/api/v1/integrations/apps/${slug}/connect`,
    payload: { scopeType: 'user', accountLabel: 'Temp' },
  })
  assert.equal(ownerPersonal.statusCode, 200, ownerPersonal.body)
  const ownerConnId = (ownerPersonal.json().data as { connectionId: string }).connectionId
  const moveIntoTeam = await h.app.inject({
    method: 'PUT',
    url: `/api/v1/integrations/app-connections/${ownerConnId}/audience`,
    payload: { scopeType: 'team', accountLabel: 'Direct MCP' },
  })
  assert.equal(moveIntoTeam.statusCode, 200, moveIntoTeam.body)
  assert.equal(
    await prisma.mcpServerInstance.count({
      where: { catalogEntryId: catalogId, scopeType: 'team', scopeId: h.ids.team, accountLabel: 'Direct MCP' },
    }),
    2,
  )
})
