import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { buildMessageEnvelope } from '@nessie/runtime'
import { MessageNewEventSchema, WsEventSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { ensureDefaultThread, ensureSharedAgentDm } from '@nessie/team-admin'

import { registerAgentConversationMoveRoutes } from '../src/routes/agent-conversation-move.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The REST door to "move these updates"
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D3, Doors):
 * `GET …/sources` and `POST …/move-updates` on a conversation of the
 * signed-in person's agent DM. Each refusal is an HTTP error; another person,
 * an organisation admin, the same person in another team, and the person's
 * own bearer token or a paired agent acting for them read it as a missing
 * thread, and so does the person once their membership is deactivated; a
 * move is audited once, after it has committed.
 */
const databaseTest = process.env.DATABASE_URL ? test : test.skip

test('ordinary assistant messages and replies retain their notification behaviour', () => {
  const message = { content: 'Ready', role: 'assistant', id: randomUUID() }
  const input = { channelId: randomUUID(), message, threadId: randomUUID() }
  assert.equal('silent' in buildMessageEnvelope(input), false)
  assert.equal('silent' in buildMessageEnvelope({ ...input, rootMessageId: randomUUID() }), false)
})

databaseTest('the DM\'s person lists and moves its updates; everybody else finds no such thread', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const [person, teammate, admin] = await Promise.all(['person', 'teammate', 'admin'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `move-${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `move-routes-${suffix}` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [person!.id, teammate!.id, admin!.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: person!.id, role: 'member' },
    { organizationId: organization.id, userId: teammate!.id, role: 'member' },
    { organizationId: organization.id, userId: admin!.id, role: 'admin' },
  ] })
  const project = await prisma.project.create({ data: { name: `Move ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Other', organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  const agent = await prisma.agent.create({ data: {
    name: 'Scout', organizationId: organization.id, projectId: project.id, role: 'assistant', visibility: 'team',
  } })
  const dmId = await ensureSharedAgentDm(prisma, { agentId: agent.id, agentName: agent.name,
    organizationId: organization.id, projectId: project.id, teamId: team.id, userId: person!.id })
  const generalId = await ensureDefaultThread(prisma, dmId)
  const chat = await prisma.thread.create({ data: { channelId: dmId, agentId: agent.id, startedByUserId: person!.id,
    title: 'Planning' } })
  const later = await prisma.thread.create({ data: { channelId: dmId, agentId: agent.id,
    startedByUserId: person!.id, title: 'Later' } })
  const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'scheduled',
    name: 'Weekly review', config: { cron: '0 9 * * 1', createdByUserId: person!.id },
    targetChannelId: dmId, targetThreadId: chat.id } })

  let signedIn: { userId: string; role: 'member' | 'admin'; teamId: string } =
    { userId: person!.id, role: 'member', teamId: team.id }
  // How the request authenticated: the person's own session, their bearer token, or a paired agent's credential.
  let via: 'session' | 'bearer' | 'credential' = 'session'
  const published: Array<{ event: string; scopes: unknown; data: unknown }> = []
  const app = Fastify()
  app.addHook('onRequest', async (request) => {
    if (via === 'session') request.authenticatedWith = 'session'
  })
  registerAgentConversationMoveRoutes(app, {
    prisma,
    realtimeHub: { publishWs: async (scopes: unknown, input: { event: string; data: unknown }) => {
      const wire = WsEventSchema.parse({ ...input, type: 'event', ts: new Date().toISOString() })
      published.push({ event: wire.event, data: wire.data, scopes })
      return input
    } },
    requireActorContext: () => ({
      actionContext: { requestId: randomUUID(), ...(via === 'credential' ? { agentCredentialId: randomUUID() } : {}) },
      actor: { actorId: signedIn.userId, actorType: 'user', roles: [signedIn.role] },
      tenant: { organizationId: organization.id, teamId: signedIn.teamId },
    }) as unknown as AuthorizedActionContext,
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  await app.ready()
  t.after(() => app.close())

  const sources = (threadId: string) => app.inject({ method: 'GET', url: `/api/v1/agents/threads/${threadId}/sources` })
  const move = (threadId: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/api/v1/agents/threads/${threadId}/move-updates`, payload })

  // ── Everybody but the person, and the person in another team ─────────
  for (const other of [
    { userId: teammate!.id, role: 'member' as const, teamId: team.id },
    { userId: admin!.id, role: 'admin' as const, teamId: team.id },
    { userId: person!.id, role: 'member' as const, teamId: otherTeam.id },
  ]) {
    signedIn = other
    for (const response of [await sources(chat.id), await move(chat.id, { to: 'new' }),
      await move(chat.id, { to: later.id })]) {
      assert.equal(response.statusCode, 404, `${other.userId}: ${response.body}`)
      assert.equal(response.json().error.code, 'THREAD_NOT_FOUND')
    }
  }
  signedIn = { userId: person!.id, role: 'member', teamId: team.id }
  // ── The person, but not signed in themselves ─────────────────────────
  for (const door of ['bearer', 'credential'] as const) {
    via = door
    for (const response of [await sources(chat.id), await move(chat.id, { to: 'new' })]) {
      assert.equal(response.statusCode, 404, `${door}: ${response.body}`)
      assert.equal(response.json().error.code, 'THREAD_NOT_FOUND')
    }
  }
  via = 'session'
  // ── The person, after their membership was deactivated: their live entitlements are denied ──
  const membership = { organizationId_userId: { organizationId: organization.id, userId: person!.id } }
  await prisma.organizationMember.update({ where: membership, data: { deactivatedAt: new Date() } })
  for (const response of [await sources(chat.id), await move(chat.id, { to: 'new' })]) {
    assert.equal(response.statusCode, 404, `deactivated: ${response.body}`)
    assert.equal(response.json().error.code, 'THREAD_NOT_FOUND')
  }
  await prisma.organizationMember.update({ where: membership, data: { deactivatedAt: null } })
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).reportThreadId, null)
  assert.deepEqual(published, [])

  // ── What reports here ────────────────────────────────────────────────
  const listed = await sources(chat.id)
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.headers['cache-control'], 'private, no-store')
  assert.deepEqual(listed.json().data.map((row: { id: string; name: string | null }) => [row.id, row.name]),
    [[trigger.id, 'Weekly review']])
  assert.equal((await sources(randomUUID())).statusCode, 404)

  // ── Each refusal, as an HTTP error ──────────────────────────────────
  const refusals: Array<[string, Record<string, unknown>, number, string, string?]> = [
    [chat.id, { to: generalId }, 422, 'DESTINATION_REFUSED', 'general'],
    [chat.id, { to: randomUUID() }, 404, 'DESTINATION_NOT_FOUND'],
    [chat.id, { to: chat.id }, 409, 'SAME_CONVERSATION'],
    [later.id, { to: chat.id }, 409, 'NOTHING_TO_MOVE'],
    [chat.id, { to: 'somewhere' }, 400, 'VALIDATION_ERROR'],
    [chat.id, { to: 'new', sourceIds: [trigger.id] }, 400, 'VALIDATION_ERROR'],
  ]
  for (const [from, payload, status, code, reason] of refusals) {
    const response = await move(from, payload)
    assert.equal(response.statusCode, status, `${JSON.stringify(payload)}: ${response.body}`)
    if (status !== 400) assert.equal(response.json().error.code, code)
    if (reason) assert.equal(response.json().error.details.reason, reason)
  }
  assert.deepEqual(published, [], 'a refusal announces nothing')

  // ── The move, once ──────────────────────────────────────────────────
  const clientRequestId = randomUUID()
  const moved = await move(chat.id, { to: 'new', title: 'Model reviews', clientRequestId })
  assert.equal(moved.statusCode, 200, moved.body)
  const result = moved.json().data as { threadId: string; created: boolean; repeated: boolean;
    moved: Array<{ id: string }> }
  assert.deepEqual([result.created, result.repeated, result.moved.map((source) => source.id)],
    [true, false, [trigger.id]])
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })).reportThreadId,
    result.threadId)
  const audits = await prisma.auditLog.findMany({ where: { organizationId: organization.id,
    action: 'conversation.updates_moved' } })
  assert.equal(audits.length, 1)
  assert.equal(audits[0]!.resourceId, result.threadId)
  assert.deepEqual(published.map((entry) => entry.event).sort(),
    ['conversation.updated', 'conversation.updated', 'message.new'])
  const card = MessageNewEventSchema.parse(published.find(entry => entry.event === 'message.new')?.data)
  assert.deepEqual([card.threadId, card.role, card.silent], [result.threadId, 'assistant', true])
  const dmScope = JSON.stringify([{ kind: 'channel', channelId: dmId }])
  assert.ok(published.every((entry) => JSON.stringify(entry.scopes) === dmScope),
    'only the DM hears it')

  const retried = await move(chat.id, { to: 'new', title: 'Model reviews', clientRequestId })
  assert.equal(retried.statusCode, 200, retried.body)
  assert.equal(retried.json().data.repeated, true)
  assert.equal(retried.json().data.threadId, result.threadId)
  assert.deepEqual(retried.json().data.moved.map((source: { id: string; fromThreadId: string }) =>
    [source.id, source.fromThreadId]), [[trigger.id, chat.id]], 'the first attempt\'s ids')
  assert.equal(await prisma.auditLog.count({ where: { organizationId: organization.id,
    action: 'conversation.updates_moved' } }), 1, 'a retry is not audited again')
  assert.deepEqual(published.slice(3).map((entry) => entry.event).sort(),
    ['conversation.updated', 'conversation.updated'], 'it is announced again, with no card')

  const reused = await move(chat.id, { to: later.id, clientRequestId })
  assert.equal(reused.statusCode, 409, reused.body)
  assert.equal(reused.json().error.code, 'CLIENT_REQUEST_ID_REUSED')
})
