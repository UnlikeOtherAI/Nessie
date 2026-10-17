import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, WsScope } from '@nessie/schemas'
import { sendDraftForUser } from '@nessie/team-admin'
import Fastify from 'fastify'

import { sealSecret } from '@nessie/comms-connect'
import { loadReadableCard } from '../src/services/agent-cards.js'
import { sendMailComposeCard, MailComposeCardSendError, type MailComposeCardSendDeps } from '../src/services/mail-compose-card-send.js'
import { cancelMailComposeCard } from '../src/services/mail-compose-card-cancel.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerAgentCardRoutes } from '../src/routes/agent-cards.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A card press that committed is a success.
 *
 * The press claims the card, writes the response message and resumes or wakes
 * the agent in one transaction. The audit and realtime announcements come
 * after it. Seen live: Postgres NOTIFY failed after the commit, `publishWs`
 * rethrew, and the route answered 500 — the person saw "Something went wrong"
 * beside an Accept button that still looked pressable, while the server had
 * already resolved the card and written the reply. These drive the real route
 * over a real database with a publisher that throws.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const CARD_SPEC = {
  schemaVersion: 1,
  title: 'Create the CTO?',
  blocks: [{ type: 'text', markdown: 'Owns the Nessie board.' }],
  actions: [{ key: 'accept', label: 'Accept', style: 'primary', submits: true }],
}

type Seed = { teamId: string; cardId: string; organizationId: string; userId: string }

const seedCard = async (prisma: PrismaClient, suffix: string): Promise<Seed> => {
  const organization = await prisma.organization.create({ data: { name: `card-commit-${suffix}` } })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `designer-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      slug: `card-commit-${suffix.slice(0, 8)}`,
      teamId: team.id,
      type: 'standard',
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'main' } })
  const agent = await prisma.agent.create({
    data: { name: `designer-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const user = await prisma.user.create({
    data: { displayName: 'presser', email: `card-commit-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'member', userId: user.id },
  })
  await prisma.organizationPrincipal.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  const cardMessage = await prisma.message.create({
    data: { agentId: agent.id, content: 'Create the CTO?', role: 'assistant', threadId: thread.id },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, status: 'completed', threadId: thread.id },
  })
  const card = await prisma.agentCard.create({
    data: {
      agentId: agent.id,
      channelId: channel.id,
      messageId: cardMessage.id,
      organizationId: organization.id,
      respondentUserIds: [],
      runId: run.id,
      spec: CARD_SPEC,
      status: 'open',
      threadId: thread.id,
    },
  })
  return {
    teamId: team.id, cardId: card.id, organizationId: organization.id, userId: user.id }
}

/** Presses the card through the real route; `publishWs` is the stand-in. */
const press = async (
  prisma: PrismaClient,
  seed: Seed,
  publishWs: (scopes: WsScope[], input: { event: string }) => Promise<unknown>,
  buildChannelRealtimeScopes = createRequestHelpers(prisma).buildChannelRealtimeScopes,
  actionKey = 'accept',
) => {
  const actorContext = {
    actionContext: { requestId: `card-commit-${randomUUID()}` },
    actor: { actorId: seed.userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
  } as unknown as AuthorizedActionContext
  const app = Fastify()
  registerAgentCardRoutes(app, {
    buildChannelRealtimeScopes,
    dashboardCredentials: {},
    mcpSecretStore: {},
    messageMemoryCaptureConfig: null,
    prisma,
    realtimeHub: { publishWs },
    requireActorContext: () => actorContext,
  } as unknown as RouteDeps & { dashboardCredentials: unknown })
  const response = await app.inject({
    method: 'POST',
    payload: { actionKey },
    url: `/api/agent-cards/${seed.cardId}/respond`,
  })
  await app.close()
  return response
}

const withSeed = async (
  t: test.TestContext,
  run: (prisma: PrismaClient, seed: Seed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `card-commit-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  await run(prisma, await seedCard(prisma, suffix))
}

runDatabaseTest('a press whose every publish throws after commit still answers 200', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const attempted: string[] = []
    const response = await press(prisma, seed, async (_scopes, input) => {
      attempted.push(input.event)
      throw new Error('NOTIFY failed: could not send notification')
    })

    assert.equal(response.statusCode, 200, response.body)
    const body = JSON.parse(response.body) as { data: { responseMessageId: string; status: string } }
    assert.equal(body.data.status, 'resolved')

    // What the transaction committed is all there.
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })
    assert.equal(card.status, 'resolved')
    assert.equal(card.resolvedActionKey, 'accept')
    assert.equal(card.responseMessageId, body.data.responseMessageId)
    assert.ok(await prisma.message.findUnique({ where: { id: body.data.responseMessageId } }))
    // The audit trail runs before any publish and is not skipped by one.
    assert.equal(await prisma.auditLog.count({
      where: { action: 'agent_card.responded', organizationId: seed.organizationId, resourceId: seed.cardId },
    }), 1)
    // A failed announcement never stops the next one.
    assert.deepEqual(attempted, ['card.updated', 'message.reply'])
  })
})

