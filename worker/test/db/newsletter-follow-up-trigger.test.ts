import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { NEWSLETTER_ACTIVITY_EVENT } from '@nessie/schemas'
import {
  createAgentTrigger,
  ensureNewsletterFollowUpTrigger,
  TriggerConfigRefusalError,
  updateInternalEventTrigger,
} from '@nessie/team-admin'

import { tellNewsletterFollowUp } from '../../src/control/newsletter/follow-up.js'
import { cursorOf, job, payloadsTold, seedNewsletter } from './newsletter-follow-up-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

// Choosing a follow-up agent in Clients › Newsletter is the whole setup
// (docs/standards/newsletter.md → "Follow-up"): the trigger the choice
// installs, the room its threads open in, who may hold one, and what brings a
// stopped one back.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const triggerOf = (prisma: PrismaClient, agentId: string) => prisma.agentTrigger.findMany({
  where: { agentId, eventName: NEWSLETTER_ACTIVITY_EVENT },
  include: { targetChannel: { include: { project: true } } },
})

const refusal = async (attempt: Promise<unknown>): Promise<TriggerConfigRefusalError> => {
  try {
    await attempt
  } catch (error) {
    if (error instanceof TriggerConfigRefusalError) return error
    throw error
  }
  return assert.fail('the trigger was not refused')
}

runDatabaseTest('choosing an agent gives it one enabled trigger in the team\'s follow-up room', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const [scout, sage] = await Promise.all([s.agent('Scout'), s.agent('Sage')])

  const chosen = await s.choose(scout!)
  assert.equal(chosen.change, 'created')
  const [trigger, ...more] = await triggerOf(prisma, scout!)
  assert.ok(trigger)
  assert.equal(more.length, 0)
  assert.deepEqual(
    [trigger.id, trigger.type, trigger.enabled, trigger.status, trigger.scopeKind, trigger.scopeRef,
      trigger.scopeExclusive],
    [chosen.triggerId, 'event', true, 'active', 'organization', s.organizationId, false],
  )
  // A thread per campaign, so the trigger itself names none.
  assert.equal(trigger.targetThreadId, null)
  assert.deepEqual(trigger.config, {
    event: NEWSLETTER_ACTIVITY_EVENT, authorUserId: s.ownerId, installedByUserId: s.ownerId,
  })
  // The room is one of the team's shared rooms: ordinary, public, and holding the agent.
  const room = trigger.targetChannel
  assert.ok(room)
  assert.deepEqual(
    [room.label, room.slug, room.type, room.visibility, room.systemChannelType, room.project.channelRoot,
      room.project.teamId],
    ['newsletter-follow-up', 'newsletter-follow-up', 'standard', 'public', null, true, s.teamId],
  )
  assert.equal(await prisma.agentBinding.count({ where: { agentId: scout!, channelId: room.id } }), 1)

  // Choosing it again changes nothing, whoever chooses.
  assert.deepEqual(await s.choose(scout!), { triggerId: chosen.triggerId, change: 'none' })
  assert.equal((await triggerOf(prisma, scout!)).length, 1)
  assert.equal(await prisma.agentBinding.count({ where: { agentId: scout!, channelId: room.id } }), 1)

  // A second agent of the team follows up in the same room, even after somebody renamed it.
  await prisma.channel.update({ where: { id: room.id }, data: { label: 'what-readers-did', slug: 'what-readers-did' } })
  await s.choose(sage!)
  assert.equal((await triggerOf(prisma, sage!))[0]?.targetChannelId, room.id)

  // Another team's agent follows up in its own team's room.
  const otherTeam = await s.team('Another team')
  const other = await s.agent('Elsewhere', otherTeam)
  await prisma.$transaction((tx) => ensureNewsletterFollowUpTrigger(tx, {
    organizationId: s.organizationId, teamId: otherTeam, agentId: other, userId: s.ownerId,
  }))
  const [elsewhere] = await triggerOf(prisma, other)
  assert.ok(elsewhere?.targetChannel)
  assert.notEqual(elsewhere.targetChannelId, room.id)
  assert.equal(elsewhere.targetChannel.project.teamId, otherTeam)
})

