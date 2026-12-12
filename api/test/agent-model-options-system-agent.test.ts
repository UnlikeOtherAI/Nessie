import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { ModelConfigSchema } from '@nessie/config'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { isAgentAccessibleToActor } from '@nessie/team-admin'

import { registerAgentRoutes } from '../src/routes/agents.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const ledgerResponse = () => new Response(JSON.stringify({
  data: [{
    id: 'gpt-5-mini',
    kind: 'service',
    service: { id: 'ledger-openai', name: 'OpenAI' },
    endpoints: ['chat/completions'],
  }],
}), { status: 200 })

/**
 * The Personal Assistant is a system-managed agent, and the access predicate the
 * models route asks about an `agentId` refuses every system-managed agent to an
 * organisation owner and to a member alike. The stubbed route test answers
 * `true` for it, so the real answer was never exercised: a person opening the
 * Personal Assistant's Settings read "AI models could not be loaded" while the
 * assistant itself kept answering.
 */
dbTest('the Personal Assistant\'s Settings can read the model list, for an owner and a member', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerUserId = randomUUID()
  const memberUserId = randomUUID()
  const originalFetch = globalThis.fetch
  const originalLedgerPublicUrl = process.env.LEDGER_PUBLIC_URL
  globalThis.fetch = (async () => ledgerResponse()) as typeof fetch
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'
  const app = Fastify({ logger: false })

  try {
    await prisma.organization.create({
      data: { id: organizationId, name: `pa-models-${organizationId}` },
    })
    await prisma.user.createMany({
      data: [
        { id: ownerUserId, email: `${ownerUserId}@test.local`, displayName: 'Owner' },
        { id: memberUserId, email: `${memberUserId}@test.local`, displayName: 'Member' },
      ],
    })
    await prisma.organizationMember.createMany({
      data: [
        { organizationId, role: 'owner', userId: ownerUserId },
        { organizationId, role: 'member', userId: memberUserId },
      ],
    })
    const project = await prisma.project.create({
      data: { name: `PA models ${organizationId}`, organizationId },
    })
    const team = await prisma.team.create({
      data: { name: `PA models ${organizationId}`, projectId: project.id },
    })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const assistant = await ensurePersonalAssistantBootstrap(prisma, {
      organizationId,
      teamId: team.id,
      userId: ownerUserId,
    })
    // An ordinary agent that is somebody's own keeps the ownership check.
    const privateAgent = await prisma.agent.create({
      data: {
        name: 'Owner private',
        organizationId,
        ownerUserId,
        projectId: project.id,
        role: 'assistant',
        teamId: team.id,
        visibility: 'private',

      },
    })

    let caller = { role: 'owner', userId: ownerUserId }
    registerAgentRoutes(app, {
      config: { model: ModelConfigSchema.parse({
        provider: 'openai', apiKey: 'lk_test', baseUrl: 'https://ledger.example/v1/openai',
      }) },
      isAgentAccessibleToActor: (context: never, agentId: string) =>
        isAgentAccessibleToActor(prisma, context, agentId),
      ledgerIdentity: null,
      prisma,
      requireActorContext: () => ({
        actionContext: { requestId: `pa-models-${caller.userId}` },
        actor: { actorId: caller.userId, actorType: 'user', roles: [caller.role] },
        tenant: { organizationId, teamId: team.id },
      }) as never,
      requireUserActor: () => true,
    } as never)

    for (const next of [
      { role: 'owner', userId: ownerUserId },
      { role: 'member', userId: memberUserId },
    ]) {
      caller = next
      const detail = await app.inject({
        method: 'GET',
        url: `/api/v1/agents/${assistant.agentId}`,
      })
      assert.equal(detail.statusCode, 200, `${next.role} detail: ${detail.body}`)
      assert.equal(detail.json().data.id, assistant.agentId)
      const voiceChoice = await app.inject({
        method: 'GET',
        url: `/api/v1/agents/${assistant.agentId}/telephone-voice`,
      })
      assert.equal(voiceChoice.statusCode, 200, `${next.role} telephone voice: ${voiceChoice.body}`)

      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/agents/models?agentId=${assistant.agentId}`,
      })
      assert.equal(response.statusCode, 200, `${next.role}: ${response.body}`)
      // A person's own models only; the organisation's are tiers (GET /api/v1/inference/tiers).
      assert.deepEqual(response.json().data, [], next.role)

      // Another person's private agent is still not disclosed to a member, and
      // is still the owner's own to read.
      const privateRead = await app.inject({
        method: 'GET',
        url: `/api/v1/agents/models?agentId=${privateAgent.id}`,
      })
      assert.equal(privateRead.statusCode, next.role === 'owner' ? 200 : 404, `${next.role} private`)
      if (next.role === 'member') {
        assert.equal(privateRead.json().error.code, 'AGENT_NOT_FOUND')
      }
      const privateDetail = await app.inject({ method: 'GET', url: `/api/v1/agents/${privateAgent.id}` })
      assert.equal(privateDetail.statusCode, next.role === 'owner' ? 200 : 404)
    }
  } finally {
    await app.close()
    globalThis.fetch = originalFetch
    if (originalLedgerPublicUrl === undefined) delete process.env.LEDGER_PUBLIC_URL
    else process.env.LEDGER_PUBLIC_URL = originalLedgerPublicUrl
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerUserId, memberUserId] } } })
    await prisma.$disconnect()
  }
})
