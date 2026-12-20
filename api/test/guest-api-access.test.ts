import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { guestMayUseRoute } from '../src/lib/guest-api-access.js'
import { registerTeamSectionHook } from '../src/lib/team-section-hook.js'

test('a guest’s account, rooms, documents and agents’ answers are open; the team’s own running is not', () => {
  for (const url of ['/api/v1/messaging/channels', '/api/v1/messaging/threads/:threadId/messages',
    '/api/v1/messaging/calls', '/api/v1/messaging/direct-messages', '/api/v1/knowledge/spaces/:spaceId',
    '/api/v1/tables', '/api/v1/identity/auth/me', '/api/v1/agents/runs/:runId', '/api/v1/messaging/alerts',
    '/api/mcp/agent-access/credentials', '/api/teams']) {
    assert.equal(guestMayUseRoute(url), true, url)
  }
  for (const url of ['/api/v1/executors', '/api/apps', '/api/mcp/servers', '/api/v1/identity/team/members',
    '/api/secrets', '/api/something-added-later']) {
    assert.equal(guestMayUseRoute(url), false, url)
  }
  assert.equal(guestMayUseRoute('/api/teams', 'POST'), false, 'a guest does not add teams to the organisation')
  assert.equal(guestMayUseRoute('/api/team/avatar', 'PUT'), false)
})

/** The hook as requests meet it, for a person UnlikeOtherAI calls a guest of the team. */
const server = async (role: 'guest' | 'member') => {
  const app = Fastify()
  app.decorateRequest('actorContext', null)
  app.addHook('preHandler', async (request) => {
    request.actorContext = {
      actor: { actorType: 'user', actorId: 'person', roles: ['member'] },
      tenant: { organizationId: 'organization', teamId: 'team' },
      actionContext: { requestId: 'request', uoaIdentity: { teamId: 'uoa-team' }, uoaTeamRoles: { 'uoa-team': role } },
    } as never
  })
  registerTeamSectionHook(app, {
    teamSectionRule: { findMany: async () => [] },
    guestSetup: { count: async () => role === 'guest' ? 1 : 0 },
  } as unknown as PrismaClient)
  for (const url of ['/api/v1/messaging/channels', '/api/v1/tasks/search', '/api/v1/messaging/search',
    '/api/v1/agents/:agentId/conversation-summaries', '/api/v1/workflows/agents/:agentId/triggers',
    '/api/v1/finance/invoices', '/api/v1/comms/contacts', '/api/v1/workflows', '/api/v1/executors',
    '/api/secrets']) {
    app.get(url, async () => ({ data: 'answered' }))
  }
  await app.ready()
  return app
}

test('a guest has Channels, Documents, Projects and search; a member keeps everything they had', async t => {
  const guest = await server('guest')
  const member = await server('member')
  t.after(async () => { await Promise.all([guest.close(), member.close()]) })
  const status = async (app: typeof guest, url: string) => {
    const response = await app.inject(url)
    if (response.statusCode !== 200) assert.equal(response.json().error.code, 'TEAM_SECTION_DENIED', url)
    return response.statusCode
  }
  assert.equal(await status(guest, '/api/v1/agents/scout/conversation-summaries'), 200)
  assert.equal(await status(guest, '/api/v1/workflows/agents/scout/triggers'), 403, 'no personal session')
  for (const url of ['/api/v1/messaging/channels', '/api/v1/tasks/search', '/api/v1/messaging/search']) {
    assert.equal(await status(guest, url), 200, url)
  }
  for (const url of ['/api/v1/finance/invoices', '/api/v1/comms/contacts', '/api/v1/workflows', '/api/v1/executors',
    '/api/secrets']) {
    assert.equal(await status(guest, url), 403, url)
    assert.equal(await status(member, url), 200, url)
  }
})