runDatabaseTest('opening a permission review is not an answer, a card claim or an agent wake', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const href = `/admin/automations/triggers/${randomUUID()}`
    await prisma.agentCard.update({ where: { id: seed.cardId }, data: { spec: {
      ...CARD_SPEC, title: 'Review automatic replies',
      actions: [{ key: 'review', label: 'Review permission', style: 'primary', submits: false, href }],
    } } })
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })
    const messages = await prisma.message.count({ where: { threadId: card.threadId } })
    const runs = await prisma.run.count({ where: { threadId: card.threadId } })
    const response = await press(prisma, seed, async () => assert.fail('a refused navigation publishes nothing'),
      undefined, 'review')
    assert.equal(response.statusCode, 422, response.body)
    assert.match(response.body, /CARD_INVALID_VALUES/)
    assert.equal(await prisma.message.count({ where: { threadId: card.threadId } }), messages)
    assert.equal(await prisma.run.count({ where: { threadId: card.threadId } }), runs)
    assert.equal(await prisma.auditLog.count({ where: { resourceId: seed.cardId,
      action: 'agent_card.responded' } }), 0)
    assert.deepEqual(await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } }), card)
  })
})

runDatabaseTest('a card announced as failed is still claimed exactly once', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const failing = async () => {
      throw new Error('NOTIFY failed')
    }
    assert.equal((await press(prisma, seed, failing)).statusCode, 200)

    const again = await press(prisma, seed, failing)
    assert.equal(again.statusCode, 409, again.body)
    assert.match(again.body, /CARD_NOT_OPEN/)
    assert.equal(await prisma.message.count({
      where: { metadata: { path: ['agentCardResponse', 'cardId'], equals: seed.cardId } },
    }), 1)
  })
})

// The scopes the publishes go to are built after commit too, so building them
// is a guarded step like the publishes: a throw there skipped nothing durable
// and must not answer 500 either.
runDatabaseTest('a press whose realtime scopes cannot be built still answers 200', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const published: string[] = []
    const response = await press(
      prisma,
      seed,
      async (_scopes, input) => {
        published.push(input.event)
      },
      () => {
        throw new Error('channel scope lookup failed')
      },
    )

    assert.equal(response.statusCode, 200, response.body)
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })
    assert.equal(card.status, 'resolved')
    assert.equal(await prisma.auditLog.count({
      where: { action: 'agent_card.responded', organizationId: seed.organizationId, resourceId: seed.cardId },
    }), 1)
    // Nothing reached a scope that could not be built.
    assert.deepEqual(published, [])
  })
})

runDatabaseTest('Cancel on the mail compose form closes it without a reply or agent wake', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    await prisma.agentCard.update({ where: { id: seed.cardId }, data: { spec: {
      ...CARD_SPEC, service: { key: 'mail', label: 'Mail' },
      actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true },
        { key: 'cancel', label: 'Cancel', style: 'secondary', submits: false }],
    } } })
    const cardBefore = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })
    const messagesBefore = await prisma.message.count({ where: { threadId: cardBefore.threadId } })
    const published: string[] = []
    const response = await press(prisma, seed, async (_scopes, frame) => { published.push(frame.event) },
      createRequestHelpers(prisma).buildChannelRealtimeScopes, 'cancel')
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, { cardId: seed.cardId, status: 'dismissed' })
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.cardId } })
    assert.equal(card.status, 'cancelled')
    assert.equal(card.responseMessageId, null)
    assert.equal(card.resumedByRunId, null)
    assert.equal(await prisma.message.count({ where: { threadId: card.threadId } }), messagesBefore)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `orchestrate:card:${seed.cardId}` } }), 0)
    assert.deepEqual(published, ['card.updated'])
    assert.equal((await press(prisma, seed, async () => {},
      createRequestHelpers(prisma).buildChannelRealtimeScopes, 'cancel')).statusCode, 409)
  })
})

