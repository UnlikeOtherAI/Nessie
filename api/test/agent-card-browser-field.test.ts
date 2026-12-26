import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { loadSecureEntryScrub, takeSecureEntryForFill } from '@nessie/browser-cloud'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { AgentCardResponseError, respondToAgentCard } from '../src/services/agent-card-response.js'
import { sweepExpiredAgentCards } from '../src/services/agent-card-sweep.js'
import { loadReadableCard, presentAgentCard } from '../src/services/agent-cards.js'
import { recordParkedChatAdmission } from './agent-card-waiting-fixture.js'

/**
 * The fifth secret destination, `browser_field`, at the press
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md → "Where
 * the value lives"): the typed password is sealed into its own row inside the
 * press transaction, the card keeps only the fill id and the origin, the
 * presenter says it goes into a page on that host, and the value is nowhere
 * else — not the card, the response message, a run, a job, an audit event or
 * a realtime payload. An entry nobody used is gone at its deadline.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const RING = { activeVersion: 'card-browser-field', keys: { 'card-browser-field': 'card-browser-field-root-material' } }
const ORIGIN = 'https://shop.example'

const seed = async (t: test.TestContext) => {
  // Allow the card's transactional writes to finish while CI shards share the database host.
  const prisma = new PrismaClient({ transactionOptions: { timeout: 20_000 } })
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `browser-field-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`, slug: `browser-field-${suffix.slice(0, 8)}`, organizationId: organization.id,
      projectId: project.id, teamId: team.id, visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const agent = await prisma.agent.create({
    data: { name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const user = await prisma.user.create({ data: { displayName: 'Asker', email: `asker-${suffix}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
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
    actionContext: { requestId: `browser-field-${suffix}` },
    actor: { actorId: user.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
  } as const
  /** As `browser_secret_request` posts it: a waiting run, the asker alone, fifteen minutes. */
  const postCard = async (spec: Record<string, unknown>) => {
    const question = await prisma.message.create({
      data: { content: 'Check the shop', role: 'user', threadId: thread.id, userId: user.id },
    })
    const message = await prisma.message.create({
      data: { agentId: agent.id, content: 'Password for shop.example', role: 'assistant', threadId: thread.id },
    })
    const run = await prisma.run.create({
      data: { agentId: agent.id, status: 'waiting_input', threadId: thread.id, triggerMessageId: question.id },
    })
    await recordParkedChatAdmission(prisma, run, channel.id, question.id, actorContext)
    await prisma.runCheckpoint.create({
      data: {
        agentId: agent.id, note: 'wait', organizationId: organization.id, reason: 'waiting_input',
        sources: { version: 1, links: [], investigationReceipts: [] },
        runId: run.id, threadId: thread.id,
      },
    })
    const card = await prisma.agentCard.create({
      data: {
        agentId: agent.id, channelId: channel.id, expiresAt: new Date(Date.now() + 15 * 60_000),
        messageId: message.id, organizationId: organization.id, respondentUserIds: [user.id],
        resumeState: { actorContext, interactive: true, messageId: question.id }, runId: run.id,
        spec, status: 'open', threadId: thread.id, waitRunId: run.id,
      },
    })
    const loaded = await loadReadableCard(prisma, {
      cardId: card.id, organizationId: organization.id, teamId: team.id, userId: user.id,
    })
    assert.ok(loaded, 'the asker can read the card')
    return { card: loaded, run }
  }
  const published: unknown[] = []
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}`.catch(() => undefined)
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  return {
    actorContext,
    agent,
    deps: {
      ...createRequestHelpers(prisma),
      authSecret: 'test',
      dashboardCredentials: {},
      encryptionKeyRing: RING,
      mcpSecretStore: {},
      messageMemoryCaptureConfig: null,
      prisma,
      realtimeHub: { publishWs: async (_scopes: unknown, payload: unknown) => { published.push(payload) } },
    },
    organization,
    postCard,
    prisma,
    published,
    store,
    thread,
    user,
  }
}

const passwordCard = (agentBrowserId: string) => ({
  schemaVersion: 1,
  title: 'Password for shop.example',
  blocks: [{
    type: 'secret',
    key: 'password',
    label: 'Shop password',
    destination: { kind: 'browser_field', agentBrowserId, origin: ORIGIN },
  }],
  actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
})

runDatabaseTest('a page password is sealed at the press and the card keeps only the fill id and origin', async (t) => {
  const s = await seed(t)
  const canary = `Canary-${randomUUID()}`
  const { card, run } = await s.postCard(passwordCard(s.store.id))

  // Before the press: the person is told it goes into a page on this host and whether the browser is shared.
  const presented = await presentAgentCard(s.prisma, card, s.user.id,
    async () => new Map([[s.user.id, s.user.displayName]]))
  assert.deepEqual(presented?.blocks, [{
    type: 'secret', key: 'password', label: 'Shop password',
    destinationLabel: "shop.example, in this team's shared browser", delivery: 'page',
  }])

  const result = await respondToAgentCard(s.deps as never, {
    actionKey: 'send', actorContext: s.actorContext, card, secrets: { password: canary },
  })
  assert.equal(result.status, 'resolved')

  const fill = await s.prisma.browserSecretFill.findUniqueOrThrow({ where: { cardId: card.id } })
  assert.equal(fill.agentId, s.agent.id)
  assert.equal(fill.agentBrowserId, s.store.id)
  assert.equal(fill.requestedByUserId, s.user.id)
  assert.equal(fill.origin, ORIGIN)
  assert.equal(fill.keyVersion, RING.activeVersion)
  assert.equal(fill.attempts, 0)
  assert.equal(fill.consumedAt, null)
  const ttl = fill.expiresAt.getTime() - Date.now()
  assert.ok(ttl > 14 * 60_000 && ttl <= 15 * 60_000, `expires fifteen minutes after the press, got ${ttl} ms`)
  assert.equal(Buffer.from(fill.sealedValue).toString('utf8').includes('Canary'), false)

  const resolved = await s.prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })
  assert.deepEqual(resolved.secretOutcomes, { password: { fillId: fill.id, kind: 'browser_field', origin: ORIGIN } })
  assert.equal(await s.prisma.run.count({ where: { continuationOfRunId: run.id } }), 1, 'the waiting run resumes')

  // The value is nowhere a model, a person or a log reads from.
  const everywhere = JSON.stringify({
    audit: await s.prisma.auditLog.findMany({ where: { organizationId: s.organization.id } }),
    card: resolved,
    jobs: await s.prisma.$queryRaw`SELECT payload FROM queue_jobs WHERE payload->>'threadId' = ${s.thread.id}`,
    messages: await s.prisma.message.findMany({ where: { threadId: s.thread.id } }),
    published: s.published,
    runs: await s.prisma.run.findMany({ where: { threadId: s.thread.id } }),
  })
  assert.equal(everywhere.includes(canary), false)

  // It is in the row, for the fill: the worker's claim opens exactly what was typed.
  const session = await openSession(s)
  const entered = await takeSecureEntryForFill(s.prisma, {
    encryptionSecret: RING, fillId: fill.id, loaderId: 'L', sessionId: session.id,
  })
  assert.equal(entered, canary)
  const scrub = await loadSecureEntryScrub(s.prisma, { encryptionSecret: RING, sessionIds: [session.id] })
  assert.equal(scrub(`?pw=${canary}`), '?pw=[secure entry]')
})

/** A live throwaway browser for the claim; the entry rules never ask which store it rides. */
const openSession = async (s: Awaited<ReturnType<typeof seed>>) => {
  const connection = await s.prisma.cloudBrowserConnection.findFirstOrThrow({
    where: { organizationId: s.organization.id },
  })
  const browser = await s.prisma.cloudBrowser.create({
    data: {
      organizationId: s.organization.id, connectionId: connection.id, sessionKind: 'private', status: 'active',
      expiresAt: new Date(Date.now() + 60_000),
    },
  })
  return s.prisma.cloudBrowserSession.create({
    data: {
      organizationId: s.organization.id, browserId: browser.id, agentId: s.agent.id, threadId: s.thread.id,
      requestedByUserId: s.user.id, sessionKind: 'private', status: 'active', expiresAt: new Date(Date.now() + 60_000),
    },
  })
}

runDatabaseTest('a press for a browser that was reset is refused while the card stays open', async (t) => {
  const s = await seed(t)
  const { card } = await s.postCard(passwordCard(s.store.id))
  await s.prisma.agentBrowser.update({ where: { id: s.store.id }, data: { status: 'tombstoned' } })

  await assert.rejects(
    respondToAgentCard(s.deps as never, {
      actionKey: 'send', actorContext: s.actorContext, card, secrets: { password: `Canary-${randomUUID()}` },
    }),
    (error: unknown) => error instanceof AgentCardResponseError && error.code === 'CARD_SECRET_REFUSED'
      && error.httpStatus === 409,
  )
  assert.equal((await s.prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })).status, 'open')
  assert.equal(await s.prisma.browserSecretFill.count({ where: { cardId: card.id } }), 0)
})

runDatabaseTest('a stored secret block says store, and a page password nobody used is swept at its deadline', async (t) => {
  const s = await seed(t)
  const { card: vault, run: vaultRun } = await s.postCard({
    schemaVersion: 1,
    title: 'Save the key',
    blocks: [{ type: 'secret', key: 'key', label: 'API key', destination: { kind: 'vault_secret', name: 'SHOP_KEY' } }],
    actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
  })
  const presented = await presentAgentCard(s.prisma, vault, s.user.id,
    async () => new Map([[s.user.id, s.user.displayName]]))
  assert.deepEqual(presented?.blocks.map((block) => (block.type === 'secret' ? block.delivery : null)), ['store'])
  // One run waits in a thread at a time, and the next card's press resumes its own.
  await s.prisma.run.update({ where: { id: vaultRun.id }, data: { finishedAt: new Date(), status: 'cancelled' } })

  const { card } = await s.postCard(passwordCard(s.store.id))
  await respondToAgentCard(s.deps as never, {
    actionKey: 'send', actorContext: s.actorContext, card, secrets: { password: `Canary-${randomUUID()}` },
  })
  await sweepExpiredAgentCards(s.deps as never)
  assert.equal(await s.prisma.browserSecretFill.count({ where: { cardId: card.id } }), 1, 'still within its deadline')

  await s.prisma.browserSecretFill.updateMany({ where: { cardId: card.id },
    data: { expiresAt: new Date(Date.now() - 1_000) } })
  await sweepExpiredAgentCards(s.deps as never)
  assert.equal(await s.prisma.browserSecretFill.count({ where: { cardId: card.id } }), 0, 'never used, gone at its deadline')
})
