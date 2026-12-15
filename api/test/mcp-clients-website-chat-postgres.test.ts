import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { AgentAccessScope } from '@prisma/client'
import Fastify from 'fastify'

import { clientsWebsiteChatTools } from '../src/mcp/tools/clients-website-chat.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { decideAgentAuthorization } from '../src/services/mcp-agent/authorization-decision.js'
import {
  loadPendingAuthorization, redeemDeviceAuthorization, startDeviceAuthorization,
} from '../src/services/mcp-agent/device-authorization.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import { websiteChatApp, websiteChatDeps, withWebsiteChatFixture } from './website-chat-admin-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('paired credentials manage website chat over HTTP with the same limits as its channel page', async () => {
  await withWebsiteChatFixture(async fixture => {
    const { prisma, organizationId, teamId, projectId, adminId, memberId, otherTeamId, otherProjectId } = fixture
    const requestIds: string[] = []
    const pair = async (
      userId: string,
      scopes: AgentAccessScope[],
      selectedTeam = teamId,
      selectedProject = projectId,
    ) => {
      await prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: selectedProject, userId } },
        create: { projectId: selectedProject, userId },
        update: {},
      })
      const started = await startDeviceAuthorization(prisma, { clientName: `Website chat ${randomUUID()}`, scopes })
      const pending = await loadPendingAuthorization(prisma, started.userCode)
      assert.ok(pending)
      requestIds.push(pending.id)
      const decision = await decideAgentAuthorization(prisma, {
        approve: true, approvedScopes: scopes, grant: 'device_code', organizationId,
        projectId: selectedProject, requestId: pending.id, teamId: selectedTeam, userId,
      })
      assert.equal(decision.kind, 'decided')
      const issued = await redeemDeviceAuthorization(prisma, { deviceCode: started.deviceCode })
      assert.ok(issued.kind === 'issued', issued.kind)
      return issued.credential.token
    }

    const app = Fastify()
    const admin = websiteChatApp(fixture, adminId)
    const deps = websiteChatDeps(fixture, adminId)
    const config = { ...deps.config, api: { ...deps.config.api, mcpAliasOrigins: [] } }
    try {
      registerGlobalAuthHook(app, {
        authenticateRequest: async () => false, config, prisma, rateLimiter: new RateLimiter(prisma),
      })
      registerMcpEndpointRoutes(app, { ...deps, config })
      const origin = await app.listen({ host: '127.0.0.1', port: 0 })
      const call = async (token: string, tool: string, args: Record<string, unknown>) => {
        const response = await fetch(`${origin}/mcp`, {
          method: 'POST',
          headers: {
            accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
            'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18',
          },
          body: JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'tools/call',
            params: { name: `nessie_clients_website_chat_${tool}`, arguments: args },
          }),
          signal: AbortSignal.timeout(15_000),
        })
        const body = await response.text()
        assert.equal(response.status, 200, body)
        const message = body.split('\n').find(line => line.startsWith('data: '))
        assert.ok(message, body)
        const result = JSON.parse(message.slice(6)).result
        return { isError: result.isError, payload: JSON.parse(result.content[0].text) }
      }

      const manager = await pair(adminId, ['clients_read', 'clients_write'])
      const member = await pair(memberId, ['clients_read', 'clients_write'])
      const elsewhere = await pair(adminId, ['clients_read', 'clients_write'], otherTeamId, otherProjectId)
      const readOnly = await pair(adminId, ['clients_read'])
      const writeOnly = await pair(adminId, ['clients_write'])
      // Anyone in the team adds a website chat and manages the one they made.
      const own = await call(member, 'create', { label: 'Website' })
      assert.equal(own.isError, false, JSON.stringify(own.payload))
      const ownRead = await call(member, 'get', { endpointId: own.payload.endpointId })
      assert.equal(ownRead.isError, false, JSON.stringify(ownRead.payload))
      assert.equal((await call(readOnly, 'create', { label: 'Website' })).payload.scope, 'clients_write')

      const created = await call(manager, 'create', { label: 'Help centre', domain: 'shop.example.test' })
      assert.equal(created.isError, false, JSON.stringify(created.payload))
      const target = { endpointId: created.payload.endpointId as string }
      const readPage = async () => {
        const response = await admin.inject({ method: 'GET', url: `/api/v1/comms/website-chat/${target.endpointId}` })
        assert.equal(response.statusCode, 200, response.body)
        return response.json().data
      }
      const read = await call(manager, 'get', target)
      assert.equal(read.isError, false, JSON.stringify(read.payload))
      const { snippet, ...widget } = read.payload
      assert.deepEqual(widget, await readPage())
      assert.match(widget.key, /^wc_[A-Za-z0-9_-]{24}$/)
      assert.equal(snippet, `<script src="https://api.example.test/api/widget/v1/chat.js" data-key="${widget.key}" async></script>`)
      // Another person's website chat stays closed to a member until its manager adds them as one.
      assert.equal((await call(member, 'get', target)).payload.code, 'NOT_FOUND')
      await prisma.commsEndpointGrant.create({
        data: { endpointId: target.endpointId, userId: memberId, role: 'manager', grantedByUserId: adminId },
      })
      const granted = await call(member, 'get', target)
      assert.equal(granted.isError, false, JSON.stringify(granted.payload))

      const folders = { ...target, mode: 'folders' }
      const rotateKey = { ...target, action: 'key_rotate' }
      const enableSupport = { ...target, action: 'support_enable' }
      const removeChat = { ...target, action: 'remove', remove: true }
      for (const [tool, args, scope] of [
        ['get', target, 'clients_read'],
        ['get', folders, 'clients_read'],
        ['update', { ...target, patch: { revision: widget.revision } }, 'clients_write'],
        ['action', rotateKey, 'clients_write'],
        ['action', enableSupport, 'clients_write'],
        ['action', removeChat, 'clients_write'],
      ] as const) {
        const outsideTeam = await call(elsewhere, tool, args)
        assert.equal(outsideTeam.isError, true, tool)
        assert.equal(outsideTeam.payload.code, 'NOT_FOUND', tool)
        const missingScope = await call(scope === 'clients_read' ? writeOnly : readOnly, tool, args)
        assert.equal(missingScope.isError, true, tool)
        assert.equal(missingScope.payload.scope, scope, tool)
      }

      const folder = (name: string, ownerProject: string) => prisma.knowledgeSpace.create({ data: {
        name, organizationId, projectId: ownerProject, visibility: 'organization', createdBy: adminId,
      } })
      const help = await folder('Help', projectId)
      const foreign = await folder('Foreign', otherProjectId)
      const candidates = await call(manager, 'get', folders)
      assert.deepEqual(candidates.payload.spaces, [{ spaceId: help.id, name: 'Help', visibility: 'organization' }])
      const wrongFolder = await call(manager, 'update', {
        ...target, patch: { revision: widget.revision, answerSources: [{ spaceId: foreign.id }] },
      })
      assert.equal(wrongFolder.payload.code, 'FOLDER_NOT_AVAILABLE')

      const patch = {
        revision: widget.revision, answerSources: [{ spaceId: help.id }],
        appearance: { accent: '#334455', welcome: 'Welcome to our help centre' },
        intake: { email: 'required' }, limits: { allowedDomains: ['shop.example.test', 'localhost'], autoRepliesPerDay: 25 },
      }
      const updated = await call(manager, 'update', { ...target, patch })
      assert.equal(updated.isError, false, JSON.stringify(updated.payload))
      const stale = await call(manager, 'update', { ...target, patch })
      assert.equal(stale.payload.code, 'REVISION_STALE')
      assert.deepEqual(stale.payload.details.widget, updated.payload)
      assert.deepEqual(updated.payload, await readPage())
      assert.deepEqual(updated.payload.answerSources, [{ spaceId: help.id, name: 'Help' }])
      assert.equal(updated.payload.appearance.accent, patch.appearance.accent)
      assert.equal(updated.payload.appearance.welcome, patch.appearance.welcome)
      assert.equal(updated.payload.intake.email, patch.intake.email)
      assert.equal(updated.payload.limits.autoRepliesPerDay, patch.limits.autoRepliesPerDay)
      assert.deepEqual(updated.payload.limits.allowedDomains, patch.limits.allowedDomains)

      const support = await call(manager, 'action', enableSupport)
      assert.equal(support.isError, false, JSON.stringify(support.payload))
      assert.equal(support.payload.mode, 'auto')
      assert.equal((await readPage()).supportAgent.agentId, support.payload.agentId)
      assert.deepEqual((await call(manager, 'action', enableSupport)).payload, support.payload)

      const rotated = await call(manager, 'action', rotateKey)
      assert.equal(rotated.isError, false, JSON.stringify(rotated.payload))
      assert.notEqual(rotated.payload.key, widget.key)
      assert.ok(rotated.payload.snippet.includes(`data-key="${rotated.payload.key}"`))
      assert.equal((await readPage()).key, rotated.payload.key)

      const hidden = await call(manager, 'update', {
        ...target, patch: { revision: rotated.payload.revision, limits: { hiddenOnWebsites: true } },
      })
      assert.equal(hidden.isError, false, JSON.stringify(hidden.payload))
      assert.equal((await readPage()).limits.hiddenOnWebsites, true)
      const removed = await call(manager, 'action', removeChat)
      assert.deepEqual(removed.payload, { removed: true })
      const afterRemoval = await call(manager, 'action', rotateKey)
      assert.equal(afterRemoval.payload.code, 'CHANNEL_REMOVED')
      await prisma.commsEndpointGrant.deleteMany({ where: { endpointId: target.endpointId, userId: adminId } })
      assert.equal((await call(manager, 'get', target)).payload.code, 'NOT_FOUND')
    } finally {
      await app.close()
      await admin.close()
      await prisma.agentAuthorizationRequest.deleteMany({ where: { id: { in: requestIds } } })
      await prisma.agentAccessCredential.deleteMany({ where: { organizationId } })
    }
  })
})

