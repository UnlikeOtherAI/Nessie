import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { claimSessionControl } from '@nessie/browser-cloud'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerBrowserCloudAgentSessionRoutes } from '../src/routes/browser-cloud-agent-session.js'
import { AgentCardResponseError, respondToAgentCard } from '../src/services/agent-card-response.js'
import { findSignInCardsForSession } from '../src/services/browser-login-card-selection.js'
import { findOrCreateDmChannel } from '../src/services/channel-dms.js'
import { recordParkedChatAdmission } from './agent-card-waiting-fixture.js'

/**
 * An agent's sign-in card (plan step 6), against real rows: its Done resumes
 * the waiting run only once the person has signed in to the session the card
 * names since it was posted — through their own browser — and closed that
 * browser; the resume happens once whichever door presses it, the card's own
 * Done or Done in the person's browser; and the card is found only for its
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
  const question = await prisma.message.create({
    data: { content: 'Check the signed-in browser', role: 'user', threadId: thread.id, userId: user.id },
  })
  const message = await prisma.message.create({
    data: { agentId: agent.id, content: 'Sign in to Example', role: 'assistant', threadId: thread.id },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, status: 'waiting_input', threadId: thread.id, triggerMessageId: question.id },
  })
  await prisma.runCheckpoint.create({
    data: {
      agentId: agent.id, note: 'wait', organizationId: organization.id, reason: 'waiting_input',
      sources: { version: 1, links: [], investigationReceipts: [] },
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
  await recordParkedChatAdmission(prisma, run, channel.id, question.id, actorContext)
  // As `browser_login_request` posts it: the team session, the asker alone.
  await prisma.agentCard.create({
    data: {
      agentId: agent.id,
      browserLogin: { agentBrowserId: store.id, mode: 'session', service: 'Example', session: 'team' },
      channelId: channel.id,
      // Posted a minute ago, so a sign-in stamped by this process's clock is
      // after it whatever the database's clock says.
      createdAt: new Date(Date.now() - 60_000),
      expiresAt: null,
      messageId: message.id,
      organizationId: organization.id,
      respondentUserIds: [user.id],
      resumeState: { actorContext, interactive: true, messageId: question.id },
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
  // The person's conversation with themselves, made the product's one way.
  const self = await findOrCreateDmChannel(prisma, {
    currentUserId: user.id, organizationId: organization.id, targetUserId: user.id, teamId: team.id,
  })
  assert.ok(self, 'the asker’s conversation with themselves')
  /** The person's own browser on the team session, open from their conversation with themselves. */
  const directSession = async () => {
    const browser = await prisma.cloudBrowser.create({
      data: {
        sessionKind: 'team', agentBrowserId: store.id, browserbaseSessionId: `bb-${randomUUID()}`,
        connectionId: connection.id, expiresAt: new Date(Date.now() + 60_000), organizationId: organization.id,
        status: 'active', interactionTransport: 'mediated',
      },
    })
    return prisma.cloudBrowserSession.create({
      data: {
        sessionKind: 'team', browserId: browser.id, agentId: null, runId: null,
        expiresAt: new Date(Date.now() + 60_000), organizationId: organization.id,
        requestedByUserId: user.id, status: 'active', threadId: self.defaultThreadId,
      },
    })
  }
  const signIn = (lastSignedInAt?: Date) => prisma.agentBrowserLogin.create({
    data: {
      agentBrowserId: store.id, organizationId: organization.id,
      serviceHint: 'May contain sign-ins entered while at the controls', userId: user.id,
      teamShareConfirmedAt: new Date(), ...(lastSignedInAt ? { lastSignedInAt } : {}),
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
    signIn,
    store,
    team,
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
  assert.equal(await refusal(press()), 'BROWSER_SIGN_IN_MISSING', 'opening alone is no control proof')
  await s.signIn()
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

runDatabaseTest('a sign-in from before the card was posted does not finish it', async (t) => {
  const s = await seed(t)
  const [card] = await s.find(s.user.id)
  assert.ok(card)
  // What the agent already had when it asked.
  await s.signIn(new Date(Date.now() - 60 * 60 * 1000))
  const press = () => respondToAgentCard(s.deps as never, { actionKey: 'done', actorContext: s.actorContext, card })
  assert.equal(await refusal(press()), 'BROWSER_SIGN_IN_MISSING')

  // Taking the controls again is signing in again.
  const live = await s.directSession()
  assert.equal(await claimSessionControl(s.prisma, {
    sessionId: live.id, userId: s.user.id, teamId: s.team.id, sharedWithTeamConfirmed: true,
  }), true)
  await s.prisma.cloudBrowserSession.update({ where: { id: live.id }, data: { status: 'released', endedAt: new Date() } })
  await press()
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: s.run.id } }), 1)
})

