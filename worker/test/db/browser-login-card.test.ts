import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { BROWSER_LOGIN_REQUEST_TOOL_ID } from '@nessie/runtime'
import { AgentCardSpecSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import { createAgentRecord, renderAgentCardPlainText } from '@nessie/team-admin'

import { cloudBrowserTool } from '../../src/run/browser-cloud/browser-tools.js'
import { requestBrowserLogin } from '../../src/run/browser-cloud/login-request.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import { suspendRunForCard } from '../../src/run/execute/card-suspend.js'
import { postAgentCard } from '../../src/run/pa-tools/agent-card-post.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'
import { runWorkerReportTool } from '../../src/run/generic-worker-result.js'

/**
 * `browser_login_request`'s card, against real rows, from a private agent's
 * own home DM — where the session a sign-in belongs in is its owner's
 * personal session (plan step 6).
 *
 * It posts through the one `postAgentCard` door, with the session it names on
 * the card's own row. What this pins: the card, its message and pointer, the
 * session the card names, the requester alone as respondent, no expiry, one
 * realtime notice, the requester's bell — through the tool's own dispatcher, a
 * result that parks the run on that card — and the sessions it refuses.
 */

type Seed = {
  agentId: string
  homeId: string
  organizationId: string
  ownerId: string
  projectId: string
  runId: string
  teamId: string
  threadId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({
    data: { displayName: 'Owner', email: `browser-login-card-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `browser-login-card-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: owner.id },
  })
  const project = await prisma.project.create({ data: { name: `project-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  // A conversation's browser team is its project's (`browserTeamForChannel`).
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  // A private agent is created with its home: the one-person DM the private
  // browser check (`isPrivateBrowserHome`) accepts.
  const agent = await createAgentRecord(prisma, {
    name: 'Scout',
    organizationId: organization.id,
    ownerUserId: owner.id,
    role: 'researcher',
    teamId: team.id,
    visibility: 'private',
  })
  assert.ok(agent.homeChannelId, 'a private agent is created with its home')
  const home = await prisma.channel.findUniqueOrThrow({
    where: { id: agent.homeChannelId },
    select: { id: true, threads: { select: { id: true } } },
  })
  const threadId = home.threads[0]?.id
  assert.ok(threadId, 'the home DM has its default thread')
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`,
      createdByUserId: owner.id,
      organizationId: null,
      projectId: randomUUID(),
      scope: 'platform',
    },
  })
  return {
    agentId: agent.id,
    homeId: home.id,
    organizationId: organization.id,
    ownerId: owner.id,
    projectId: project.id,
    runId: run.id,
    teamId: team.id,
    threadId,
  }
}

/** What the sign-in card's session needs: a store on the shared provider account. */
const browserDeps = (prisma: PrismaClient) => ({
  prisma,
  resolveSecret: async () => 'bb-key',
  clientFactory: () => ({
    createSession: async () => { throw new Error('a sign-in card opens no browser') },
    endSession: async () => undefined,
    liveView: async () => ({ debuggerFullscreenUrl: 'https://x.browserbase.com/v', pages: [] }),
    createContext: async () => ({ id: `ctx-${randomUUID()}` }),
    deleteContext: async () => undefined,
  }),
  encryptionSecret: 'test-auth-secret',
})

const cleanup = async (prisma: PrismaClient, s: Seed): Promise<void> => {
  await prisma.project.updateMany({ where: { organizationId: s.organizationId }, data: { teamId: null } })
  await prisma.organization.deleteMany({ where: { id: s.organizationId } })
  await prisma.cloudBrowserConnection.deleteMany({ where: { scope: 'platform', createdByUserId: s.ownerId } })
  await prisma.user.deleteMany({ where: { id: s.ownerId } })
}

type Published = { data?: unknown; event: string }

/** The private agent, on its owner's interactive turn in its own home. */
const homeContext = (
  prisma: PrismaClient,
  s: Seed,
  published: Published[],
): BuiltinToolRuntimeContext => {
  const consumedSources = createConsumedSourceSink()
  const runContext: RunContext = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: s.agentId,
      model: null,
      name: 'Scout',
      ownerUserId: s.ownerId,
      parentAgentId: null,
      provider: null,
      systemPrompt: null,
      visibility: 'private',
    },
    boundAgentIds: [],
    channel: {
      dmKey: `agent:${s.organizationId}:${s.ownerId}:${s.agentId}`,
      id: s.homeId,
      organizationId: s.organizationId,
      projectId: s.projectId,
      systemChannelType: null,
      teamId: s.teamId,
      visibility: 'private',
    },
    consumedSources,
    run: { createdAt: new Date(), id: s.runId, replyPlacement: null, threadId: s.threadId },
    task: { id: randomUUID() },
  }
  return {
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: s.ownerId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: s.organizationId, teamId: s.teamId },
    },
    agentId: s.agentId,
    agentKind: 'shared',
    channel: { id: s.homeId, organizationId: s.organizationId, systemChannelType: null },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: {
      publishWs: async (_scopes: unknown, payload: Published) => {
        published.push(payload)
      },
    },
    run: {
      id: s.runId,
      interactive: true,
      messageId: randomUUID(),
      originatingUserId: s.ownerId,
      threadId: s.threadId,
    },
    runContext,
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

