import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { parseChannelId, type WsScope } from '@nessie/schemas'

import { publishMessageEnvelope } from '@nessie/runtime'

import {
  alertMentionedRecipients,
  createMessageMentionAlerts,
  resolveMessageMentionRecipients,
} from '../src/run/mention-alerts.js'

// Agent-authored mention alerts (#246): an agent/PA message that @mentions a
// user must create the same durable alert rows (and alert.created fan-out) as
// a human-authored one.
const ORG = '00000000-0000-4000-8000-000000000401'
const CHANNEL = '00000000-0000-4000-8000-000000000402'
const THREAD = '00000000-0000-4000-8000-000000000403'
const MESSAGE = '00000000-0000-4000-8000-000000000404'
const AGENT = '00000000-0000-4000-8000-000000000405'
const OWNER = '00000000-0000-4000-8000-000000000406'
const MEMBER = '00000000-0000-4000-8000-000000000407'
const TEAM = '00000000-0000-4000-8000-000000000409'
const PROJECT = '00000000-0000-4000-8000-000000000410'

const SCOPES: WsScope[] = [{ kind: 'channel', channelId: parseChannelId(CHANNEL) }]

type AlertCreate = {
  organizationId: string
  userId: string
  kind: string
  actorUserId: string | null
  actorAgentId: string | null
}

const makeDeps = (input: {
  members: { id: string; displayName: string }[]
  failCreateMany?: boolean
  visibility?: 'public' | 'protected' | 'private'
  teamMembers?: { id: string; displayName: string }[]
}) => {
  const created: AlertCreate[] = []
  const follows: { rootMessageId: string; userId: string }[] = []
  const published: { data: Record<string, unknown>; event: string }[] = []
  // What `enqueueQueueJob` writes: the topic and the JSON payload are among the
  // statement's values.
  const queued: { payload: Record<string, unknown>; topic: string }[] = []
  const prisma = {
    $executeRaw: async (query: { values: unknown[] }) => {
      const texts = query.values.filter((value): value is string => typeof value === 'string')
      const payload = texts.find((value) => value.startsWith('{'))
      const topic = texts.find((value) => value === 'push.dispatch')
      if (payload && topic) queued.push({ payload: JSON.parse(payload) as Record<string, unknown>, topic })
      return 1
    },
    channel: {
      findFirst: async () => ({
        organizationId: ORG, projectId: PROJECT, teamId: TEAM,
        organization: { externalOrgId: null }, members: input.members.map(member => ({ userId: member.id })),
        systemChannelType: null, type: 'standard', visibility: input.visibility ?? 'private',
      }),
    },
    project: { findUnique: async () => ({ teamId: TEAM }) },
    user: { findMany: async ({ where }: { where: { uoaSub: unknown; teamMembers: { some: { teamId: string } } } }) => {
      assert.equal(where.uoaSub,null)
      assert.equal(where.teamMembers.some.teamId,TEAM)
      return input.members
    } },
    organizationMember: { findMany: async ({ where }: {
      where: { user: { uoaSub: unknown; teamMembers: { some: { teamId: string } } } },
    }) => {
      assert.equal(where.user.uoaSub,null)
      assert.equal(where.user.teamMembers.some.teamId,TEAM)
      return (input.teamMembers ?? []).map(user => ({ user }))
    } },
    userAlert: {
      createMany: async ({ data }: { data: AlertCreate[] }) => {
        if (input.failCreateMany) throw new Error('db down')
        created.push(...data)
        return { count: data.length }
      },
    },
    message: {
      findUnique: async () => ({ rootMessageId: null }),
    },
    messageThreadFollow: {
      createMany: async ({ data }: { data: { rootMessageId: string; userId: string }[] }) => {
        follows.push(...data)
        return { count: data.length }
      },
    },
  } as unknown as PrismaClient
  const realtimeTransport = {
    publishWs: async (_scopes: WsScope[], event: { data: Record<string, unknown>; event: string }) => {
      published.push(event)
      return {}
    },
  }
  return { prisma, realtimeTransport, created, follows, published, queued }
}