runDatabaseTest('canonical Send dispatches the exact human email once and cannot wake an agent', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const mailbox = await prisma.mailboxConnection.create({ data: {
      organizationId: seed.organizationId, ownerUserId: seed.userId, createdByUserId: seed.userId,
      address: 'sender@example.test', username: 'sender@example.test', label: 'My mail',
      imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587,
      credential: { create: { secretCiphertext: sealSecret('test-key', 'isolated-password', 'mailbox.credential') } },
    } })
    await prisma.agentCard.update({ where: { id: seed.cardId }, data: {
      mailCompose: { source: 'mailbox', accountId: mailbox.id }, spec: {
        ...CARD_SPEC, service: { key: 'mail', label: 'Mail' },
        actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
      },
    } })
    const actorContext = { actor: { actorId: seed.userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
      actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
    const card = await loadReadableCard(prisma, { cardId: seed.cardId,
      organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.userId })
    assert.ok(card)
    const deps = { gmailUndoWindowMs: 15_000, prisma, encryptionKeyRing: 'test-key', realtimeHub: { publishWs: async () => {} },
      buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes } as unknown as RouteDeps
    const values = { to: 'recipient@example.test', cc: '', bcc: '', subject: 'Reviewed reply', body: 'Human edited text' }
    let sends = 0
    const transport = { sendMailbox: async (_endpoints: unknown, mail: { subject: string; text?: string }) => {
      sends += 1
      assert.equal(mail.subject, 'Reviewed reply')
      assert.equal(mail.text, 'Human edited text')
    } }
    const before = await prisma.message.count({ where: { threadId: card.threadId } })
    const cardBefore = await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })
    const auditsBefore = await prisma.auditLog.count({ where: { resourceId: card.id } })
    for (const delegated of [
      { ...actorContext, actor: { ...actorContext.actor, actorType: 'agent' as const } },
      { ...actorContext, actionContext: { ...actorContext.actionContext, agentCredentialId: 'paired-agent-fixture' } },
    ]) {
      await assert.rejects(sendMailComposeCard(deps, card, delegated, values, transport), MailComposeCardSendError)
      assert.equal(sends, 0, 'an agent credential cannot dispatch through human Send')
      assert.deepEqual(await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } }), cardBefore)
      assert.equal(await prisma.auditLog.count({ where: { resourceId: card.id } }), auditsBefore)
      assert.equal(await prisma.mailboxSendAction.count({ where: { connectionId: mailbox.id } }), 0)
      assert.equal(await prisma.message.count({ where: { threadId: card.threadId } }), before)
      assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `orchestrate:card:${card.id}` } }), 0)
    }
    await sendMailComposeCard(deps, card, actorContext, values, transport)
    await sendMailComposeCard(deps, card, actorContext, values, transport)
    assert.equal(sends, 1)
    await assert.rejects(sendMailComposeCard(deps, card, actorContext,
      { ...values, body: 'Changed after Send' }, transport), MailComposeCardSendError)
    assert.equal(await cancelMailComposeCard(deps, card, actorContext), false)
    const settled = await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })
    assert.equal(settled.status, 'resolved')
    assert.equal(settled.responseMessageId, null)
    assert.equal(settled.resumedByRunId, null)
    assert.equal(await prisma.message.count({ where: { threadId: card.threadId } }), before)
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `orchestrate:card:${card.id}` } }), 0)
    await prisma.mailboxConnection.update({ where: { id: mailbox.id }, data: { status: 'needs_reauthorization' } })
    await assert.rejects(sendMailComposeCard(deps, card, actorContext, values, transport), MailComposeCardSendError)
    assert.equal(sends, 1)
  })
})

runDatabaseTest('a successful Gmail compose card send receives the app-resolved undo window', async (t) => {
  await withSeed(t, async (prisma, seed) => {
    const connection = await prisma.commsConnection.create({ data: {
      organizationId: seed.organizationId, teamId: seed.teamId, ownerUserId: seed.userId,
      provider: 'google', externalTenantId: 'google-user', externalUserId: 'sender@example.test',
      grantedScopes: ['https://www.googleapis.com/auth/gmail.compose'],
    } })
    await prisma.agentCard.update({ where: { id: seed.cardId }, data: {
      mailCompose: { source: 'gmail', accountId: connection.id }, spec: {
        ...CARD_SPEC, service: { key: 'mail', label: 'Mail' },
        actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
      },
    } })
    await prisma.gmailDraftAction.create({ data: {
      organizationId: seed.organizationId, ownerUserId: seed.userId, connectionId: connection.id,
      clientRequestId: seed.cardId, contentFingerprint: 'f'.repeat(64),
    } })
    const actorContext: AuthorizedActionContext = {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: seed.userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
    }
    const card = await loadReadableCard(prisma, { cardId: seed.cardId,
      organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.userId })
    assert.ok(card)
    const holds: (number | undefined)[] = []
    const sendGmailDraft: typeof sendDraftForUser = async (_client, input) => {
      holds.push(input.holdMs)
      const sendAfter = new Date('2026-10-16T10:00:27.500Z')
      return { status: 'held', sendAfter, action: {
        id: input.draftActionId, providerDraftId: null, revision: 1, state: 'sending',
        contentFingerprint: 'f'.repeat(64), connectionId: connection.id, ownerUserId: seed.userId, sendAfter,
      } }
    }
    const deps: MailComposeCardSendDeps = { gmailUndoWindowMs: 27_500, sendGmailDraft, prisma, encryptionKeyRing: 'test-key',
      realtimeHub: { publishWs: async () => {} },
      buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes }
    await sendMailComposeCard(deps, card, actorContext,
      { to: 'recipient@example.test', cc: '', bcc: '', subject: 'Reviewed reply', body: 'Human edited text' })
    assert.deepEqual(holds, [27_500])
    assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })).status, 'resolved')
  })
})
