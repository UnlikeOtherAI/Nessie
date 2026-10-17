import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { registerPersonalAssistantRoutes } from '../src/routes/personal-assistant.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * `loadPersonalAssistantState` hand-assembles its agent object instead of going
 * through `toAgentRecord`, so it drifts from `AgentRecordSchema` silently — the
 * compiler cannot see the gap, because the literal is only checked against the
 * schema at runtime, by `.parse`.
 *
 * That drift reached production on 2026-08-31: the agent-todos work added a
 * required `todosEnabled` to `AgentRecordSchema` and updated `toAgentRecord`,
 * but not this producer, so every `GET /api/personal-assistant` answered
 * `500 ZodError: agent.todosEnabled — expected boolean, received undefined`
 * and the assistant would not open at all.
 *
 * The assertion is therefore the *parse itself*, against a real bootstrapped
 * PA. Any future required field added to the record fails here rather than in
 * front of a person.
 */
dbTest('the personal-assistant state parses its own contract, every required field included', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()

  try {
    await prisma.organization.create({ data: { id: organizationId, name: `pa-contract ${organizationId}` } })
    await prisma.user.create({
      data: { displayName: 'Ada', email: `ada-${userId}@pa-contract.test`, id: userId },
    })
    await prisma.organizationMember.create({
      data: { organizationId, role: 'owner', userId },
    })
    const project = await prisma.project.create({
      data: { name: 'Default Project', organizationId },
    })
    const team = await prisma.team.create({
      data: { name: 'Default Team', projectId: project.id },
    })

    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await ensurePersonalAssistantBootstrap(prisma, {
      organizationId,
      teamId: team.id,
      userId,
    })

    const helpers = createRequestHelpers(prisma)
    const actor: AuthorizedActionContext & { actor: AuthorizedActionContext['actor'] & { actorType: 'user' } } = {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, projectId: project.id, teamId: team.id },
    }
    const state = await helpers.loadPersonalAssistantState(actor)

    // A null state would mean the bootstrap did not take, and would let the
    // contract go unchecked — the precondition is stated, not assumed.
    assert.ok(state, 'the bootstrapped assistant must load')
    assert.ok(state.agent, 'the assistant must carry its agent')
    assert.equal(typeof state.agent.todosEnabled, 'boolean')

    // The same hand-assembly dropped `systemPrompt` outright: optional on the
    // schema, so `.parse` accepted the omission and nothing failed. It cost the
    // assistant its standing instructions on every voice call, which reads them
    // off this record — the typed run loads the agent row directly and was
    // unaffected, which is exactly why the gap stayed invisible.
    await prisma.agent.update({
      data: { systemPrompt: 'Prefer metric units.', speakingStyle: 'Warm and brief.', voiceName: 'Kore',
        status: 'executing', toolPolicy: { web_search: true } },
      where: { id: state.agent.id },
    })
    const reloaded = await helpers.loadPersonalAssistantState(actor)
    assert.equal(reloaded?.agent?.systemPrompt, 'Prefer metric units.')
    assert.equal(reloaded?.agent?.speakingStyle, 'Warm and brief.')
    assert.equal(reloaded?.agent?.voiceName, 'Kore')
    assert.equal(reloaded?.configSummary?.systemPromptPreview, 'Prefer metric units.')
    const fields = ['status', 'lastActivityAt', 'updatedAt', 'currentRunId', 'currentToolName', 'currentToolStartedAt']
    assert.ok(reloaded?.agent)
    for (const field of fields) assert.ok(!(field in reloaded.agent), field)

    // The JSON-only cold/bootstrap control has an existing avatar reference;
    // it neither generates nor claims to serve image bytes.
    const avatar = await prisma.attachment.create({ data: { organizationId, uploaderId: userId,
      kind: 'image', mime: 'image/png', filename: 'pa-contract.png', sizeBytes: 0,
      storageKey: `pa-contract/${userId}/not-read-in-this-json-test` } })
    await prisma.agent.update({ where: { id: state.agent.id }, data: { avatarAttachmentId: avatar.id } })
    const app = Fastify()
    registerPersonalAssistantRoutes(app, { ...helpers, prisma,
      config: loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } }), ledgerIdentity: null, sharedModelClient: null,
      fileService: { store: async () => { throw new Error('Existing avatar must not be generated') },
        delete: async () => { throw new Error('This JSON read must not delete files') } },
      requireActorContext: () => actor,
      requireUserActor: (context): context is typeof actor => context.actor.actorType === 'user' })
    try {
      for (const method of ['GET', 'POST'] as const) {
        const response = await app.inject({ method,
          url: method === 'GET' ? '/api/personal-assistant' : '/api/personal-assistant/bootstrap' })
        assert.equal(response.statusCode, 200, response.body)
        const data = response.json().data
        assert.ok(!('configSummary' in data))
        assert.equal(data.agent.id, state.agent.id)
        for (const field of [...fields, 'systemPrompt', 'toolPolicy', 'speakingStyle', 'voiceName']) {
          assert.ok(!(field in data.agent), `${method}: ${field}`)
        }
        assert.ok(!response.body.includes('systemPromptPreview') && !response.body.includes('toolIds'))
        assert.equal(data.channel.id, state.channel?.id)
        assert.equal(data.thread.id, state.thread?.id)
      }
      const audit = await prisma.auditLog.findFirst({ where: { organizationId,
        requestId: actor.actionContext.requestId, action: 'personal_assistant.bootstrap',
        resourceId: state.agent.id } })
      assert.equal(audit?.actorId, userId)
      assert.equal(audit?.outcome, 'success', 'the real bootstrap must also persist its scoped audit receipt')
    } finally { await app.close() }
    const voice = await helpers.loadPersonalAssistantState(actor)
    assert.equal(voice?.agent?.systemPrompt, 'Prefer metric units.', 'HTTP redaction cannot truncate the internal voice read')
    assert.equal(voice?.agent?.speakingStyle, 'Warm and brief.')
  } finally {
    await prisma.attachment.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: userId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