const baseInput = {
  organizationId: ORG,
  channelId: CHANNEL,
  threadId: THREAD,
  messageId: MESSAGE,
  messageCreatedAt: new Date('2026-07-24T12:00:00.000Z'),
  scopes: SCOPES,
}

test('an agent-authored @mention creates an alert row and publishes alert.created', async () => {
  const deps = makeDeps({
    members: [
      { id: MEMBER, displayName: 'Mentioned One' },
      { id: OWNER, displayName: 'Owner One' },
    ],
  })

  await createMessageMentionAlerts(
    { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
    {
      ...baseInput,
      content: '@Mentioned One please review this',
      actorUserId: null,
      actorAgentId: AGENT,
    },
  )

  assert.equal(deps.created.length, 1)
  assert.equal(deps.created[0]?.userId, MEMBER)
  assert.equal(deps.created[0]?.kind, 'mention')
  assert.equal(deps.created[0]?.actorUserId, null)
  assert.equal(deps.created[0]?.actorAgentId, AGENT)
  assert.equal(deps.created[0]?.organizationId, ORG)
  assert.deepEqual(deps.follows, [{ rootMessageId: MESSAGE, userId: MEMBER }])

  assert.equal(deps.published.length, 1)
  assert.equal(deps.published[0]?.event, 'alert.created')
  assert.equal(deps.published[0]?.data['userId'], MEMBER)
  assert.equal(deps.published[0]?.data['actorAgentId'], AGENT)
  assert.equal(deps.published[0]?.data['messageId'], MESSAGE)

  // And the mention push, addressed to exactly the person named.
  assert.equal(deps.queued.length, 1)
  assert.equal(deps.queued[0]?.payload['messageId'], MESSAGE)
  assert.deepEqual(deps.queued[0]?.payload['mentionUserIds'], [MEMBER])
  assert.deepEqual(deps.queued[0]?.payload['recipientUserIds'], [MEMBER])
  assert.equal(deps.queued[0]?.payload['authorUserId'], undefined)
})

test('a delegated owner-authored message skips the owner self-mention', async () => {
  const deps = makeDeps({
    members: [
      { id: MEMBER, displayName: 'Mentioned One' },
      { id: OWNER, displayName: 'Owner One' },
    ],
  })

  await createMessageMentionAlerts(
    { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
    {
      ...baseInput,
      content: '@Owner One @Mentioned One sync later',
      actorUserId: OWNER,
      actorAgentId: AGENT,
    },
  )

  assert.deepEqual(
    deps.created.map((alert) => alert.userId),
    [MEMBER],
  )
  assert.equal(deps.created[0]?.actorUserId, OWNER)
  assert.equal(deps.published.length, 1)
})

test('no @ token means no work at all', async () => {
  const deps = makeDeps({ members: [{ id: MEMBER, displayName: 'Mentioned One' }] })

  await createMessageMentionAlerts(
    { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
    { ...baseInput, content: 'nothing to see here', actorAgentId: AGENT },
  )

  assert.equal(deps.created.length, 0)
  assert.equal(deps.published.length, 0)
})

test('a persistence failure is swallowed (best-effort, never breaks delivery)', async () => {
  const deps = makeDeps({
    members: [{ id: MEMBER, displayName: 'Mentioned One' }],
    failCreateMany: true,
  })

  await createMessageMentionAlerts(
    { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
    { ...baseInput, content: '@Mentioned One hi', actorAgentId: AGENT },
  )

  assert.equal(deps.published.length, 0)
})

test('a durable completion mention propagates persistence failure for replay', async () => {
  const deps = makeDeps({
    members: [{ id: MEMBER, displayName: 'Mentioned One' }],
    failCreateMany: true,
  })

  await assert.rejects(
    createMessageMentionAlerts(
      { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
      {
        ...baseInput,
        actorAgentId: AGENT,
        content: '@Mentioned One hi',
        durableEventKey: `run-completion:${MESSAGE}:mention-alert`,
      },
    ),
    /db down/,
  )
})

// Who a mention can address (docs/standards/user-alerts.md): an open channel
// adds every active selected-team member; a private one adds nobody, so a
// non-member named in an agent's message there is never alerted.
const OUTSIDER = '00000000-0000-4000-8000-000000000408'

test('an agent @mention of a non-member alerts them in a public channel', async () => {
  const deps = makeDeps({
    members: [{ id: MEMBER, displayName: 'Mentioned One' }],
    teamMembers: [
      { id: MEMBER, displayName: 'Mentioned One' },
      { id: OUTSIDER, displayName: 'Otto Outsider' },
    ],
    visibility: 'public',
  })

  await createMessageMentionAlerts(
    { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
    { ...baseInput, content: '@Otto Outsider can you check', actorAgentId: AGENT },
  )

  assert.deepEqual(deps.created.map((row) => row.userId), [OUTSIDER])
})

test('an agent @mention of a non-member alerts nobody in a private channel', async () => {
  const deps = makeDeps({
    members: [{ id: MEMBER, displayName: 'Mentioned One' }],
    teamMembers: [{ id: OUTSIDER, displayName: 'Otto Outsider' }],
    visibility: 'private',
  })

  await createMessageMentionAlerts(
    { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport },
    { ...baseInput, content: '@Otto Outsider can you check', actorAgentId: AGENT },
  )

  assert.deepEqual(deps.created, [])
  assert.deepEqual(deps.published, [])
  // Nobody was alerted, so nobody is rung.
  assert.deepEqual(deps.queued, [])
})

// The fake records `data` as a record; the envelope publisher hands it `unknown`.
const envelopePublisher = (deps: ReturnType<typeof makeDeps>) => ({
  publishWs: async (scopes: WsScope[], input: { data: unknown; event: string }) =>
    deps.realtimeTransport.publishWs(scopes, input as { data: Record<string, unknown>; event: string }),
})

// T8 (docs/plans/2026-11-16-unread-alerts-followups.md): a writer resolves the
// people once, announces the message with them, then alerts exactly them, so
// the open app's banner and the bell/push agree on who was mentioned.
test('the frame names exactly the people the mention alerts and push go to', async () => {
  const deps = makeDeps({
    members: [
      { id: MEMBER, displayName: 'Mentioned One' },
      { id: OUTSIDER, displayName: 'Otto Outsider' },
    ],
  })
  const writerDeps = { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport }
  const target = { ...baseInput, actorAgentId: AGENT }

  const mentionUserIds = await resolveMessageMentionRecipients(
    writerDeps, { ...target, content: '@Otto Outsider and @Mentioned One, please look' },
  )
  await publishMessageEnvelope(envelopePublisher(deps), SCOPES, {
    channelId: CHANNEL,
    mentionUserIds,
    message: { agentId: AGENT, content: 'see above', id: MESSAGE, role: 'assistant' },
    threadId: THREAD,
  })
  await alertMentionedRecipients(writerDeps, { ...target, recipientUserIds: mentionUserIds })

  const frame = deps.published.find((event) => event.event === 'message.new')
  const alerted = deps.created.map((row) => row.userId).sort()
  assert.deepEqual(alerted, [MEMBER, OUTSIDER])
  assert.deepEqual(frame?.data['mentionUserIds'], alerted)
  assert.deepEqual([...(deps.queued[0]?.payload['mentionUserIds'] as string[])].sort(), alerted)
})

test('a message that names nobody is announced without the field and alerts nobody', async () => {
  const deps = makeDeps({ members: [{ id: MEMBER, displayName: 'Mentioned One' }] })
  const writerDeps = { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport }
  const target = { ...baseInput, actorAgentId: AGENT }

  const mentionUserIds = await resolveMessageMentionRecipients(writerDeps, { ...target, content: 'all done' })
  await publishMessageEnvelope(envelopePublisher(deps), SCOPES, {
    channelId: CHANNEL,
    mentionUserIds,
    message: { agentId: AGENT, content: 'all done', id: MESSAGE, role: 'assistant' },
    threadId: THREAD,
  })
  await alertMentionedRecipients(writerDeps, { ...target, recipientUserIds: mentionUserIds })

  assert.deepEqual(mentionUserIds, [])
  assert.equal('mentionUserIds' in (deps.published[0]?.data ?? {}), false)
  assert.deepEqual(deps.created, [])
  assert.deepEqual(deps.queued, [])
})
