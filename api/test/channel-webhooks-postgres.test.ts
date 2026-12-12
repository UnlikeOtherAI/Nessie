import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, CHANNEL_WEBHOOK_LIMIT } from '@nessie/schemas'

import { postChannelWebhookMessage, findChannelWebhookByToken } from '../src/services/channel-webhook-intake.js'
import {
  createChannelWebhook,
  deleteChannelWebhook,
  hashChannelWebhookToken,
  listChannelWebhooks,
  renameChannelWebhook,
  replaceChannelWebhookUrl,
} from '../src/services/channel-webhooks.js'

// Managing incoming channel webhooks against the real schema
// (docs/standards/channel-webhooks.md): who may, what is stored, and what a
// post through one writes. Every row is this test's own and removed after it.

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const actorFor = (userId: string, organizationId: string, projectId: string, teamId: string, admin = false) =>
  AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: [admin ? 'admin' : 'member'] },
    tenant: { organizationId, projectId, teamId },
    actionContext: { requestId: randomUUID() },
  })

databaseTest('a channel member makes, renames, replaces and deletes a webhook; outsiders cannot', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const otherProjectId = randomUUID()
  const teamId = randomUUID()
  const otherTeamId = randomUUID()
  const memberId = randomUUID()
  const outsiderId = randomUUID()
  const channelId = randomUUID()
  const dmId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId } })
    // A channel belongs to its project's team, so the other team has a project of its own.
    await prisma.project.createMany({ data: [
      { id: projectId, organizationId, name: 'Webhooks project' },
      { id: otherProjectId, organizationId, name: 'Another team project' },
    ] })
    await prisma.team.createMany({ data: [{ id: teamId, projectId }, { id: otherTeamId, projectId: otherProjectId }] })
    await prisma.user.createMany({ data: [{ id: memberId, displayName: 'Ada' }, { id: outsiderId }] })
    await prisma.channel.createMany({ data: [
      { id: channelId, organizationId, projectId, teamId, label: 'alerts', slug: `alerts-${channelId}` },
      { id: dmId, organizationId, projectId, teamId, label: 'dm', type: 'dm', dmKey: `dm-${dmId}` },
    ] })
    await prisma.channelMember.createMany({ data: [
      { channelId, userId: memberId }, { channelId: dmId, userId: memberId },
    ] })
    const member = actorFor(memberId, organizationId, projectId, teamId)

    const made = await createChannelWebhook(prisma, member, { channelId, name: 'Sentry' })
    assert.ok('token' in made)
    assert.match(made.token, /^nwh_[A-Za-z0-9_-]{43}$/)
    assert.equal(made.webhook.tokenHint, made.token.slice(-4))
    assert.deepEqual(made.webhook.createdBy, { id: memberId, name: 'Ada' })
    const stored = await prisma.channelWebhook.findUniqueOrThrow({ where: { id: made.webhook.id } })
    assert.equal(stored.tokenHash, hashChannelWebhookToken(made.token))
    assert.ok(!JSON.stringify(stored).includes(made.token), 'the token itself is never stored')

    // A post through it is one server-authored message in the General thread.
    const resolved = await findChannelWebhookByToken(prisma, made.token)
    assert.ok(resolved)
    const published: unknown[] = []
    const deps = {
      buildChannelRealtimeScopes: () => [],
      prisma,
      realtimeHub: { publishWs: async (_scopes: unknown, input: unknown) => { published.push(input) } },
    }
    const posted = await postChannelWebhookMessage(deps, {
      body: { kind: 'json', value: { text: 'Error rate above 5%' } }, deliveryKey: 'evt-1', webhook: resolved,
    })
    assert.equal(posted.kind === 'posted' && posted.duplicate, false)
    const retried = await postChannelWebhookMessage(deps, {
      body: { kind: 'json', value: { text: 'Error rate above 5%' } }, deliveryKey: 'evt-1', webhook: resolved,
    })
    assert.equal(retried.kind === 'posted' && retried.duplicate, true)
    const messages = await prisma.message.findMany({ where: { thread: { channelId } } })
    assert.equal(messages.length, 1)
    assert.equal(messages[0]?.userId, null)
    assert.equal(messages[0]?.agentId, null)
    assert.deepEqual(messages[0]?.metadata, { channelWebhook: { webhookId: made.webhook.id, name: 'Sentry' } })
    assert.equal(published.length, 1)
    assert.ok((await prisma.channelWebhook.findUniqueOrThrow({ where: { id: made.webhook.id } })).lastUsedAt)

    const renamed = await renameChannelWebhook(prisma, member, {
      channelId, name: 'Grafana', webhookId: made.webhook.id,
    })
    assert.ok('webhook' in renamed && renamed.webhook.name === 'Grafana')

    const replaced = await replaceChannelWebhookUrl(prisma, member, { channelId, webhookId: made.webhook.id })
    assert.ok('token' in replaced && replaced.token !== made.token)
    assert.equal(await findChannelWebhookByToken(prisma, made.token), null, 'the old address stops at once')
    assert.ok(await findChannelWebhookByToken(prisma, replaced.token))

    // Outside the channel, in another team, or in a direct message: refused.
    const outsider = actorFor(outsiderId, organizationId, projectId, teamId)
    assert.deepEqual(await listChannelWebhooks(prisma, outsider, channelId),
      { refusal: { kind: 'channel_not_found' } })
    const elsewhere = actorFor(memberId, organizationId, otherProjectId, otherTeamId, true)
    assert.deepEqual(await listChannelWebhooks(prisma, elsewhere, channelId),
      { refusal: { kind: 'channel_not_found' } })
    // A direct message has no webhooks: a participant who may not manage it is
    // refused there, and one who may (an organisation admin in it) is told so.
    assert.deepEqual(await createChannelWebhook(prisma, member, { channelId: dmId, name: 'Nope' }),
      { refusal: { kind: 'channel_not_found' } })
    const adminInDm = actorFor(memberId, organizationId, projectId, teamId, true)
    assert.deepEqual(await createChannelWebhook(prisma, adminInDm, { channelId: dmId, name: 'Nope' }),
      { refusal: { kind: 'not_supported' } })
    assert.equal(await prisma.channelWebhook.count({ where: { channelId: dmId } }), 0)

    // The limit holds.
    for (let index = 1; index < CHANNEL_WEBHOOK_LIMIT; index += 1) {
      assert.ok('token' in await createChannelWebhook(prisma, member, { channelId, name: `Tool ${index}` }))
    }
    assert.deepEqual(await createChannelWebhook(prisma, member, { channelId, name: 'One too many' }),
      { refusal: { kind: 'limit_reached' } })

    const listed = await listChannelWebhooks(prisma, member, channelId)
    assert.ok('webhooks' in listed && listed.webhooks.length === CHANNEL_WEBHOOK_LIMIT)
    assert.ok(!JSON.stringify(listed).includes('nwh_'), 'a list never carries an address')

    assert.deepEqual(await deleteChannelWebhook(prisma, member, { channelId, webhookId: made.webhook.id }),
      { deleted: true })
    assert.equal(await findChannelWebhookByToken(prisma, replaced.token), null)
    assert.equal(await prisma.message.count({ where: { thread: { channelId } } }), 1,
      'what a deleted webhook posted stays')

    // An archived channel takes no new webhook (the intake route refuses its posts).
    await prisma.channel.update({ where: { id: channelId }, data: { archivedAt: new Date() } })
    assert.deepEqual(await createChannelWebhook(prisma, member, { channelId, name: 'Late' }),
      { refusal: { kind: 'channel_archived' } })
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [memberId, outsiderId] } } })
    await prisma.$disconnect()
  }
})