runDatabaseTest('an agent holds one follow-up trigger, set up by a person, and only a team agent may', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const scout = await s.agent('Scout')
  const byHand = (agentId: string, authorUserId?: string) => createAgentTrigger(prisma, agentId, {
    config: { event: NEWSLETTER_ACTIVITY_EVENT }, type: 'event',
  }, authorUserId ? { authorUserId } : {})

  // Nobody behind it: a run with no person cannot put an agent on a team's newsletters.
  assert.match((await refusal(byHand(scout))).message, /config: a newsletter's follow-up agent is chosen by a person/)

  // The Triggers page makes the same trigger the Newsletter choice would, and then the choice finds it.
  const made = await byHand(scout, s.ownerId)
  assert.ok(made)
  assert.deepEqual(await s.choose(scout), { triggerId: made.id, change: 'none' })
  // A second would wake the agent twice for one batch.
  const second = await refusal(byHand(scout, s.ownerId))
  assert.match(second.message, /already has a newsletter follow-up trigger/)
  assert.equal(second.refusals[0]?.triggerId, made.id)

  // Its own edit is not its own rival: the instructions are written, and the editor becomes the installer.
  const editor = await prisma.user.create({ data: { displayName: 'Jakub', email: `nl-editor-${made.id}@example.test` } })
  t.after(() => prisma.user.deleteMany({ where: { id: editor.id } }))
  const existing = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: made.id } })
  const edited = await updateInternalEventTrigger(prisma, existing, {
    config: { instructions: { general: 'Thank whoever booked a table.' } },
  }, { userId: editor.id })
  assert.deepEqual(edited?.config['instructions'], { general: 'Thank whoever booked a table.' })
  assert.equal(
    ((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: made.id } })).config as Record<string, unknown>)['installedByUserId'],
    editor.id,
  )

  // A private agent is its owner's alone; an agent of another team is no agent of this one.
  const mine = (await prisma.agent.create({
    data: { name: 'Mine', organizationId: s.organizationId, teamId: s.teamId, visibility: 'private', ownerUserId: s.ownerId },
  })).id
  assert.match((await refusal(s.choose(mine))).message, /cannot follow up on newsletters: only a team agent/)
  const elsewhere = await s.agent('Elsewhere', await s.team('Another team'))
  assert.match((await refusal(s.choose(elsewhere))).message, /no such agent in this team/)
  for (const agentId of [mine, elsewhere]) assert.equal((await triggerOf(prisma, agentId)).length, 0)
})

runDatabaseTest('a room that is gone stops the trigger once, and choosing the agent again gives it a new one', async (t) => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedNewsletter(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const agentId = await s.agent('Scout')
  const campaignId = await s.campaign({ agentId })
  await s.recipient(campaignId, 'First Clicker', { openedAt: 1, clicked: { at: 2, links: [0] } })
  const { triggerId } = await s.choose(agentId)
  const before = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  await prisma.channel.update({ where: { id: before.targetChannelId! }, data: { archivedAt: new Date() } })

  // The fire finds the room gone: the trigger stops with its reason, and the campaign's cursor waits.
  assert.deepEqual(await tellNewsletterFollowUp(prisma, job(campaignId)), {
    kind: 'not_told', reason: 'agent_channel_access_lost',
  })
  const stopped = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  assert.deepEqual([stopped.status, stopped.healthReason], ['error', 'agent_channel_access_lost'])
  assert.equal(await cursorOf(prisma, campaignId), null)
  // Stopped, it is no longer woken at all.
  assert.deepEqual(await tellNewsletterFollowUp(prisma, job(campaignId)), { kind: 'not_told', reason: 'no_trigger' })

  // A person chooses the agent again: a new room, the trigger live in it, and the wake that was owed.
  assert.deepEqual(await s.choose(agentId), { triggerId, change: 'resumed' })
  const resumed = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  assert.deepEqual([resumed.enabled, resumed.status, resumed.healthReason], [true, 'active', null])
  assert.notEqual(resumed.targetChannelId, before.targetChannelId)
  const outcome = await tellNewsletterFollowUp(prisma, job(campaignId))
  assert.equal(outcome.kind, 'told')
  const threadId = outcome.kind === 'told' ? outcome.fired.deliveries[0]?.threadId : null
  assert.ok(threadId)
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, select: { channelId: true } })
  assert.equal(thread.channelId, resumed.targetChannelId)
  const told = await payloadsTold(prisma, threadId)
  assert.deepEqual(told.map((payload) => payload.clicked.map((person) => person.name)), [['First Clicker']])
})