dbTest('website chat basic tools work without Documents or Support storage', async () => {
  await withWebsiteChatFixture(async ({ prisma, organizationId, teamId, memberId }) => {
    const context = {
      prisma, actorContext: AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: memberId, roles: ['member'] },
        tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() },
      }),
      scopes: ['clients_read', 'clients_write'], publicOrigin: 'https://api.example.test',
    } as McpToolContext
    const tools = clientsWebsiteChatTools()
    const call = async (name: string, input: Record<string, unknown>) =>
      tools.find(tool => tool.name === `nessie_clients_website_chat_${name}`)!.run(context, input)
    const created = await call('create', { label: 'Standalone chat' }) as { endpointId: string }
    assert.ok(created.endpointId)
    const target = { endpointId: created.endpointId }
    const widget = await call('get', target) as { revision: number; snippet: string }
    assert.match(widget.snippet, /chat\.js/)
    const updated = await call('update', {
      ...target, patch: { revision: widget.revision, limits: { allowedDomains: ['shop.test'] } },
    }) as { limits: { allowedDomains: string[] }; revision: number }
    assert.deepEqual(updated.limits.allowedDomains, ['shop.test'])
    const rotateKey = { ...target, action: 'key_rotate' }
    const rotated = await call('action', rotateKey) as { snippet: string }
    assert.notEqual(rotated.snippet, widget.snippet)
    assert.equal((await call('get', { ...target, mode: 'folders' }) as { code: string }).code, 'FOLDER_NOT_AVAILABLE')
    assert.equal((await call('action', { ...target, action: 'support_enable' }) as { code: string }).code,
      'SUPPORT_UNAVAILABLE')
    assert.deepEqual(await call('action', { ...target, action: 'remove', remove: true }), { removed: true })
    assert.equal((await call('action', rotateKey) as { code: string }).code, 'CHANNEL_REMOVED')
  })
})
