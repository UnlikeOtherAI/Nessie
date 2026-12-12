import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * `loadPersonalAssistantState` hand-assembles its agent object instead of going
 * through `toAgentRecord`, so it drifts from `AgentRecordSchema` silently — the
 * compiler cannot see the gap, because the literal is only checked against the
 * schema at runtime, by `.parse`.
 *
 * That drift reached production on 2026-08-31: the agent-todos work added a
 * required `todosEnabled` to `AgentRecordSchema` and updated `toAgentRecord`,
 * but not this producer, so every `GET /api/v1/messaging/personal-assistant` answered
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
    const state = await helpers.loadPersonalAssistantState({
      actionContext: {},
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, projectId: project.id, teamId: team.id },
    } as never)

    // A null state would mean the bootstrap did not take, and would let the
    // contract go unchecked — the precondition is stated, not assumed.
    assert.ok(state, 'the bootstrapped assistant must load')
    assert.ok(state.agent, 'the assistant must carry its agent')
    assert.equal(typeof state.agent.todosEnabled, 'boolean')
    // Optional on the schema too, and read by the conversation's Browser
    // doorway: without it nobody could watch or take over the assistant's
    // browser. The assistant holds the browser like every builtin it may use.
    assert.equal(state.agent.browserEnabled, true)

    // The same hand-assembly dropped `systemPrompt` outright: optional on the
    // schema, so `.parse` accepted the omission and nothing failed. It cost the
    // assistant its standing instructions on every voice call, which reads them
    // off this record — the typed run loads the agent row directly and was
    // unaffected, which is exactly why the gap stayed invisible.
    await prisma.agent.update({
      data: { systemPrompt: 'Prefer metric units.' },
      where: { id: state.agent.id },
    })
    const reloaded = await helpers.loadPersonalAssistantState({
      actionContext: {},
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, projectId: project.id, teamId: team.id },
    } as never)
    assert.equal(reloaded?.agent?.systemPrompt, 'Prefer metric units.')
  } finally {
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: userId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