runDatabaseTest('the sign-in card names the owner’s personal session and is written as one', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const published: Published[] = []

  const outcome = await requestBrowserLogin(
    browserDeps(prisma),
    homeContext(prisma, s, published),
    { reason: 'Read the release notes', service: 'Example', session: null },
  )

  assert.equal(outcome.success, true, outcome.output)
  assert.ok(outcome.cardId)
  assert.match(outcome.output, /^Asked for a sign-in to Example in the personal browser\./)

  const card = await prisma.agentCard.findUniqueOrThrow({
    where: { id: outcome.cardId },
    select: {
      browserLogin: true,
      channelId: true,
      expiresAt: true,
      message: { select: { content: true, id: true, metadata: true, role: true } },
      respondentUserIds: true,
      runId: true,
      spec: true,
      status: true,
      threadId: true,
    },
  })
  const expectedSpec = {
    actions: [{ key: 'done', label: 'Done', style: 'primary', submits: true }],
    blocks: [{
      markdown: 'This needs a sign-in to Example in your personal browser.',
      type: 'text',
    }],
    schemaVersion: 1,
    subtitle: 'Read the release notes',
    title: 'Sign in to Example',
  }
  assert.deepEqual(AgentCardSpecSchema.parse(card.spec), AgentCardSpecSchema.parse(expectedSpec))
  assert.equal(card.status, 'open')
  assert.equal(card.channelId, s.homeId)
  assert.equal(card.threadId, s.threadId)
  assert.equal(card.runId, s.runId)
  assert.deepEqual(card.respondentUserIds, [s.ownerId], 'only the person who asked can press Done')

  // The message, its pointer and the run that posted it, the way every card's are.
  assert.equal(card.message.role, 'assistant')
  assert.equal(card.message.content, renderAgentCardPlainText(AgentCardSpecSchema.parse(expectedSpec)))
  assert.deepEqual(card.message.metadata,
    { agentCard: { cardId: outcome.cardId, schemaVersion: 1 }, postedByRunId: s.runId })

  // The session the card names: the owner's personal session in this team.
  const store = await prisma.agentBrowser.findFirstOrThrow({
    where: { organizationId: s.organizationId, kind: 'personal', principalUserId: s.ownerId },
    select: { id: true, teamId: true },
  })
  assert.equal(store.teamId, s.teamId)
  assert.deepEqual(card.browserLogin, {
    agentBrowserId: store.id,
    mode: 'session',
    sites: [],
    service: 'Example',
    session: 'personal',
  })
  // No expiry: the run waits for Done or for somebody to cancel it, and an
  // expired card would leave its run parked on a card nobody can press.
  assert.equal(card.expiresAt, null)

  // The new message is announced once, as every card's is.
  const announced = published.filter((payload) =>
    payload.event === 'message.new' && JSON.stringify(payload.data).includes(card.message.id))
  assert.equal(announced.length, 1)

  // The requester's bell: one durable mention alert, and its realtime notice.
  assert.deepEqual(
    await prisma.userAlert.findMany({
      where: { messageId: card.message.id },
      select: { actorAgentId: true, kind: true, threadId: true, userId: true },
    }),
    [{ actorAgentId: s.agentId, kind: 'mention', threadId: s.threadId, userId: s.ownerId }],
  )
  const rung = published.filter((payload) =>
    payload.event === 'alert.created' && JSON.stringify(payload.data).includes(card.message.id))
  assert.equal(rung.length, 1)
})

