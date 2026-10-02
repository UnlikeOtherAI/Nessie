import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { AgentCardResponseError, respondToAgentCard } from '../src/services/agent-card-response.js'
import { findSignInCardsForSession } from '../src/services/browser-login-card-selection.js'

/**
 * An agent's sign-in card (plan step 6), against real rows: its Done resumes
 * the waiting run only once the person has signed in to the session the card
 * names — through their own browser — and closed that browser; the resume
 * happens once whichever door presses it; and the card is found only for its
 * own person and session.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `sign-in-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`,
      slug: `sign-in-${suffix.slice(0, 8)}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const agent = await prisma.agent.create({
    data: { name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const person = async (label: string) => {
    const user = await prisma.user.create({ data: { displayName: label, email: `${label}-${suffix}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: user.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    return user
  }
  const user = await person('asker')
  const colleague = await person('colleague')
  const message = await prisma.message.create({
    data: { agentId: agent.id, content: 'Sign in to Example', role: 'assistant', threadId: thread.id },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, status: 'waiting_input', threadId: thread.id, triggerMessageId: message.id },
  })
  await prisma.runCheckpoint.create({
    data: {
      agentId: agent.id, note: 'wait', organizationId: organization.id, reason: 'waiting_input',
      runId: run.id, threadId: thread.id,
    },
  })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`, createdByUserId: user.id,
      organizationId: organization.id, projectId: 'test', scope: 'organization',
    },
  })
  const store = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-${suffix}`, connectionId: connection.id, kind: 'team',
      organizationId: organization.id, teamId: team.id,
    },
  })
  const actorContext = {
    actionContext: { requestId: `sign-in-${suffix}` },
    actor: { actorId: user.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
  } as const
  // As `browser_login_request` posts it: the team session, the asker alone.
  await prisma.agentCard.create({
    data: {
      agentId: agent.id,
      browserLogin: { agentBrowserId: store.id, mode: 'session', service: 'Example', session: 'team' },
      channelId: channel.id,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      messageId: message.id,
      organizationId: organization.id,
      respondentUserIds: [user.id],
      resumeState: { actorContext, interactive: true, messageId: message.id },
      runId: run.id,
      spec: {
        schemaVersion: 1,
        title: 'Sign in to Example',
        blocks: [{ type: 'text', markdown: 'Open the team browser, sign in, then press Done.' }],
        actions: [{ key: 'done', label: 'Done', style: 'primary', submits: true }],
      },
      status: 'open',
      threadId: thread.id,
      waitRunId: run.id,
    },
  })
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}`.catch(() => undefined)
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, colleague.id] } } })
    await prisma.$disconnect()
  })
  const find = (userId: string, agentBrowserId = store.id) => findSignInCardsForSession(prisma, {
    agentBrowserId, organizationId: organization.id, teamId: team.id, userId,
  })
  /** The person's own browser on the team session, open from their conversation with themselves. */
  const directSession = () => prisma.cloudBrowserSession.create({
    data: {
      sessionKind: 'team', agentBrowserId: store.id, agentId: null, runId: null,
      browserbaseSessionId: `bb-${randomUUID()}`, connectionId: connection.id,
      expiresAt: new Date(Date.now() + 60_000), organizationId: organization.id,
      requestedByUserId: user.id, status: 'active', threadId: thread.id,
    },
  })
  return {
    actorContext,
    colleague,
    deps: {
      ...createRequestHelpers(prisma),
      authSecret: 'test',
      dashboardCredentials: {},
      mcpSecretStore: {},
      messageMemoryCaptureConfig: null,
      prisma,
      realtimeHub: { publishWs: async () => undefined },
    },
    directSession,
    find,
    prisma,
    run,
    store,
    user,
  }
}

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof AgentCardResponseError, String(error))
    return error.code
  }
  assert.fail('the press was expected to be refused')
}

runDatabaseTest('Done waits for the sign-in and a closed browser, then resumes the run once', async (t) => {
  const s = await seed(t)
  const press = async () => {
    const [card] = await s.find(s.user.id)
    assert.ok(card, 'the asker’s open card')
    return respondToAgentCard(s.deps as never, { actionKey: 'done', actorContext: s.actorContext, card })
  }

  // Not signed in yet: refused, and the run keeps waiting.
  assert.equal(await refusal(press()), 'BROWSER_SIGN_IN_MISSING')
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: s.run.id } }), 0)

  // Signed in (taking the controls saved the login), but the browser is still open.
  const live = await s.directSession()
  await s.prisma.agentBrowserLogin.create({
    data: {
      agentBrowserId: s.store.id, organizationId: s.actorContext.tenant.organizationId,
      serviceHint: 'May contain sign-ins entered while at the controls', userId: s.user.id,
      teamShareConfirmedAt: new Date(),
    },
  })
  assert.equal(await refusal(press()), 'BROWSER_SIGN_IN_STILL_OPEN')

  // Closed: Done resumes the waiting run, once.
  await s.prisma.cloudBrowserSession.update({ where: { id: live.id }, data: { status: 'released', endedAt: new Date() } })
  const [first, second] = await Promise.all([s.find(s.user.id), s.find(s.user.id)])
  const results = await Promise.allSettled([first[0], second[0]].map((card) =>
    respondToAgentCard(s.deps as never, { actionKey: 'done', actorContext: s.actorContext, card: card! })))
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  const loser = results.find((result) => result.status === 'rejected')
  assert.ok(loser && loser.status === 'rejected' && loser.reason instanceof AgentCardResponseError)
  assert.equal(loser.reason.code, 'CARD_NOT_OPEN')
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: s.run.id } }), 1)
  assert.deepEqual(await s.find(s.user.id), [])
})

runDatabaseTest('a sign-in card is found only for its own person and session', async (t) => {
  const s = await seed(t)
  assert.equal((await s.find(s.user.id)).length, 1)
  assert.deepEqual(await s.find(s.colleague.id), [])
  assert.deepEqual(await s.find(s.user.id, randomUUID()), [])
})
