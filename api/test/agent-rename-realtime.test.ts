import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { WsScope } from '@nessie/schemas'
import { registerAgentConfigurationRoutes } from '../src/routes/agent-configuration-routes.js'
import { orgId, teamId, stewardUserId, actorInTeam, withDb,
  createPersonOwnedAgent } from './agent-edit-authority.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('saving a changed display name broadcasts its id after commit to its team; no-op saves stay quiet', () =>
  withDb(async (prisma) => {
    const agent = await createPersonOwnedAgent(prisma)
    const events: { scopes: WsScope[]; event: unknown }[] = []
    const app = Fastify()
    registerAgentConfigurationRoutes(app, {
      prisma,
      config: { model: {} },
      requireActorContext: () => actorInTeam(stewardUserId, teamId),
      isAgentAccessibleToActor: async () => true,
      realtimeHub: { publishWs: async (scopes: WsScope[], event: unknown) => {
        assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })).name, 'The Sales Guy')
        events.push({ scopes, event })
      } },
    } as unknown as Parameters<typeof registerAgentConfigurationRoutes>[1],
    {} as Parameters<typeof registerAgentConfigurationRoutes>[2])
    try {
      const save = () => app.inject({ method: 'PUT', url: `/api/agents/${agent.id}`, payload: { name: 'The Sales Guy' } })
      const renamed = await save()
      assert.equal(renamed.statusCode, 200, renamed.body)
      assert.equal(renamed.json().data.name, 'The Sales Guy')
      assert.deepEqual(events, [{
        event: { event: 'agent.updated', data: { agentId: agent.id } },
        scopes: [{ kind: 'team', organizationId: orgId, teamId }, { kind: 'agent', agentId: agent.id }],
      }])
      assert.equal((await save()).statusCode, 200)
      assert.equal(events.length, 1)
    } finally { await app.close() }
  }))