// The tool as the loop dispatches it: its result parks the run on the card it
// just posted, so the run waits for Done rather than carrying on.
runDatabaseTest('browser_login_request parks its run on the card it posted', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))

  const result = await cloudBrowserTool(
    BROWSER_LOGIN_REQUEST_TOOL_ID,
    { reason: 'Read the release notes', service: 'Example' },
    { ...homeContext(prisma, s, []), cloudBrowser: browserDeps(prisma) },
  )

  assert.ok(result, 'the cloud browser dispatcher owns browser_login_request')
  assert.equal(result.success, true, result.output)
  const card = await prisma.agentCard.findFirstOrThrow({ where: { runId: s.runId }, select: { id: true } })
  assert.deepEqual(result.pendingInput, { cardId: card.id })
})

// A sign-in is asked only of somebody who could make it, and only for a
// session that keeps it. Each refusal posts nothing and makes no store.
runDatabaseTest('generic worker login waits in its parent conversation with the exact child run', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const parentThread = await prisma.thread.create({ data: { channelId: s.homeId } })
  const parent = await prisma.run.create({ data: { agentId: s.agentId, threadId: parentThread.id, status: 'running' } })
  const context = homeContext(prisma, s, [])
  const assignment = await prisma.agentDelegation.create({ data: {
    organizationId: s.organizationId, rootRunId: parent.id, parentRunId: parent.id,
    coordinatorAgentId: s.agentId, targetAgentId: s.agentId, targetRunId: s.runId,
    returnThreadId: parentThread.id, kind: 'temporary', status: 'working', depth: 1,
    correlationKey: randomUUID(), brief: 'Přihlas se a vyplň schválený formulář.',
    actorContext: JSON.parse(JSON.stringify(context.actorContext)), requestingUserId: s.ownerId,
    workerAssignment: { version: 1, task: 'Přihlas se a vyplň schválený formulář.',
      capabilityIds: ['browser'], expectedOutput: 'Exact form receipt', authorityAgentId: s.agentId,
      executionIdentity: 'same_principal', model: { version: 1, lane: 'cloud',
        provider: 'openai', model: 'fixture-model', effort: 'high' } },
  } })
  await prisma.run.update({ where: { id: s.runId }, data: {
    delegationRootRunId: parent.id, delegationInvocationId: assignment.id, delegationDepth: 1,
  } })
  context.runContext!.run.delegationInvocationId = assignment.id
  context.runContext!.run.delegationRootRunId = parent.id
  const result = await cloudBrowserTool(BROWSER_LOGIN_REQUEST_TOOL_ID,
    { reason: 'Vyplň schválený formulář.', service: 'Example' },
    { ...context, cloudBrowser: browserDeps(prisma) })
  assert.equal(result?.success, true, result?.output)
  const task = await prisma.task.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, agentId: s.agentId, runId: s.runId, title: 'Generic login wait' } })
  context.runContext!.task.id = task.id
  const card = await prisma.agentCard.findFirstOrThrow({ where: { runId: s.runId } })
  const checkpoint = await prisma.runCheckpoint.create({ data: { organizationId: s.organizationId,
    runId: s.runId, agentId: s.agentId, threadId: s.threadId, reason: 'card_response', note: 'Waiting for login.' } })
  await suspendRunForCard({ prisma, realtimeTransport: context.realtimeTransport } as unknown as ExecutionDependencies,
    { runId: s.runId, agentId: s.agentId, channelId: s.homeId, threadId: s.threadId,
      actorContext: context.actorContext, messageId: context.run.messageId,
      interactive: true } as RunExecuteJobPayload,
    context.runContext!, { cardId: card.id, checkpointId: checkpoint.id, invocations: [], responseText: '' })
  const waitingCard = await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })
  assert.equal(card.threadId, parentThread.id)
  assert.equal(waitingCard.waitRunId, s.runId)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: s.runId } })).status, 'waiting_input')
  assert.deepEqual(card.respondentUserIds, [s.ownerId])
  assert.deepEqual(result?.pendingInput, { cardId: card.id })
  await runWorkerReportTool(context, { version: 1, state: 'waiting', summary: 'Čekám na přihlášení.', evidence: [] })
  await assert.rejects(runWorkerReportTool(context, { version: 1, state: 'complete',
    summary: 'Done.', evidence: [{ kind: 'run', id: s.runId }] }), /remains unresolved/)
})