runDatabaseTest('Done in the person’s own browser closes it and finishes the card', async (t) => {
  const s = await seed(t)
  const live = await s.directSession()
  // At the controls of their own browser, which saves the login.
  assert.equal(await claimSessionControl(s.prisma, {
    sessionId: live.id, userId: s.user.id, teamId: s.team.id, sharedWithTeamConfirmed: true,
  }), true)

  const app = Fastify()
  t.after(() => app.close())
  const deps = {
    ...s.deps,
    encryptionKeyRing: undefined,
    requireActorContext: () => s.actorContext,
    requireUserActor: () => true,
  }
  registerBrowserCloudAgentSessionRoutes(app, {
    deps,
    operations: {},
    // No Browserbase here: the close cannot reach it, which leaves the row
    // `unknown` for the reconciler — no longer a live browser either way.
    secretResolver: { resolve: async () => null },
    sendCloudBrowserError: () => false,
  } as never)
  await app.ready()

  const done = await app.inject({ method: 'DELETE', url: `/api/v1/executors/browser-sessions/${live.id}` })
  assert.equal(done.statusCode, 204, done.body)
  const closed = await s.prisma.cloudBrowserSession.findUniqueOrThrow({
    where: { id: live.id }, select: { status: true },
  })
  assert.notEqual(closed.status, 'active')
  const card = await s.prisma.agentCard.findFirstOrThrow({
    where: { waitRunId: s.run.id }, select: { resolvedActionKey: true, resolvedByUserId: true, status: true },
  })
  assert.deepEqual(card, { resolvedActionKey: 'done', resolvedByUserId: s.user.id, status: 'resolved' })
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: s.run.id } }), 1)
})

runDatabaseTest('a person-resumed browser must be handed back before its own agent card resumes', async (t) => {
  const s = await seed(t)
  await s.signIn()
  const [card] = await s.find(s.user.id)
  assert.ok(card)
  const session = await s.directSession()
  await s.prisma.cloudBrowserSession.update({
    where: { id: session.id }, data: { agentId: card.agentId, threadId: card.threadId },
  })
  const press = () => respondToAgentCard(s.deps as never, { actionKey: 'done', actorContext: s.actorContext, card })
  assert.equal(await refusal(press()), 'BROWSER_SIGN_IN_STILL_OPEN')
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: s.run.id } }), 0)
  await s.prisma.cloudBrowserSession.update({ where: { id: session.id }, data: { status: 'released' } })
  await press()
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: s.run.id } }), 1)
})

runDatabaseTest('a card continuation inherits its parked run live browser atomically', async (t) => {
  const s = await seed(t)
  await s.signIn()
  const [card] = await s.find(s.user.id)
  assert.ok(card)
  const session = await s.directSession()
  await s.prisma.cloudBrowserSession.update({
    where: { id: session.id }, data: { agentId: card.agentId, runId: s.run.id, threadId: card.threadId },
  })
  await respondToAgentCard(s.deps as never, { actionKey: 'done', actorContext: s.actorContext, card })
  const continuation = await s.prisma.run.findFirstOrThrow({ where: { continuationOfRunId: s.run.id } })
  const transferred = await s.prisma.cloudBrowserSession.findUniqueOrThrow({ where: { id: session.id } })
  assert.equal(transferred.runId, continuation.id)
  assert.equal(transferred.status, 'active')
})