runDatabaseTest('the sign-in request refuses a session the asker cannot sign in', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const suffix = randomUUID()
  const colleague = await prisma.user.create({
    data: { displayName: 'Colleague', email: `browser-login-colleague-${suffix}@example.test` },
  })
  const outsider = await prisma.user.create({
    data: { displayName: 'Outsider', email: `browser-login-outsider-${suffix}@example.test` },
  })
  t.after(async () => {
    await cleanup(prisma, s)
    await prisma.user.deleteMany({ where: { id: { in: [colleague.id, outsider.id] } } })
    await prisma.$disconnect()
  })
  for (const user of [colleague, outsider]) {
    await prisma.organizationMember.create({ data: { organizationId: s.organizationId, role: 'member', userId: user.id } })
  }
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: colleague.id } })
  const askedBy = (userId: string): BuiltinToolRuntimeContext => {
    const context = homeContext(prisma, s, [])
    return { ...context, run: { ...context.run, originatingUserId: userId } } as BuiltinToolRuntimeContext
  }

  // A private browser keeps nothing, so there is nothing to sign in to.
  const privateAsk = await cloudBrowserTool(
    BROWSER_LOGIN_REQUEST_TOOL_ID,
    { reason: 'Read the release notes', service: 'Example', session: 'private' },
    { ...homeContext(prisma, s, []), cloudBrowser: browserDeps(prisma) },
  )
  assert.equal(privateAsk?.success, false)
  assert.match(privateAsk?.output ?? '', /private browser keeps nothing/)

  // The owner's personal session, asked by somebody else.
  const notTheirs = await requestBrowserLogin(browserDeps(prisma), askedBy(colleague.id), {
    reason: 'Read the release notes', service: 'Example', session: null,
  })
  assert.equal(notTheirs.success, false)
  assert.match(notTheirs.output, /Only the person whose browser this is/)

  // The team session, asked by somebody outside the team.
  const notMember = await requestBrowserLogin(browserDeps(prisma), askedBy(outsider.id), {
    reason: 'Read the release notes', service: 'Example', session: 'team',
  })
  assert.equal(notMember.success, false)
  assert.match(notMember.output, /Only a member of this team/)

  assert.equal(await prisma.agentCard.count({ where: { threadId: s.threadId } }), 0)
  assert.equal(await prisma.agentBrowser.count({ where: { organizationId: s.organizationId } }), 0)
})

const DONE_CARD = {
  actions: [{ key: 'done', label: 'Done', style: 'primary' as const, submits: true }],
  blocks: [{ markdown: 'Press Done when it is done.', type: 'text' as const }],
  schemaVersion: 1 as const,
  title: 'Tell me when it is done',
}

// Once the card's transaction commits, the card is the durable truth. A step
// that fails after it used to fail the tool call, so the model saw an error
// beside a live, answerable card, and posted it again.
runDatabaseTest('a notice that fails after the card committed still answers with the card', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))

  // The realtime insert fails: nothing is announced, and the card still stands.
  const offline = homeContext(prisma, s, [])
  const down = {
    ...offline,
    realtimeTransport: { publishWs: async () => { throw new Error('realtime_events insert failed') } },
  } as unknown as BuiltinToolRuntimeContext
  const posted = await postAgentCard(down, down.runContext as RunContext, {
    card: DONE_CARD, expiresAt: null, respondentUserIds: [s.ownerId],
  })
  const card = await prisma.agentCard.findUniqueOrThrow({
    where: { id: posted.cardId }, select: { messageId: true, status: true },
  })
  assert.deepEqual(card, { messageId: posted.messageId, status: 'open' })
  assert.equal(await prisma.userAlert.count({ where: { messageId: posted.messageId } }), 1,
    'the bell is written though its notice could not be sent')
})

runDatabaseTest('reply bookkeeping that fails after the card committed still announces and answers', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))

  // The card is still announced, only without its place in the reply thread,
  // which the next read of the thread shows.
  const root = await prisma.message.create({
    data: { content: 'Ping me when it is done', role: 'user', threadId: s.threadId, userId: s.ownerId },
  })
  const published: Published[] = []
  const replying = homeContext(new Proxy(prisma, {
    get: (target, property) => {
      if (property === '$queryRaw') return async () => { throw new Error('reply bookkeeping failed') }
      const value = Reflect.get(target, property) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  }), s, published)
  const runContext = { ...(replying.runContext as RunContext), replyRootMessageId: root.id }
  const reply = await postAgentCard(replying, runContext, {
    card: DONE_CARD, expiresAt: null, respondentUserIds: [s.ownerId],
  })
  assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: reply.messageId } })).rootMessageId, root.id)
  assert.equal(published.filter((payload) =>
    payload.event === 'message.new' && JSON.stringify(payload.data).includes(reply.messageId)).length, 1)
})
